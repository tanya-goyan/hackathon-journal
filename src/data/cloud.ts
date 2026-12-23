/** Firestore, Storage and Functions handles, plus conversions to and from stored documents. */
import { Bytes as FBytes, connectFirestoreEmulator, doc, initializeFirestore, type DocumentData } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { connectStorageEmulator, getStorage } from 'firebase/storage';
import type { Bytes } from '../crypto/core';
import type { Slot } from '../crypto/vault';
import { app, LOCAL } from '../shared/firebase';

export const db = initializeFirestore(app, {}); // In-memory cache only. See plan section 12.
export const storage = getStorage(app);
export const functions = getFunctions(app, 'us-central1');
if (LOCAL) {
  const port = Number(location.port);
  connectFirestoreEmulator(db, location.hostname, port);
  connectStorageEmulator(storage, location.hostname, port);
  connectFunctionsEmulator(functions, location.hostname, port);
}

export const fb = (b: Bytes) => FBytes.fromUint8Array(b);
export const unfb = (b: FBytes): Bytes => b.toUint8Array().slice() as Bytes;

export interface Vault {
  vkVersion: number;
  rotating: boolean;
  oldVks: Bytes | null;
}

export const userDoc = (uid: string, path = '') => doc(db, `users/${uid}${path && '/' + path}`);

export const toVault = (d: DocumentData): Vault => ({
  vkVersion: d.vkVersion,
  rotating: d.rotating,
  oldVks: d.oldVks ? unfb(d.oldVks) : null,
});

export const toSlot = (id: string, d: DocumentData): Slot => ({
  id,
  kv: d.kv,
  type: d.type,
  salt: unfb(d.salt),
  credentialId: d.credentialId ? unfb(d.credentialId) : null,
  kdf: d.kdf,
  ct: unfb(d.ct),
  label: d.label ? unfb(d.label) : null,
});

export const errorCode = (e: unknown): string => String((e as { code?: string })?.code ?? 'unknown').replace(/^.*\//, '');
