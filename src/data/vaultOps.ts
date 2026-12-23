/** Vault setup, unlock, recovery, unlock methods and rotation (plan section 4.3). */
import { collection, getDocFromServer, getDocsFromServer, serverTimestamp, writeBatch, type WriteBatch } from 'firebase/firestore';
import { docAad, DecryptError, randomBytes, sealJson, toB64, type Bytes } from '../crypto/core';
import {
  createSlot,
  decodeRecovery,
  deriveKeys,
  encodeRecovery,
  openSlot,
  passphraseSecret,
  wrapOldVks,
  type Kdf,
  type Slot,
  type SlotType,
} from '../crypto/vault';
import { DEFAULT_SETTINGS } from '../domain/entry';
import { db, errorCode, fb, toSlot, toVault, userDoc, type Vault } from './cloud';
import type { LocalStore, VaultRow } from './local';
import { createPasskey, passkeyOptions, usePasskey } from './passkey';

export const MAX_SLOTS = 10;
const CACHE = 'vault';

/** Reads the vault. Falls back to the local copy when offline. Null means none exists. */
export async function loadVault(uid: string, store: LocalStore): Promise<(VaultRow & { offline: boolean }) | null> {
  try {
    if (!navigator.onLine) throw Object.assign(new Error(), { code: 'unavailable' });
    const v = await getDocFromServer(userDoc(uid));
    if (!v.exists()) return null;
    const s = await getDocsFromServer(collection(db, `users/${uid}/keySlots`));
    const row: VaultRow = { vault: toVault(v.data()), slots: s.docs.map((d) => toSlot(d.id, d.data())) };
    await store.setMeta(CACHE, row);
    return { ...row, offline: false };
  } catch (e) {
    const row = await store.getMeta<VaultRow>(CACHE);
    if (errorCode(e) === 'unavailable' && row) return { ...row, offline: true };
    throw e;
  }
}

/* ---------- making a new way in ---------- */

/** An unlock secret that has been created and tested, but not saved yet. */
export interface Method {
  type: SlotType;
  secret: Bytes;
  opts: { salt?: Bytes; credentialId?: Bytes; kdf?: Kdf; label?: string };
}

export async function passkeyMethod(email: string, label: string): Promise<Method> {
  const { id, salt, secret } = await createPasskey(email);
  return { type: 'passkey', secret, opts: { salt, credentialId: id, label } };
}
export const passphraseMethod = (text: string): Method => ({
  type: 'passphrase',
  secret: passphraseSecret(text),
  opts: { label: 'Passphrase' },
});
export async function recoveryMethod(): Promise<{ method: Method; code: string }> {
  const raw = randomBytes(16);
  return { code: await encodeRecovery(raw), method: { type: 'recovery', secret: raw, opts: {} } };
}

const toSlots = (uid: string, kv: number, vk: Bytes, methods: Method[]) =>
  Promise.all(methods.map((m) => createSlot(uid, kv, vk, m.type, m.secret, m.opts)));

function putSlot(b: WriteBatch, uid: string, s: Slot) {
  b.set(userDoc(uid, `keySlots/${s.id}`), {
    v: 1,
    kv: s.kv,
    type: s.type,
    salt: fb(s.salt),
    credentialId: s.credentialId && fb(s.credentialId),
    kdf: s.kdf,
    ct: fb(s.ct),
    label: s.label && fb(s.label),
    createdAt: serverTimestamp(),
  });
}

/** Creates the vault in one batch. Fails if another device got there first. */
export async function setUpVault(uid: string, methods: Method[]): Promise<Bytes> {
  const vk = randomBytes(32);
  const slots = await toSlots(uid, 1, vk, methods);
  const keys = await deriveKeys(uid, vk, 1, null);
  const path = 'state/settings';
  const ct = await sealJson(keys.doc.get(1)!, DEFAULT_SETTINGS, docAad(uid, path, 1, 1), 4096);
  const b = writeBatch(db);
  b.set(userDoc(uid), {
    v: 1,
    vkVersion: 1,
    rotating: false,
    oldVks: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  slots.forEach((s) => putSlot(b, uid, s));
  b.set(userDoc(uid, path), { v: 1, kv: 1, rev: 1, deleted: false, ct: fb(ct), updatedAt: serverTimestamp() });
  await b.commit();
  return vk;
}

/* ---------- unlocking: each returns the raw vault key ---------- */

export async function unlockWithPasskey(uid: string, slots: Slot[]): Promise<Bytes> {
  const { id, secret } = await usePasskey(passkeyOptions(slots));
  const slot = slots.find((s) => s.credentialId && toB64(s.credentialId) === toB64(id));
  if (!slot) throw new DecryptError();
  return openSlot(uid, slot, secret);
}

async function tryEach(uid: string, slots: Slot[], type: SlotType, secret: Bytes): Promise<Bytes> {
  for (const s of slots) {
    if (s.type !== type) continue;
    try {
      return await openSlot(uid, s, secret);
    } catch (e) {
      if (!(e instanceof DecryptError)) throw e;
    }
  }
  throw new DecryptError();
}

export const unlockWithPassphrase = (uid: string, slots: Slot[], text: string) =>
  tryEach(uid, slots, 'passphrase', passphraseSecret(text));

/** Null means the code has a typing error, so no unlock was attempted. */
export async function unlockWithRecovery(uid: string, slots: Slot[], code: string): Promise<Bytes | null> {
  const raw = await decodeRecovery(code);
  return raw && tryEach(uid, slots, 'recovery', raw);
}

/* ---------- changing unlock methods ---------- */

/** Adds methods and removes slots in one batch. */
export async function changeSlots(uid: string, vk: Bytes, kv: number, add: Method[], remove: Slot[]): Promise<void> {
  const b = writeBatch(db);
  (await toSlots(uid, kv, vk, add)).forEach((s) => putSlot(b, uid, s));
  remove.forEach((s) => b.delete(userDoc(uid, `keySlots/${s.id}`)));
  await b.commit();
}

/** The last method that is not the recovery code can never be removed. */
export const canRemove = (slots: Slot[], s: Slot) =>
  s.type !== 'recovery' && slots.filter((x) => x.type !== 'recovery').length > 1;

/** Starts a rotation: new vault key, new slots, old slots gone. Re-encryption follows in Journal. */
export async function startRotation(uid: string, oldVk: Bytes, vault: Vault, slots: Slot[], methods: Method[]): Promise<Bytes> {
  const vk = randomBytes(32);
  const kv = vault.vkVersion + 1;
  const oldVks = await wrapOldVks(uid, oldVk, vault.vkVersion, vault.oldVks, vk);
  const b = writeBatch(db);
  b.update(userDoc(uid), { vkVersion: kv, rotating: true, oldVks: fb(oldVks), updatedAt: serverTimestamp() });
  slots.forEach((s) => b.delete(userDoc(uid, `keySlots/${s.id}`)));
  (await toSlots(uid, kv, vk, methods)).forEach((s) => putSlot(b, uid, s));
  await b.commit();
  return vk;
}
