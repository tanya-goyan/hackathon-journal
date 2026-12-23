/** Small IndexedDB wrapper. Everything about the journal in here is ciphertext. */
import type { Bytes } from '../crypto/core';
import type { Slot } from '../crypto/vault';
import type { Vault } from './cloud';

export interface DocRow {
  path: string;
  kv: number;
  rev: number;
  deleted: boolean;
  ct: Bytes;
}
export interface OutRow {
  path: string;
  kv: number;
  ct: Bytes;
}
export interface PartRow {
  id: string; // mediaId/full-0
  mediaId: string;
  name: string;
  ct: Bytes;
  sent: boolean;
}
export interface SliceRow {
  id: string; // recordingId/000001
  rec: string;
  kv: number;
  ct: Bytes;
}
export interface VaultRow {
  vault: Vault;
  slots: Slot[];
}
interface Tables {
  docs: DocRow;
  outbox: OutRow;
  parts: PartRow;
  slices: SliceRow;
}
type Table = keyof Tables;

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

const dbName = (uid: string) => `haven-${uid}`;

export class LocalStore {
  private constructor(private db: IDBDatabase) {}

  static async open(uid: string): Promise<LocalStore> {
    const r = indexedDB.open(dbName(uid), 1);
    r.onupgradeneeded = () => {
      for (const t of ['docs', 'outbox']) r.result.createObjectStore(t, { keyPath: 'path' });
      for (const t of ['parts', 'slices']) r.result.createObjectStore(t, { keyPath: 'id' });
      r.result.createObjectStore('meta');
    };
    const db = await done(r);
    db.onversionchange = () => db.close();
    return new LocalStore(db);
  }

  static wipe(uid: string): Promise<unknown> {
    return done(indexedDB.deleteDatabase(dbName(uid)));
  }

  private run<T>(t: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const tx = this.db.transaction(t, mode);
    const r = fn(tx.objectStore(t));
    // Resolve on commit, not on request success, so "saved" really means saved.
    return new Promise((ok, no) => {
      tx.oncomplete = () => ok(r.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  }

  all = <T extends Table>(t: T) => this.run<Tables[T][]>(t, 'readonly', (s) => s.getAll());
  put = <T extends Table>(t: T, row: Tables[T]) => this.run(t, 'readwrite', (s) => s.put(row));
  del = (t: Table, id: string) => this.run(t, 'readwrite', (s) => s.delete(id));
  /** Rows whose id starts with `prefix/`. */
  under = <T extends 'parts' | 'slices'>(t: T, prefix: string) =>
    this.run<Tables[T][]>(t, 'readonly', (s) => s.getAll(IDBKeyRange.bound(`${prefix}/`, `${prefix}/\uffff`)));
  delUnder = (t: 'parts' | 'slices', prefix: string) =>
    this.run(t, 'readwrite', (s) => s.delete(IDBKeyRange.bound(`${prefix}/`, `${prefix}/\uffff`)));

  getMeta = <T>(k: string) => this.run<T | undefined>('meta', 'readonly', (s) => s.get(k));
  setMeta = (k: string, v: unknown) => this.run('meta', 'readwrite', (s) => s.put(v, k));
  delMeta = (k: string) => this.run('meta', 'readwrite', (s) => s.delete(k));
  close = () => this.db.close();
}
