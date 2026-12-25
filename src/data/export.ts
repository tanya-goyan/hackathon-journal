/** Export, built entirely on this device (plan section 14). */
import { zipSync, type Zippable } from 'fflate';
import { utf8 } from '../crypto/core';
import { stickerNames } from '../app/stickers';
import type { Entry } from '../domain/entry';
import type { Journal } from './journal';

const SPLIT_ABOVE = 200 * 1024 * 1024;
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'audio/webm': 'webm',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/ogg': 'ogv',
};

const safe = (s: string) => s.replace(/[^\p{L}\p{N} -]/gu, '').trim().slice(0, 60) || 'entry';

function markdown(e: Entry, names: string[], files: string[]): string {
  const lines = [`# ${e.heading || 'Untitled'}`, '', `${e.entryDate} ${e.entryTime} (${e.timeZone})`];
  if (names.length) lines.push(`Collections: ${names.join(', ')}`);
  if (e.stickers?.length) lines.push(`Stickers: ${stickerNames(e.stickers).join(', ')}`);
  lines.push('', e.body, '');
  e.media.forEach((m, i) => {
    if (!files[i]) lines.push(`_Missing ${m.kind}_`);
    else lines.push(m.kind === 'photo' ? `![${m.caption}](../${files[i]})` : `[${m.kind === 'video' ? 'Video' : 'Recording'}](../${files[i]})${m.caption && ` ${m.caption}`}`);
    if (m.transcript?.text) lines.push('', `> ${m.transcript.text.replace(/\n/g, '\n> ')}`);
    lines.push('');
  });
  return lines.join('\n');
}

/** Returns one ZIP, or one per year for large journals. Missing items are listed, never skipped silently. */
export async function buildExport(j: Journal, progress: (done: number, total: number) => void) {
  const all = [...j.entries].filter(([, e]) => !e.trashedAt).sort((a, b) => a[1].entryDate.localeCompare(b[1].entryDate));
  const size = all.reduce((n, [, e]) => n + e.media.reduce((k, m) => k + m.byteLength, 0), 0);
  const groups = new Map<string, typeof all>();
  for (const x of all) {
    const k = size > SPLIT_ABOVE ? x[1].entryDate.slice(0, 4) : 'all';
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  if (!groups.size) groups.set('all', []);

  const zips: { name: string; blob: Blob }[] = [];
  let missing = 0;
  let done = 0;
  for (const [group, list] of groups) {
    const files: Zippable = {};
    const problems: string[] = [];
    const json = [];
    for (const [id, e] of list) {
      const media: string[] = [];
      for (const m of e.media) {
        const name = `media/${m.mediaId}.${EXT[m.mime.split(';')[0]] ?? 'bin'}`;
        try {
          files[name] = [await j.readMedia(m), { level: 0 }];
          media.push(name);
        } catch {
          media.push('');
          problems.push(`${m.kind} ${m.mediaId} in entry ${id}`);
        }
      }
      const names = e.collectionIds.flatMap((c) => j.collections.get(c)?.name ?? []);
      files[`entries/${e.entryDate} ${safe(e.heading)} ${id.slice(0, 6)}.md`] = utf8(markdown(e, names, media));
      json.push({
        id,
        heading: e.heading,
        body: e.body,
        date: e.entryDate,
        time: e.entryTime,
        timeZone: e.timeZone,
        createdAt: new Date(e.createdAt).toISOString(),
        modifiedAt: new Date(e.modifiedAt).toISOString(),
        collections: names,
        stickers: stickerNames(e.stickers),
        unresolvedCopyOf: e.conflictOf,
        media: e.media.map((m, i) => ({
          file: media[i] || null, kind: m.kind, caption: m.caption, duration: m.duration, transcript: m.transcript?.text,
        })),
      });
      progress(++done, all.length);
    }
    if (j.status.unreadable) problems.push(`${j.status.unreadable} stored item(s) could not be decrypted`);
    missing += problems.length;
    files['entries.json'] = utf8(JSON.stringify({ format: 'haven-export', version: 1, entries: json, problems }, null, 2));
    zips.push({
      name: group === 'all' ? 'haven-export.zip' : `haven-export-${group}.zip`,
      blob: new Blob([zipSync(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
    });
  }
  return { zips, missing };
}

export function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
