/** Decrypted payload types and conflict merging (plan sections 7 and 12). */
import { randomId } from '../crypto/core';
import { isoDate, localTime } from './streak';

export interface Transcript {
  text: string;
  lang: string;
  source: 'typed' | 'browser' | 'device';
  edited: boolean;
}

export interface Media {
  mediaId: string;
  kind: 'photo' | 'audio' | 'video';
  /** Base64 of this file's own random key. */
  key: string;
  mime: string;
  parts: number;
  byteLength: number;
  caption: string;
  width?: number;
  height?: number;
  duration?: number;
  thumb?: { byteLength: number; mime: string };
  transcript?: Transcript;
}

export interface Entry {
  heading: string;
  body: string;
  entryDate: string;
  entryTime: string;
  timeZone: string;
  createdAt: number;
  modifiedAt: number;
  collectionIds: string[];
  media: Media[];
  /** Sticker ids from src/app/stickers.tsx. Missing on older entries. */
  stickers?: string[];
  trashedAt: number | null;
  conflictOf: string | null;
}

export interface Collection {
  name: string;
  color: string;
  order: number;
}

export type VoiceChoice = 'transcribe' | 'record' | null;
export interface Settings {
  bestStreak: number;
  autoLockMinutes: number;
  voiceChoice: VoiceChoice;
  /** The backup reminder was dismissed. */
  backupAsked: boolean;
}
export const DEFAULT_SETTINGS: Settings = { bestStreak: 0, autoLockMinutes: 15, voiceChoice: null, backupAsked: false };

export function newEntry(date = isoDate(), collectionIds: string[] = []): Entry {
  const now = Date.now();
  return {
    heading: '',
    body: '',
    entryDate: date,
    entryTime: localTime(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    createdAt: now,
    modifiedAt: now,
    collectionIds,
    media: [],
    trashedAt: null,
    conflictOf: null,
  };
}

export const hasContent = (e: Entry) => !!(e.heading.trim() || e.body.trim() || e.media.length || e.stickers?.length);
/** Entries in Trash and unresolved conflict copies do not count anywhere. */
export const counts = (e: Entry) => !e.trashedAt && !e.conflictOf && hasContent(e);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Combines additions made on both sides and honours removals made on either. */
function mergeSet<T>(base: T[], mine: T[], theirs: T[], id: (t: T) => string, pick: (m: T, t: T, b?: T) => T): T[] {
  const inBase = new Map(base.map((x) => [id(x), x]));
  const inMine = new Map(mine.map((x) => [id(x), x]));
  const inTheirs = new Map(theirs.map((x) => [id(x), x]));
  const out: T[] = [];
  for (const [k, t] of inTheirs) {
    const m = inMine.get(k);
    if (m) out.push(pick(m, t, inBase.get(k)));
    else if (!inBase.has(k)) out.push(t);
  }
  for (const [k, m] of inMine) if (!inTheirs.has(k) && !inBase.has(k)) out.push(m);
  return out;
}

export interface MergeResult {
  merged: Entry;
  /** Set when both sides changed the body: our version, to be saved as a new entry. */
  copy: Entry | null;
}

/** Three-way merge. `base` is the last version both sides agreed on. */
export function mergeEntries(base: Entry | null, mine: Entry, theirs: Entry, id: string): MergeResult {
  const b = base ?? theirs;
  const mineLater = mine.modifiedAt > theirs.modifiedAt;
  const pick = <K extends keyof Entry>(k: K): Entry[K] => {
    if (same(mine[k], b[k])) return theirs[k];
    if (same(theirs[k], b[k])) return mine[k];
    return mineLater ? mine[k] : theirs[k];
  };
  const bodyClash = mine.body !== theirs.body && mine.body !== b.body && theirs.body !== b.body;
  const merged: Entry = {
    ...theirs,
    heading: pick('heading'),
    body: bodyClash ? theirs.body : pick('body'),
    entryDate: pick('entryDate'),
    entryTime: pick('entryTime'),
    trashedAt: pick('trashedAt'),
    conflictOf: pick('conflictOf'),
    modifiedAt: Math.max(mine.modifiedAt, theirs.modifiedAt),
    collectionIds: mergeSet(b.collectionIds, mine.collectionIds, theirs.collectionIds, (x) => x, (m) => m),
    stickers: mergeSet(b.stickers ?? [], mine.stickers ?? [], theirs.stickers ?? [], (x) => x, (m) => m),
    media: mergeSet(
      b.media,
      mine.media,
      theirs.media,
      (m) => m.mediaId,
      (m, t, was) => (same(m, was) ? t : same(t, was) ? m : mineLater ? m : t),
    ),
  };
  // Never bin text that the other side was still writing.
  if (merged.trashedAt && (mine.trashedAt ? theirs.body !== b.body : mine.body !== b.body)) merged.trashedAt = null;
  return { merged, copy: bodyClash ? { ...mine, conflictOf: id, trashedAt: null } : null };
}

export function mergeSettings(mine: Settings, theirs: Settings): Settings {
  return { ...mine, bestStreak: Math.max(mine.bestStreak, theirs.bestStreak), backupAsked: mine.backupAsked || theirs.backupAsked };
}

export const newId = randomId;
