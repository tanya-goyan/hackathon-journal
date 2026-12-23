/**
 * The unlocked journal: decrypted entries in memory, encrypted copies in IndexedDB,
 * an outbox for unsent edits, and sync with Firestore (plan sections 7, 10 and 12).
 */
import {
  collection,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type DocumentSnapshot,
} from 'firebase/firestore';
import {
  concat,
  docAad,
  fromB64,
  open,
  openJson,
  openMedia,
  partCount,
  partName,
  randomBytes,
  randomId,
  seal,
  sealJson,
  sealMedia,
  toB64,
  TooLargeError,
  type Bytes,
  type Variant,
} from '../crypto/core';
import { deriveKeys, openLabel, type Keys, type Slot } from '../crypto/vault';
import {
  counts,
  DEFAULT_SETTINGS,
  hasContent,
  mergeEntries,
  mergeSettings,
  newEntry,
  type Collection,
  type Entry,
  type Media,
  type Settings,
} from '../domain/entry';
import { isoDate, milestone, streakOf } from '../domain/streak';
import { db, errorCode, fb, toVault, unfb, userDoc, type Vault } from './cloud';
import { preparePhoto } from './jpeg';
import type { LocalStore } from './local';
import { mediaStore } from './mediaStore';

const DAY = 86_400_000;
const TRASH_DAYS = 30;
const OVERLAP = 10 * 60_000;
/** Also report when a cached copy is confirmed by the server. Otherwise the first sync never finishes. */
const LIVE = { includeMetadataChanges: true };
const SMALL = 4096; // padded size limit for settings and collections
const SETTINGS = 'state/settings';
const LISTS = ['entries', 'journalCollections', 'state'] as const;

type Payload = Entry | Collection | Settings;
interface Known {
  rev: number;
  /** Null when deleted. */
  payload: Payload | null;
}
interface Pending {
  base: Payload | null;
  baseRev: number;
  /** Null means delete for good. */
  mine: Payload | null;
  seq: number;
  saved: boolean;
  /** Set when the server refused the write, so we stop retrying. */
  blocked?: string;
}
export interface Status {
  online: boolean;
  syncing: boolean;
  pending: number;
  /** An error code to show, never content. */
  error: string | null;
  ready: boolean;
  rotating: boolean;
  unreadable: number;
}
export interface RecordingInfo {
  kind: 'audio' | 'video';
  startedAt: number;
  mime: string;
  entryId: string;
}

const isEntry = (path: string) => path.startsWith('entries/');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export class Journal {
  entries = new Map<string, Entry>();
  collections = new Map<string, Collection>();
  settings: Settings = DEFAULT_SETTINGS;
  status: Status = { online: navigator.onLine, syncing: false, pending: 0, error: null, ready: false, rotating: false, unreadable: 0 };
  /** Changes on every update, for useSyncExternalStore. */
  version = 0;
  /** Called when this session can no longer continue. */
  onEnd: (why: 'rotated' | 'gone') => void = () => {};

  private known = new Map<string, Known>();
  private pending = new Map<string, Pending>();
  private broken = new Set<string>();
  private listeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private urls = new Map<string, Promise<string>>();
  private synced = new Set<string>();
  private saveTimer = 0;
  private sendTimer = 0;
  private retry = 0;
  private closed = false;
  private flushing: Promise<void> | null = null;
  private reencrypting = false;

  private constructor(
    readonly uid: string,
    private keys: Keys,
    private store: LocalStore,
  ) {}

  static async open(uid: string, vk: Bytes, vault: Vault, store: LocalStore): Promise<Journal> {
    const j = new Journal(uid, await deriveKeys(uid, vk, vault.vkVersion, vault.oldVks), store);
    vk.fill(0);
    await j.load();
    j.listen();
    return j;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private changed(status: Partial<Status> = {}) {
    if (this.closed) return;
    this.status = { ...this.status, ...status, pending: this.pending.size, unreadable: this.broken.size };
    this.version++;
    this.listeners.forEach((f) => f());
  }

  /* ---------- loading ---------- */

  private localAad = (path: string) => `journal/v1/local|${this.uid}|${path}`;

  private async load() {
    for (const row of await this.store.all('docs')) await this.accept(row.path, row, row.ct);
    for (const row of await this.store.all('outbox')) {
      const key = this.keys.local.get(row.kv);
      if (!key) continue;
      try {
        const p = await openJson<Pick<Pending, 'base' | 'baseRev' | 'mine'>>(key, row.ct, this.localAad(row.path));
        this.pending.set(row.path, { ...p, seq: 0, saved: true });
        this.show(row.path, p.mine);
      } catch {
        this.broken.add(`outbox:${row.path}`);
      }
    }
  }

  /** Puts a payload into the in-memory view. */
  private show(path: string, p: Payload | null) {
    const id = path.split('/')[1];
    if (path === SETTINGS) this.settings = { ...DEFAULT_SETTINGS, ...(p as Settings) };
    else {
      const map = (isEntry(path) ? this.entries : this.collections) as Map<string, Payload>;
      if (p) map.set(id, p);
      else map.delete(id);
    }
  }

  /** Takes in a stored version if it is newer than what this device has seen. */
  private async accept(path: string, d: { kv: number; rev: number; deleted: boolean }, ct: Bytes): Promise<boolean> {
    if (d.rev <= (this.known.get(path)?.rev ?? 0)) return false;
    let payload: Payload | null = null;
    if (!d.deleted) {
      const key = this.keys.doc.get(d.kv);
      if (!key) return false; // Written with a newer vault key. The vault listener ends this session.
      try {
        payload = await openJson<Payload>(key, ct, docAad(this.uid, path, d.rev, d.kv));
      } catch {
        this.broken.add(path);
        return false;
      }
    }
    if (d.rev <= (this.known.get(path)?.rev ?? 0)) return false; // A newer one arrived while decrypting.
    this.broken.delete(path);
    this.known.set(path, { rev: d.rev, payload });
    if (!this.pending.has(path)) this.show(path, payload);
    return true;
  }

  private listen() {
    const on = <K extends keyof WindowEventMap>(k: K, fn: () => void) => {
      window.addEventListener(k, fn);
      this.stops.push(() => window.removeEventListener(k, fn));
    };
    on('online', () => {
      this.retry = 0;
      this.changed({ online: true });
      void this.flush();
    });
    on('offline', () => this.changed({ online: false }));

    this.stops.push(
      onSnapshot(
        userDoc(this.uid),
        LIVE,
        (s) => {
          if (s.metadata.fromCache) return;
          if (!s.exists()) return this.onEnd('gone');
          const v = toVault(s.data());
          if (v.vkVersion !== this.keys.kv) return this.onEnd('rotated');
          this.changed({ rotating: v.rotating });
          if (v.rotating) void this.reencrypt();
        },
        () => {},
      ),
    );
    for (const list of LISTS) void this.listenTo(list);
    if (this.pending.size) void this.flush();
  }

  private async listenTo(list: (typeof LISTS)[number]) {
    const metaKey = `sync:${list}`;
    const since = (await this.store.getMeta<number>(metaKey)) ?? 0;
    if (this.closed) return;
    let queue = Promise.resolve();
    const receive = (docs: DocumentSnapshot[], fromCache: boolean) => {
          queue = queue.then(async () => {
            let last = 0;
            for (const s of docs) {
              if (this.closed) return;
              const d = s.data()!;
              const path = `${list}/${s.id}`;
              const ct = unfb(d.ct);
              if (await this.accept(path, d as DocumentData & { kv: number; rev: number; deleted: boolean }, ct)) {
                await this.store.put('docs', { path, kv: d.kv, rev: d.rev, deleted: d.deleted, ct });
              }
              last = Math.max(last, d.updatedAt?.toMillis() ?? 0);
            }
            if (last && !this.broken.size) await this.store.setMeta(metaKey, last);
            if (!fromCache && !this.synced.has(list)) {
              this.synced.add(list);
              if (this.synced.size === LISTS.length) this.afterFirstSync();
            }
            this.changed();
          });
          queue = queue.catch(() => {});
    };
    const failed = (e: unknown) => this.changed({ error: errorCode(e) });
    if (list === 'state') {
      // The rules allow reading state/settings by name only, never listing its parent.
      this.stops.push(onSnapshot(userDoc(this.uid, SETTINGS), LIVE, (s) => receive(s.exists() ? [s] : [], s.metadata.fromCache), failed));
      return;
    }
    const q = query(collection(db, `users/${this.uid}/${list}`), where('updatedAt', '>', Timestamp.fromMillis(Math.max(0, since - OVERLAP))));
    this.stops.push(
      onSnapshot(q, LIVE, (s) => receive(s.docChanges().filter((c) => c.type !== 'removed').map((c) => c.doc), s.metadata.fromCache), failed),
    );
  }

  private afterFirstSync() {
    this.changed({ ready: true });
    const old = Date.now() - TRASH_DAYS * DAY;
    for (const [id, e] of this.entries) if (e.trashedAt && e.trashedAt < old) this.purge(id);
    void this.cleanOrphans().catch(() => {});
  }

  /* ---------- editing ---------- */

  private put(path: string, mine: Payload | null) {
    const p = this.pending.get(path);
    const known = this.known.get(path);
    if (p) Object.assign(p, { mine, seq: p.seq + 1, saved: false, blocked: undefined });
    else this.pending.set(path, { base: known?.payload ?? null, baseRev: known?.rev ?? 0, mine, seq: 1, saved: false });
    this.show(path, mine);
    this.changed({ error: null });
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), 1000);
    clearTimeout(this.sendTimer);
    this.sendTimer = window.setTimeout(() => void this.flush(), 4000);
  }

  create(date?: string, collectionIds: string[] = []): string {
    const id = randomId();
    this.entries.set(id, newEntry(date, collectionIds));
    this.changed();
    return id;
  }

  edit(id: string, patch: Partial<Entry>) {
    const e = this.entries.get(id);
    if (!e) return;
    const next = { ...e, ...patch, modifiedAt: Date.now() };
    const path = `entries/${id}`;
    // An accidental tap must not create anything, so empty new entries stay in memory.
    if (!hasContent(next) && !this.known.has(path)) {
      this.entries.set(id, next);
      if (this.pending.delete(path)) void this.store.del('outbox', path);
      return this.changed();
    }
    this.put(path, next);
  }

  /** Call when leaving the editor. Returns a milestone if this visit crossed one. */
  async leave(id: string, before: number): Promise<5 | 30 | null> {
    const e = this.entries.get(id);
    if (!e) return null;
    if (!hasContent(e) && !this.known.has(`entries/${id}`)) {
      this.entries.delete(id);
      this.changed();
      return null;
    }
    const s = this.streak();
    if (s.best > this.settings.bestStreak) this.setSettings({ bestStreak: s.best });
    await this.save();
    void this.flush();
    return milestone(before, s.current);
  }

  streak = () =>
    streakOf([...this.entries.values()].filter(counts).map((e) => e.entryDate), isoDate(), this.settings.bestStreak);

  setSettings = (patch: Partial<Settings>) => this.put(SETTINGS, { ...this.settings, ...patch });

  addCollection(name: string): string {
    const id = randomId();
    this.put(`journalCollections/${id}`, { name, color: 'accent', order: this.collections.size });
    return id;
  }
  renameCollection(id: string, name: string) {
    const c = this.collections.get(id);
    if (c) this.put(`journalCollections/${id}`, { ...c, name });
  }
  removeCollection(id: string) {
    for (const [e, v] of this.entries)
      if (v.collectionIds.includes(id)) this.edit(e, { collectionIds: v.collectionIds.filter((x) => x !== id) });
    this.put(`journalCollections/${id}`, null);
  }

  /** Where the latest version of an entry is, in the user's words. */
  saved(id: string): string {
    const p = this.pending.get(`entries/${id}`);
    if (!p) return this.known.has(`entries/${id}`) ? 'Saved' : '';
    if (p.blocked) return 'Not backed up';
    return !p.saved ? 'Saving' : this.status.online ? 'Saved here · syncing' : 'Saved on this device';
  }

  /** "Delete now": writes the empty marker and removes the media. */
  purge(id: string) {
    const path = `entries/${id}`;
    if (this.known.has(path)) return this.put(path, null);
    for (const m of this.entries.get(id)?.media ?? []) void this.dropMedia(m.mediaId);
    this.entries.delete(id);
    this.pending.delete(path);
    void this.store.del('outbox', path);
    this.changed();
  }

  /** Writes unsaved edits, encrypted, to this device. */
  async save() {
    clearTimeout(this.saveTimer);
    for (const [path, p] of [...this.pending]) {
      if (p.saved) continue;
      const seq = p.seq;
      const kv = this.keys.kv;
      try {
        const ct = await sealJson(
          this.keys.local.get(kv)!,
          { base: p.base, baseRev: p.baseRev, mine: p.mine },
          this.localAad(path),
          4 * 1024 * 1024,
        );
        if (this.pending.get(path) !== p) continue;
        await this.store.put('outbox', { path, kv, ct });
        if (p.seq === seq) {
          p.saved = true;
          this.changed();
        }
      } catch (e) {
        this.changed({ error: (e as Error).name === 'QuotaExceededError' ? 'storage-full' : 'local-save-failed' });
      }
    }
  }

  /* ---------- sending ---------- */

  /** Sends the outbox. Only one tab does this at a time. */
  flush(): Promise<void> {
    clearTimeout(this.sendTimer);
    this.flushing ??= this.send().finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async send() {
    if (this.closed || !navigator.onLine || !this.pending.size) return;
    await navigator.locks.request(`haven-outbox-${this.uid}`, async () => {
      this.changed({ syncing: true });
      try {
        for (;;) {
          const next = [...this.pending].find(([, p]) => !p.blocked);
          if (!next || this.closed) break;
          await this.save();
          try {
            await this.push(...next);
            this.retry = 0;
          } catch (e) {
            const code = e instanceof TooLargeError ? 'too-large' : errorCode(e);
            if (['permission-denied', 'unauthorized', 'too-large', 'invalid-argument'].includes(code)) {
              next[1].blocked = code; // Kept on this device and shown to the user.
              this.changed({ error: code });
            } else {
              const wait = Math.min(60_000, 2000 * 2 ** this.retry++);
              this.sendTimer = window.setTimeout(() => void this.flush(), wait);
              break;
            }
          }
        }
      } finally {
        this.changed({ syncing: false });
      }
    });
  }

  private async push(path: string, p: Pending) {
    const { seq, mine, base, baseRev } = p;
    if (isEntry(path) && mine) await this.uploadMedia((mine as Entry).media);
    const kv = this.keys.kv;
    const at = userDoc(this.uid, path);
    let copy: Entry | null = null;

    const result = await runTransaction(db, async (tx) => {
      copy = null;
      const snap = await tx.get(at);
      const d = snap.data();
      const rev: number = d?.rev ?? 0;
      let theirs: Payload | null = null;
      let out: Payload | null = mine;
      if (d && !d.deleted && rev !== baseRev) {
        const key = this.keys.doc.get(d.kv);
        if (!key) throw Object.assign(new Error(), { code: 'permission-denied' });
        theirs = await openJson<Payload>(key, unfb(d.ct), docAad(this.uid, path, rev, d.kv));
        if (!mine) {
          // We deleted it, but someone wrote more. Text beats deletion.
          if (isEntry(path) && (theirs as Entry).body !== (base as Entry | null)?.body) return { rev, payload: theirs };
        } else if (isEntry(path)) {
          const m = mergeEntries(base as Entry | null, mine as Entry, theirs as Entry, path.split('/')[1]);
          out = m.merged;
          copy = m.copy;
        } else if (path === SETTINGS) {
          out = mergeSettings(mine as Settings, theirs as Settings);
        }
        if (same(out, theirs)) return { rev, payload: theirs };
      }
      if (d?.deleted) {
        // Deleted there, edited here: keep our text as a new entry.
        if (mine && isEntry(path)) copy = { ...(mine as Entry), trashedAt: null, conflictOf: null };
        return { rev, payload: null };
      }
      if (!d && !out) return { rev: 0, payload: null };
      const ct = out
        ? await sealJson(this.keys.doc.get(kv)!, out, docAad(this.uid, path, rev + 1, kv), isEntry(path) ? undefined : SMALL)
        : (new Uint8Array(0) as Bytes);
      tx.set(at, { v: 1, kv, rev: rev + 1, deleted: !out, ct: fb(ct), updatedAt: serverTimestamp() });
      return { rev: rev + 1, payload: out, ct };
    });

    if ((this.known.get(path)?.rev ?? 0) <= result.rev) {
      this.known.set(path, { rev: result.rev, payload: result.payload });
      if ('ct' in result && result.ct) {
        await this.store.put('docs', { path, kv, rev: result.rev, deleted: !result.payload, ct: result.ct });
      }
    }
    if (p.seq === seq) {
      this.pending.delete(path);
      await this.store.del('outbox', path);
      this.show(path, this.known.get(path)?.payload ?? null);
    } else {
      // More typing happened during the send. Carry on from the version just stored.
      if (p.mine && result.payload && isEntry(path) && !copy) {
        p.mine = mergeEntries(mine as Entry, p.mine as Entry, result.payload as Entry, path.split('/')[1]).merged;
        this.show(path, p.mine);
      }
      Object.assign(p, { base: result.payload, baseRev: result.rev, saved: false });
    }
    if (copy) {
      const id = randomId();
      this.put(`entries/${id}`, copy);
    }
    if (isEntry(path)) {
      if (result.payload) for (const m of (result.payload as Entry).media) await this.store.delUnder('parts', m.mediaId);
      else if (!copy) for (const m of (base as Entry | null)?.media ?? []) await this.dropMedia(m.mediaId);
    }
    this.changed();
  }

  /** Throws away unsent edits and goes back to the last synced version. */
  async discardPending() {
    if (this.flushing) return false;
    for (const path of [...this.pending.keys()]) {
      this.pending.delete(path);
      await this.store.del('outbox', path);
      this.show(path, this.known.get(path)?.payload ?? (path === SETTINGS ? DEFAULT_SETTINGS : null));
    }
    this.changed({ error: null });
    return true;
  }

  /** Bytes of media in the cloud copy. Text is tiny by comparison. */
  mediaBytes = () =>
    [...this.entries.values()].reduce((n, e) => n + e.media.reduce((k, m) => k + m.byteLength + (m.thumb?.byteLength ?? 0), 0), 0);

  /** Lets a refused change try again, for example after the user fixed the cause. */
  retryNow() {
    for (const p of this.pending.values()) p.blocked = undefined;
    this.retry = 0;
    this.changed({ error: null });
    return this.flush();
  }

  /* ---------- media ---------- */

  /** Every part must exist before the entry that points to it is written. */
  private async uploadMedia(list: Media[]) {
    for (const m of list) {
      for (const part of await this.store.under('parts', m.mediaId)) {
        if (part.sent) continue;
        await mediaStore.put(this.uid, m.mediaId, part.name, part.ct);
        await this.store.put('parts', { ...part, sent: true });
      }
    }
  }

  private async storeMedia(mediaId: string, key: Bytes, variant: Variant, data: Bytes) {
    const parts = await sealMedia(key, this.uid, mediaId, variant, data);
    for (let i = 0; i < parts.length; i++) {
      const name = partName(variant, i);
      await this.store.put('parts', { id: `${mediaId}/${name}`, mediaId, name, ct: parts[i], sent: false });
    }
    this.urls.set(`${mediaId}/${variant}`, Promise.resolve(URL.createObjectURL(new Blob([data], { type: variant === 'thumb' ? 'image/jpeg' : undefined }))));
    return parts.length;
  }

  async addPhoto(id: string, file: Blob) {
    const { full, thumb } = await preparePhoto(file);
    const mediaId = randomId();
    const key = randomBytes(32);
    const parts = await this.storeMedia(mediaId, key, 'full', full.data);
    await this.storeMedia(mediaId, key, 'thumb', thumb.data);
    this.attach(id, {
      mediaId,
      kind: 'photo',
      key: toB64(key),
      mime: 'image/jpeg',
      parts,
      byteLength: full.data.length,
      caption: '',
      width: full.width,
      height: full.height,
      thumb: { byteLength: thumb.data.length, mime: 'image/jpeg' },
    });
  }

  /** Adds an audio or video file from the device exactly as it is. */
  async addClip(id: string, kind: 'audio' | 'video', file: Blob, seconds: number) {
    const data = new Uint8Array(await file.arrayBuffer());
    const mediaId = randomId();
    const key = randomBytes(32);
    const parts = await this.storeMedia(mediaId, key, 'full', data);
    const mime = file.type || (kind === 'audio' ? 'audio/mpeg' : 'video/mp4');
    this.attach(id, { mediaId, kind, key: toB64(key), mime, parts, byteLength: data.length, caption: '', duration: seconds });
  }

  private attach(id: string, m: Media) {
    const e = this.entries.get(id);
    if (e) this.edit(id, { media: [...e.media, m] });
  }

  /** A blob: URL for a photo or recording, decrypted on first use. */
  mediaUrl(m: Media, variant: Variant = 'full'): Promise<string> {
    const k = `${m.mediaId}/${variant}`;
    let url = this.urls.get(k);
    if (!url) {
      url = this.readMedia(m, variant).then((b) =>
        URL.createObjectURL(new Blob([b], { type: variant === 'thumb' ? m.thumb!.mime : m.mime })),
      );
      this.urls.set(k, url);
      url.catch(() => this.urls.delete(k));
    }
    return url;
  }

  async readMedia(m: Media, variant: Variant = 'full'): Promise<Bytes> {
    const size = variant === 'thumb' ? m.thumb!.byteLength : m.byteLength;
    const local = new Map((await this.store.under('parts', m.mediaId)).map((p) => [p.name, p.ct]));
    const parts: Bytes[] = [];
    for (let i = 0; i < partCount(size); i++) {
      const name = partName(variant, i);
      parts.push(local.get(name) ?? (await mediaStore.get(this.uid, m.mediaId, name)));
    }
    return openMedia(fromB64(m.key), this.uid, m.mediaId, variant, parts, size);
  }

  private async dropMedia(mediaId: string) {
    await this.store.delUnder('parts', mediaId);
    try {
      await mediaStore.remove(this.uid, mediaId);
    } catch {
      // Orphan cleanup removes anything left behind.
    }
  }

  /** Deletes files no entry points to, once they are 30 days old (plan section 10.5). */
  private async cleanOrphans() {
    const last = (await this.store.getMeta<number>('cleaned')) ?? 0;
    if (Date.now() - last < DAY || this.broken.size || this.status.rotating) return;
    const used = new Set([...this.entries.values()].flatMap((e) => e.media.map((m) => m.mediaId)));
    for (const id of await mediaStore.old(this.uid, Date.now() - TRASH_DAYS * DAY)) {
      if (this.closed || this.broken.size) return;
      if (!used.has(id)) await mediaStore.remove(this.uid, id);
    }
    await this.store.setMeta('cleaned', Date.now());
  }

  /* ---------- recordings: each slice is saved at once ---------- */

  private sliceAad = (rec: string, n: number) => `journal/v1/slice|${this.uid}|${rec}|${n}`;

  async saveSlice(rec: string, n: number, data: Bytes) {
    const kv = this.keys.kv;
    const ct = await seal(this.keys.local.get(kv)!, data, this.sliceAad(rec, n));
    await this.store.put('slices', { id: `${rec}/${String(n).padStart(6, '0')}`, rec, kv, ct });
  }

  startRecording = (rec: string, info: RecordingInfo) =>
    this.saveSlice(rec, 0, new TextEncoder().encode(JSON.stringify(info)) as Bytes);

  discardRecording = (rec: string) => this.store.delUnder('slices', rec);

  /** Joins the slices, attaches the recording to its entry, then clears the slices. */
  async finishRecording(rec: string, seconds: number, transcript?: Media['transcript']): Promise<string | null> {
    const rows = await this.store.under('slices', rec);
    const plain = await Promise.all(
      rows.map((r) => open(this.keys.local.get(r.kv)!, r.ct, this.sliceAad(rec, Number(r.id.split('/')[1])))),
    );
    if (plain.length < 2) {
      await this.discardRecording(rec);
      return null;
    }
    const info = JSON.parse(new TextDecoder().decode(plain[0])) as RecordingInfo;
    let id = info.entryId;
    if (!this.entries.has(id)) {
      const at = new Date(info.startedAt);
      id = this.create(isoDate(at));
      this.edit(id, { heading: 'Recovered recording' });
    }
    const data = concat(...plain.slice(1));
    const mediaId = randomId();
    const key = randomBytes(32);
    const parts = await this.storeMedia(mediaId, key, 'full', data);
    this.attach(id, {
      mediaId,
      kind: info.kind,
      key: toB64(key),
      mime: info.mime,
      parts,
      byteLength: data.length,
      caption: '',
      duration: seconds,
      transcript,
    });
    await this.save();
    await this.discardRecording(rec);
    return id;
  }

  /** Picks up recordings cut short by a crash or closed tab. */
  async recoverRecordings(): Promise<number> {
    const recs = new Map<string, number>();
    for (const s of await this.store.all('slices')) recs.set(s.rec, (recs.get(s.rec) ?? -1) + 1);
    let n = 0;
    // Slices are three seconds long, so the count gives a close enough length.
    for (const [rec, slices] of recs) if (await this.finishRecording(rec, slices * 3)) n++;
    return n;
  }

  /* ---------- rotation ---------- */

  /** Re-encrypts everything under the current vault key. Safe to stop and resume. */
  private async reencrypt() {
    if (this.reencrypting) return;
    this.reencrypting = true;
    const kv = this.keys.kv;
    try {
      for (const list of LISTS) {
        const old: DocumentSnapshot[] =
          list === 'state'
            ? [await getDocFromServer(userDoc(this.uid, SETTINGS))]
            : (await getDocsFromServer(query(collection(db, `users/${this.uid}/${list}`), where('kv', '<', kv)))).docs;
        for (const s of old) {
          if (this.closed) return;
          const seen = s.data();
          if (!seen || seen.deleted || seen.kv >= kv) continue;
          const path = `${list}/${s.id}`;
          await runTransaction(db, async (tx) => {
            const d = (await tx.get(s.ref)).data()!;
            if (d.deleted || d.kv >= kv) return;
            const plain = await openJson(this.keys.doc.get(d.kv)!, unfb(d.ct), docAad(this.uid, path, d.rev, d.kv));
            const ct = await sealJson(this.keys.doc.get(kv)!, plain, docAad(this.uid, path, d.rev + 1, kv));
            tx.set(s.ref, { v: 1, kv, rev: d.rev + 1, deleted: false, ct: fb(ct), updatedAt: serverTimestamp() });
          });
        }
      }
      if (!this.closed) await updateDoc(userDoc(this.uid), { rotating: false, updatedAt: serverTimestamp() });
    } catch (e) {
      if (this.closed) return;
      this.changed({ error: errorCode(e) });
      await pause(10_000);
      this.reencrypting = false;
      if (!this.closed && this.status.rotating) void this.reencrypt();
    } finally {
      this.reencrypting = false;
    }
  }

  slotLabel = (slot: Slot) => openLabel(this.keys, this.uid, slot);

  /* ---------- locking ---------- */

  /** Saves the draft encrypted, then clears keys and decrypted text. */
  async close() {
    await this.save();
    this.closed = true;
    clearTimeout(this.sendTimer);
    this.stops.forEach((f) => f());
    for (const u of this.urls.values()) void u.then((x) => URL.revokeObjectURL(x), () => {});
    this.urls.clear();
    this.entries.clear();
    this.collections.clear();
    this.known.clear();
    this.pending.clear();
    this.keys.doc.clear();
    this.keys.local.clear();
    this.listeners.clear();
  }
}
