/**
 * Where encrypted photo, voice and video files are kept.
 *
 * Cloud Storage is the plan's choice, but it needs a paid Firebase project. On the free
 * plan the same ciphertext goes into Firestore, cut into pieces that fit a document.
 * Neither place ever sees anything readable.
 */
import {
  Bytes as FBytes,
  collection,
  deleteDoc,
  doc,
  documentId,
  getDocFromServer,
  getDocsFromServer,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { deleteObject, getBytes, getMetadata, listAll, ref, uploadBytesResumable } from 'firebase/storage';
import { concat, type Bytes } from '../crypto/core';
import { db, errorCode, fb, storage, unfb } from './cloud';

export const FREE_PLAN = import.meta.env.VITE_MEDIA_STORE === 'firestore';
const MB = 1024 * 1024;
/** Largest file accepted, per kind. The free database holds 1 GB in total. */
export const LIMITS_MB = FREE_PLAN ? { photo: 20, audio: 20, video: 20 } : { photo: 50, audio: 100, video: 250 };

interface Store {
  put(uid: string, mediaId: string, part: string, ct: Bytes): Promise<void>;
  get(uid: string, mediaId: string, part: string): Promise<Bytes>;
  remove(uid: string, mediaId: string): Promise<void>;
  /** Files last written before `before`, by media id. */
  old(uid: string, before: number): Promise<string[]>;
}

const root = (uid: string) => `users/${uid}/media`;

const bucket: Store = {
  async put(uid, mediaId, part, ct) {
    const at = ref(storage, `${root(uid)}/${mediaId}/${part}`);
    try {
      await uploadBytesResumable(at, ct, { contentType: 'application/octet-stream' });
    } catch (e) {
      // Refused because it is already there from an earlier attempt? Then it is done.
      if (errorCode(e) !== 'unauthorized') throw e;
      await getMetadata(at).catch(() => {
        throw e;
      });
    }
  },
  get: async (uid, mediaId, part) => new Uint8Array(await getBytes(ref(storage, `${root(uid)}/${mediaId}/${part}`))) as Bytes,
  async remove(uid, mediaId) {
    for (const f of (await listAll(ref(storage, `${root(uid)}/${mediaId}`))).items) await deleteObject(f);
  },
  async old(uid, before) {
    const out: string[] = [];
    for (const folder of (await listAll(ref(storage, root(uid)))).prefixes) {
      const [first] = (await listAll(folder)).items;
      if (first && Date.parse((await getMetadata(first)).timeCreated) < before) out.push(folder.name);
    }
    return out;
  },
};

/** Fits a Firestore document (1 MiB) with room for the other fields. */
const PIECE = 900 * 1024;
const pieceId = (mediaId: string, part: string, i: number) => `${mediaId}_${part}_${i}`;

const database: Store = {
  async put(uid, mediaId, part, ct) {
    const count = Math.ceil(ct.length / PIECE);
    for (let i = 0; i < count; i++) {
      const at = doc(db, root(uid), pieceId(mediaId, part, i));
      try {
        await setDoc(at, { v: 1, i, count, ct: fb(ct.slice(i * PIECE, (i + 1) * PIECE) as Bytes), createdAt: serverTimestamp() });
      } catch (e) {
        // The rules never allow replacing a piece, so a refusal may mean it already arrived.
        if (errorCode(e) !== 'permission-denied' || !(await getDocFromServer(at)).exists()) throw e;
      }
    }
  },
  async get(uid, mediaId, part) {
    const first = await getDocFromServer(doc(db, root(uid), pieceId(mediaId, part, 0)));
    if (!first.exists()) throw Object.assign(new Error(), { code: 'not-found' });
    const rest = await Promise.all(
      Array.from({ length: first.data().count - 1 }, (_, i) => getDocFromServer(doc(db, root(uid), pieceId(mediaId, part, i + 1)))),
    );
    return concat(...[first, ...rest].map((d) => unfb(d.data()!.ct as FBytes)));
  },
  async remove(uid, mediaId) {
    const q = query(collection(db, root(uid)), where(documentId(), '>=', `${mediaId}_`), where(documentId(), '<', `${mediaId}_\uffff`));
    for (const d of (await getDocsFromServer(q)).docs) await deleteDoc(d.ref);
  },
  // Finding strays here would mean downloading every file, which the free quota can't afford.
  // Deleting an entry already removes its files.
  old: async () => [],
};

export const mediaStore: Store = FREE_PLAN ? database : bucket;
export const tooBig = (kind: keyof typeof LIMITS_MB, bytes: number) => bytes > LIMITS_MB[kind] * MB;
