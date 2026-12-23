/**
 * Vault key, key slots and unlock secrets (plan section 4).
 *
 * The vault key is random. Each unlock method only wraps it in a slot, so adding
 * or removing a method never touches the entries.
 */
import { argon2id } from 'hash-wasm';
import {
  concat,
  deriveKey,
  fromUtf8,
  open,
  randomBytes,
  randomId,
  seal,
  utf8,
  type Bytes,
} from './core';

export type SlotType = 'passkey' | 'recovery' | 'passphrase';
export interface Kdf {
  alg: 'argon2id';
  mKiB: number;
  t: number;
  p: number;
}
export interface Slot {
  id: string;
  kv: number;
  type: SlotType;
  salt: Bytes;
  credentialId: Bytes | null;
  kdf: Kdf | null;
  ct: Bytes;
  label: Bytes | null;
}

export const DEFAULT_KDF: Kdf = { alg: 'argon2id', mKiB: 65536, t: 3, p: 1 };
const NO_SALT = new Uint8Array(32) as Bytes;

/* ---------- working keys ---------- */

export interface Keys {
  kv: number;
  /** Document keys by vault key version. Older ones stay readable after a rotation. */
  doc: Map<number, CryptoKey>;
  local: Map<number, CryptoKey>;
}

const docKey = (vk: Bytes) => deriveKey(vk, NO_SALT, 'journal/v1/key|doc');
const localKey = (vk: Bytes) => deriveKey(vk, NO_SALT, 'journal/v1/key|local');
const rotateKey = (vk: Bytes) => deriveKey(vk, NO_SALT, 'journal/v1/key|rotate');
const oldVksAad = (uid: string, kv: number) => `journal/v1/oldvks|${uid}|${kv}`;

/** Derives the in-memory keys, including those for every earlier vault key. */
export async function deriveKeys(uid: string, vk: Bytes, kv: number, oldVks: Bytes | null): Promise<Keys> {
  const keys: Keys = { kv, doc: new Map(), local: new Map() };
  keys.doc.set(kv, await docKey(vk));
  keys.local.set(kv, await localKey(vk));
  if (oldVks) {
    const list = await open(await rotateKey(vk), oldVks, oldVksAad(uid, kv));
    for (let i = 0; i * 32 < list.length; i++) {
      const old = list.slice(i * 32, (i + 1) * 32);
      keys.doc.set(i + 1, await docKey(old));
      keys.local.set(i + 1, await localKey(old));
      old.fill(0);
    }
    list.fill(0);
  }
  return keys;
}

/** The list of earlier vault keys, re-encrypted under the new one. */
export async function wrapOldVks(
  uid: string,
  oldVk: Bytes,
  oldKv: number,
  oldVks: Bytes | null,
  newVk: Bytes,
): Promise<Bytes> {
  const earlier = oldVks ? await open(await rotateKey(oldVk), oldVks, oldVksAad(uid, oldKv)) : new Uint8Array(0);
  return seal(await rotateKey(newVk), concat(earlier, oldVk), oldVksAad(uid, oldKv + 1));
}

/* ---------- slots ---------- */

const slotAad = (uid: string, s: Pick<Slot, 'id' | 'type' | 'kv'>) =>
  `journal/v1/slot|${uid}|${s.id}|${s.type}|${s.kv}`;

async function slotKey(type: SlotType, secret: Bytes, salt: Bytes, kdf: Kdf | null): Promise<CryptoKey> {
  let ikm = secret;
  if (type === 'passphrase') {
    if (!kdf) throw new Error('missing-kdf');
    ikm = (await argon2id({
      password: secret,
      salt,
      memorySize: kdf.mKiB,
      iterations: kdf.t,
      parallelism: kdf.p,
      hashLength: 32,
      outputType: 'binary',
    })) as Bytes;
  }
  return deriveKey(ikm, salt, `journal/v1/slot|${type}`);
}

export async function createSlot(
  uid: string,
  kv: number,
  vk: Bytes,
  type: SlotType,
  secret: Bytes,
  opts: { salt?: Bytes; credentialId?: Bytes; kdf?: Kdf; label?: string } = {},
): Promise<Slot> {
  const id = randomId();
  const salt = opts.salt ?? randomBytes(32);
  const kdf = type === 'passphrase' ? (opts.kdf ?? DEFAULT_KDF) : null;
  const ct = await seal(await slotKey(type, secret, salt, kdf), vk, slotAad(uid, { id, type, kv }));
  const label = opts.label ? await sealLabel(await docKey(vk), uid, id, opts.label) : null;
  return { id, kv, type, salt, credentialId: opts.credentialId ?? null, kdf, ct, label };
}

export async function openSlot(uid: string, slot: Slot, secret: Bytes): Promise<Bytes> {
  return open(await slotKey(slot.type, secret, slot.salt, slot.kdf), slot.ct, slotAad(uid, slot));
}

const labelAad = (uid: string, id: string) => `journal/v1/label|${uid}|${id}`;

async function sealLabel(key: CryptoKey, uid: string, id: string, text: string): Promise<Bytes> {
  // Cut on whole characters so the text always fits in 63 bytes.
  let cut = [...text];
  while (utf8(cut.join('')).length > 63) cut = cut.slice(0, -1);
  const data = utf8(cut.join(''));
  const padded = new Uint8Array(64);
  padded[0] = data.length;
  padded.set(data, 1);
  return seal(key, padded, labelAad(uid, id));
}

export async function openLabel(keys: Keys, uid: string, slot: Slot): Promise<string | null> {
  const key = keys.doc.get(slot.kv);
  if (!slot.label || !key) return null;
  try {
    const p = await open(key, slot.label, labelAad(uid, slot.id));
    return fromUtf8(p.slice(1, 1 + p[0]));
  } catch {
    return null;
  }
}

/* ---------- recovery code: 128 bits + 10-bit checksum, 7 groups of 4 ---------- */

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

async function checksum(raw: Bytes): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', concat(utf8('journal/v1/recovery'), raw)));
  return B32[h[0] >> 3] + B32[((h[0] & 7) << 2) | (h[1] >> 6)];
}

export async function encodeRecovery(raw: Bytes): Promise<string> {
  let bits = 0n;
  for (const b of raw) bits = (bits << 8n) | BigInt(b);
  let s = '';
  for (let i = 0; i < 26; i++) {
    s = B32[Number(bits & 31n)] + s;
    bits >>= 5n;
  }
  return (s + (await checksum(raw))).match(/.{4}/g)!.join('-');
}

/** Returns the 16 secret bytes, or null when the code has a typing error. */
export async function decodeRecovery(input: string): Promise<Bytes | null> {
  const s = input.toUpperCase().replace(/[\s·-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 28 || [...s].some((c) => !B32.includes(c))) return null;
  let bits = 0n;
  for (const c of s.slice(0, 26)) bits = (bits << 5n) | BigInt(B32.indexOf(c));
  if (bits >> 128n) return null;
  const raw = new Uint8Array(16);
  for (let i = 15; i >= 0; i--) {
    raw[i] = Number(bits & 255n);
    bits >>= 8n;
  }
  return (await checksum(raw)) === s.slice(26) ? raw : null;
}

/* ---------- device PIN ---------- */

/**
 * A PIN is short, so it never leaves this device and never protects anything on its
 * own. The vault key is wrapped twice: by a key from the PIN, then by a random device
 * key the browser will not export. Someone with only the server's data has nothing to
 * guess against. Someone who copies this browser's files could still try every PIN.
 */
export interface PinSlot {
  kv: number;
  salt: Bytes;
  kdf: Kdf;
  device: CryptoKey;
  ct: Bytes;
  /** Wrong tries in a row. */
  misses: number;
}
export const MAX_PIN_TRIES = 10;

const pinAad = (uid: string, kv: number) => `journal/v1/pin|${uid}|${kv}`;
const pinKey = (pin: string, salt: Bytes, kdf: Kdf) => slotKey('passphrase', utf8(`pin:${pin}`), salt, kdf);

export async function createPinSlot(uid: string, kv: number, vk: Bytes, pin: string, kdf = DEFAULT_KDF): Promise<PinSlot> {
  const salt = randomBytes(32);
  const device = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const inner = await seal(await pinKey(pin, salt, kdf), vk, pinAad(uid, kv));
  return { kv, salt, kdf, device, ct: await seal(device, inner, pinAad(uid, kv)), misses: 0 };
}

export async function openPinSlot(uid: string, s: PinSlot, pin: string): Promise<Bytes> {
  const inner = await open(s.device, s.ct, pinAad(uid, s.kv));
  return open(await pinKey(pin, s.salt, s.kdf), inner, pinAad(uid, s.kv));
}

/** Returns a problem to show the user, or null when the PIN is acceptable. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{6}$/.test(pin)) return 'Use six digits.';
  const steps = new Set([...pin].slice(1).map((d, i) => Number(d) - Number(pin[i])));
  return steps.size === 1 && [0, 1, -1].includes([...steps][0]) ? 'That one is too easy to guess. Try another.' : null;
}
