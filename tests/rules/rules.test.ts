import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { getBytes, listAll, ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let env: RulesTestEnvironment;
const google = { email_verified: true, firebase: { sign_in_provider: 'google.com' } } as never;
const bytes = (n: number) => Bytes.fromUint8Array(new Uint8Array(n));
const as = (uid: string, token = google) => env.authenticatedContext(uid, token);
const db = (uid: string, token = google) => as(uid, token).firestore() as unknown as Firestore;

const vault = (o = {}) => ({
  v: 1, vkVersion: 1, rotating: false, oldVks: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...o,
});
const slot = (o = {}) => ({
  v: 1, kv: 1, type: 'recovery', salt: bytes(32), credentialId: null, kdf: null, ct: bytes(60), label: null, createdAt: serverTimestamp(), ...o,
});
const item = (o = {}) => ({ v: 1, kv: 1, rev: 1, deleted: false, ct: bytes(1052), updatedAt: serverTimestamp(), ...o });

const admin = (fn: (d: Firestore) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (c) => void (await fn(c.firestore() as unknown as Firestore)));
const allow = (uid: string) => admin((d) => setDoc(doc(d, `allowedUsers/${uid}`), {}));

async function setup(uid = 'ann') {
  await allow(uid);
  const d = db(uid);
  const b = writeBatch(d);
  b.set(doc(d, `users/${uid}`), vault());
  b.set(doc(d, `users/${uid}/keySlots/s1`), slot());
  b.set(doc(d, `users/${uid}/state/settings`), item());
  await assertSucceeds(b.commit());
  return d;
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-haven',
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync('firestore.rules', 'utf8').replace('[/* invited.txt */]', "['friend@example.com']"),
    },
    storage: { host: '127.0.0.1', port: 9199, rules: readFileSync('storage.rules', 'utf8') },
  });
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
});
afterAll(() => env.cleanup());

describe('vault', () => {
  it('needs the allowlist, a verified account and the right owner', async () => {
    await assertFails(setDoc(doc(db('ann'), 'users/ann'), vault()));
    await allow('ann');
    const unverified = { email_verified: false, firebase: { sign_in_provider: 'password' } } as never;
    await assertFails(setDoc(doc(db('ann', unverified), 'users/ann'), vault()));
    await assertFails(setDoc(doc(db('bob'), 'users/ann'), vault()));
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore() as unknown as Firestore, 'users/ann'), vault()));
    await assertFails(setDoc(doc(db('ann'), 'users/ann'), vault({ extra: 1 })));
    await assertSucceeds(setDoc(doc(db('ann'), 'users/ann'), vault()));
  });
  it('invites by verified email', async () => {
    const mail = (email: string, verified = true) => ({ email, email_verified: verified, firebase: { sign_in_provider: verified ? 'google.com' : 'password' } }) as never;
    await assertFails(setDoc(doc(db('eve', mail('eve@example.com')), 'users/eve'), vault()));
    await assertFails(setDoc(doc(db('fay', mail('friend@example.com', false)), 'users/fay'), vault()));
    await assertSucceeds(setDoc(doc(db('fay', mail('friend@example.com')), 'users/fay'), vault()));
  });
  it('cannot be created while a deletion is recorded', async () => {
    await allow('ann');
    await admin((d) => setDoc(doc(d, 'deletions/ann'), {}));
    await assertFails(setDoc(doc(db('ann'), 'users/ann'), vault()));
  });
  it('cannot be listed, overwritten, have oldVks changed or be deleted by someone else', async () => {
    const d = await setup();
    await assertFails(getDocs(collection(d, 'users')));
    await assertFails(deleteDoc(doc(db('bob'), 'users/ann')));
    await assertFails(setDoc(doc(d, 'users/ann'), vault()));
    await assertFails(updateDoc(doc(d, 'users/ann'), { oldVks: bytes(60), updatedAt: serverTimestamp() }));
  });
  it('rotation moves one version at a time and blocks writes with the old key', async () => {
    const d = await setup();
    await assertSucceeds(setDoc(doc(d, 'users/ann/entries/e'), item()));
    const up = (o: object) => updateDoc(doc(d, 'users/ann'), { updatedAt: serverTimestamp(), ...o });
    await assertFails(up({ vkVersion: 3, rotating: true, oldVks: bytes(60) }));
    await assertFails(up({ vkVersion: 2, rotating: true, oldVks: bytes(61) }));
    await assertSucceeds(up({ vkVersion: 2, rotating: true, oldVks: bytes(60) }));
    await assertFails(setDoc(doc(d, 'users/ann/entries/e'), item({ rev: 2, kv: 1 })));
    await assertSucceeds(setDoc(doc(d, 'users/ann/entries/e'), item({ rev: 2, kv: 2 })));
    await assertSucceeds(up({ rotating: false }));
    await assertSucceeds(up({ vkVersion: 3, rotating: true, oldVks: bytes(92) }));
  });
});

describe('key slots', () => {
  it('checks the shape and strength, and can never be edited', async () => {
    const d = await setup();
    const at = (id: string) => doc(d, `users/ann/keySlots/${id}`);
    const kdf = { alg: 'argon2id', mKiB: 65536, t: 3, p: 1 };
    await assertSucceeds(setDoc(at('a'), slot({ type: 'passphrase', kdf })));
    await assertSucceeds(setDoc(at('b'), slot({ type: 'passkey', credentialId: bytes(32) })));
    await assertFails(setDoc(at('c'), slot({ type: 'passphrase', kdf: { ...kdf, mKiB: 1024 } })));
    await assertFails(setDoc(at('c'), slot({ ct: bytes(61) })));
    await assertFails(setDoc(at('c'), slot({ kv: 2 })));
    await assertFails(setDoc(at('c'), slot({ type: 'other' })));
    await assertFails(setDoc(at('a'), slot()));
    await assertFails(getDocs(collection(db('bob'), 'users/ann/keySlots')));
    await assertSucceeds(deleteDoc(at('a')));
  });
});

describe('entries', () => {
  it('enforces rev order, size and shape', async () => {
    const d = await setup();
    const e = doc(d, 'users/ann/entries/e');
    await assertFails(setDoc(e, item({ rev: 2 })));
    await assertFails(setDoc(e, item({ ct: bytes(1051) })));
    await assertFails(setDoc(e, item({ ct: bytes(524317) })));
    await assertFails(setDoc(e, item({ heading: 'plaintext' })));
    await assertFails(setDoc(e, item({ ct: 'text' })));
    await assertSucceeds(setDoc(e, item({ ct: bytes(524316) })));
    for (const rev of [0, 1, 3]) await assertFails(setDoc(e, item({ rev })));
    await assertSucceeds(setDoc(e, item({ rev: 2 })));
    await assertFails(getDoc(doc(db('bob'), 'users/ann/entries/e')));
    await assertFails(deleteDoc(doc(db('bob'), 'users/ann/entries/e')));
  });
  it('a deleted entry is empty and cannot be revived', async () => {
    const d = await setup();
    const e = doc(d, 'users/ann/entries/e');
    await assertSucceeds(setDoc(e, item()));
    await assertFails(setDoc(e, item({ rev: 2, deleted: true })));
    await assertSucceeds(setDoc(e, item({ rev: 2, deleted: true, ct: bytes(0) })));
    await assertFails(setDoc(e, item({ rev: 3 })));
  });
  it('the owner can delete everything and start over', async () => {
    const d = await setup();
    await assertSucceeds(setDoc(doc(d, 'users/ann/entries/e'), item()));
    for (const p of ['entries/e', 'keySlots/s1', 'state/settings']) await assertSucceeds(deleteDoc(doc(d, `users/ann/${p}`)));
    await assertSucceeds(deleteDoc(doc(d, 'users/ann')));
    await assertSucceeds(setDoc(doc(d, 'users/ann'), vault()));
  });
  it('nothing can be written once the vault is gone', async () => {
    const d = await setup();
    await admin((a) => deleteDoc(doc(a, 'users/ann')));
    await assertFails(setDoc(doc(d, 'users/ann/entries/e'), item()));
    await assertFails(setDoc(doc(d, 'users/ann/keySlots/x'), slot()));
  });
  it('clients cannot touch the allowlist or deletion markers', async () => {
    const d = await setup();
    for (const p of ['allowedUsers/ann', 'deletions/ann']) {
      await assertFails(getDoc(doc(d, p)));
      await assertFails(setDoc(doc(d, p), {}));
    }
  });
});

describe('media', () => {
  const id = 'abcdefghijklmnopqrstuv';
  const type = { contentType: 'application/octet-stream' };
  const file = (uid: string, path: string) => ref(as(uid).storage() as never, path);
  const data = new Uint8Array(65552);

  it('needs a vault', async () => {
    await assertFails(uploadBytes(file('ann', `users/ann/media/${id}/full-0`), data, type));
  });
  it('accepts a valid part once and refuses to replace it', async () => {
    await setup();
    const f = file('ann', `users/ann/media/${id}/full-0`);
    await assertSucceeds(uploadBytes(f, data, type));
    await assertFails(uploadBytes(f, data, type));
    await assertSucceeds(getBytes(f));
    await assertSucceeds(listAll(file('ann', 'users/ann/media')));
    await assertFails(getBytes(file('bob', `users/ann/media/${id}/full-0`)));
    await assertFails(listAll(file('bob', 'users/ann/media')));
  });
  it('checks name, type and size', async () => {
    await setup();
    await assertFails(uploadBytes(file('ann', `users/ann/media/${id}/photo.jpg`), data, type));
    await assertFails(uploadBytes(file('ann', 'users/ann/media/short/full-0'), data, type));
    await assertFails(uploadBytes(file('ann', `users/ann/media/${id}/full-0`), data, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(file('ann', `users/ann/media/${id}/full-0`), new Uint8Array(100), type));
    await assertFails(uploadBytes(file('ann', `users/ann/media/${id}/full-0`), new Uint8Array(4194321), type));
  });
});

describe('media pieces in Firestore (free plan)', () => {
  const id = 'abcdefghijklmnopqrstuv_full-0_0';
  const piece = (o = {}) => ({ v: 1, i: 0, count: 1, ct: bytes(921600), createdAt: serverTimestamp(), ...o });
  it('needs a vault, the owner and a valid shape, and is never replaced', async () => {
    await assertFails(setDoc(doc(db('ann'), `users/ann/media/${id}`), piece()));
    const d = await setup();
    const at = doc(d, `users/ann/media/${id}`);
    await assertFails(setDoc(at, piece({ ct: bytes(921601) })));
    await assertFails(setDoc(at, piece({ i: 1 })));
    await assertFails(setDoc(at, piece({ count: 6 })));
    await assertFails(setDoc(at, piece({ name: 'beach.jpg' })));
    await assertFails(setDoc(doc(d, 'users/ann/media/short'), piece()));
    await assertSucceeds(setDoc(at, piece()));
    await assertFails(setDoc(at, piece()));
    await assertFails(getDoc(doc(db('bob'), `users/ann/media/${id}`)));
    await assertFails(deleteDoc(doc(db('bob'), `users/ann/media/${id}`)));
    await assertSucceeds(deleteDoc(at));
  });
});
