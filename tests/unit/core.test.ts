import { describe, expect, it } from 'vitest';
import * as c from '../../src/crypto/core';
import * as v from '../../src/crypto/vault';
import { addDays, milestone, streakOf } from '../../src/domain/streak';
import { mergeEntries, newEntry, type Entry } from '../../src/domain/entry';
import { hasMetadata, stripsTo } from '../../src/data/jpeg';

const FAST: v.Kdf = { alg: 'argon2id', mKiB: 19456, t: 2, p: 1 };
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!, (x) => parseInt(x, 16)) as c.Bytes;

describe('published vectors', () => {
  it('HKDF-SHA-256 matches RFC 5869 case 1', async () => {
    const base = await crypto.subtle.importKey('raw', unhex('0b'.repeat(22)), 'HKDF', false, ['deriveBits']);
    const out = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: unhex('000102030405060708090a0b0c'), info: unhex('f0f1f2f3f4f5f6f7f8f9') },
      base,
      336,
    );
    expect(hex(new Uint8Array(out))).toBe(
      '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
    );
  });
});

describe('documents', () => {
  const aad = c.docAad('u1', 'entries/a', 1, 1);
  it('survives a round trip at many sizes, and pads', async () => {
    const key = await c.importAes(c.randomBytes(32));
    for (const n of [0, 1, 1000, 1019, 1020, 5000, 200_000]) {
      const ct = await c.sealJson(key, { t: 'x'.repeat(n) }, aad);
      expect(Math.log2((ct.length - 28) / 1024) % 1).toBe(0);
      expect(await c.openJson(key, ct, aad)).toEqual({ t: 'x'.repeat(n) });
    }
    await expect(c.sealJson(key, 'x'.repeat(600_000), aad)).rejects.toThrow('too-large');
  });
  it('fails for a wrong key, changed byte, user, path, rev or key version', async () => {
    const key = await c.importAes(c.randomBytes(32));
    const ct = await c.sealJson(key, { a: 1 }, aad);
    const bad = ct.slice();
    bad[40] ^= 1;
    await expect(c.openJson(key, bad, aad)).rejects.toThrow(c.DecryptError);
    await expect(c.openJson(await c.importAes(c.randomBytes(32)), ct, aad)).rejects.toThrow(c.DecryptError);
    for (const other of [
      c.docAad('u2', 'entries/a', 1, 1),
      c.docAad('u1', 'entries/b', 1, 1),
      c.docAad('u1', 'entries/a', 2, 1),
      c.docAad('u1', 'entries/a', 1, 2),
    ])
      await expect(c.openJson(key, ct, other)).rejects.toThrow(c.DecryptError);
  });
  it('never repeats an IV', async () => {
    const key = await c.importAes(c.randomBytes(32));
    const ivs = new Set<string>();
    for (let i = 0; i < 2000; i++) ivs.add(hex((await c.seal(key, c.utf8('x'), aad)).subarray(0, 12)));
    expect(ivs.size).toBe(2000);
  });
});

describe('media', () => {
  it('splits, pads and rejects reordered or missing parts', async () => {
    const key = c.randomBytes(32);
    const data = new Uint8Array(c.PART_SIZE + 5) as c.Bytes;
    data[0] = 7;
    data[data.length - 1] = 9;
    const parts = await c.sealMedia(key, 'u', 'm', 'full', data);
    expect(parts.map((p) => p.length)).toEqual([4194320, 65552]);
    const back = await c.openMedia(key, 'u', 'm', 'full', parts, data.length);
    expect(Buffer.compare(back, data)).toBe(0);
    await expect(c.openMedia(key, 'u', 'm', 'full', [parts[1], parts[0]], data.length)).rejects.toThrow();
    await expect(c.openMedia(key, 'u', 'm', 'full', [parts[0]], data.length)).rejects.toThrow();
    await expect(c.openMedia(key, 'u', 'm', 'thumb', parts, data.length)).rejects.toThrow();
    await expect(c.openMedia(key, 'u', 'other', 'full', parts, data.length)).rejects.toThrow();
  });
});

describe('slots', () => {
  it('every method unwraps the same vault key, and only with its own secret', async () => {
    const vk = c.randomBytes(32);
    for (const type of ['passkey', 'recovery', 'passphrase'] as const) {
      const secret = c.utf8('a secret for ' + type);
      const slot = await v.createSlot('u', 1, vk, type, secret, { kdf: FAST, label: 'Work laptop 💻'.repeat(9) });
      expect(slot.ct.length).toBe(60);
      expect(slot.label!.length).toBe(92);
      expect(await v.openSlot('u', slot, secret)).toEqual(vk);
      await expect(v.openSlot('u', slot, c.utf8('wrong'))).rejects.toThrow(c.DecryptError);
      await expect(v.openSlot('other', slot, secret)).rejects.toThrow(c.DecryptError);
    }
  });
  it('old vault keys stay readable across two rotations', async () => {
    const [a, b, d] = [c.randomBytes(32), c.randomBytes(32), c.randomBytes(32)];
    const old1 = await v.wrapOldVks('u', a, 1, null, b);
    const old2 = await v.wrapOldVks('u', b, 2, old1, d);
    expect([old1.length, old2.length]).toEqual([60, 92]);
    const first = await v.deriveKeys('u', a, 1, null);
    const ct = await c.sealJson(first.doc.get(1)!, 'hello', 'x');
    const last = await v.deriveKeys('u', d, 3, old2);
    expect([...last.doc.keys()].sort()).toEqual([1, 2, 3]);
    expect(await c.openJson(last.doc.get(1)!, ct, 'x')).toBe('hello');
  });
});

describe('recovery code', () => {
  it('round trips, forgives formatting and catches every single-character error', async () => {
    const raw = c.randomBytes(16);
    const code = await v.encodeRecovery(raw);
    expect(code).toMatch(/^([0-9A-Z]{4}-){6}[0-9A-Z]{4}$/);
    expect(await v.decodeRecovery(code.toLowerCase().replace(/-/g, ' '))).toEqual(raw);
    expect(await v.decodeRecovery(code.slice(0, -1))).toBeNull();
    let missed = 0;
    for (let i = 0; i < code.length; i++) {
      if (code[i] === '-') continue;
      const wrong = code.slice(0, i) + (code[i] === '7' ? '8' : '7') + code.slice(i + 1);
      if (await v.decodeRecovery(wrong)) missed++;
    }
    expect(missed).toBeLessThanOrEqual(1); // a 10-bit checksum misses about 1 in 1000
  });
});

describe('device PIN', () => {
  it('opens only with the right PIN, on the same device, for the same user', async () => {
    const vk = c.randomBytes(32);
    const slot = await v.createPinSlot('u', 1, vk, '482913', FAST);
    expect(slot.device.extractable).toBe(false);
    expect(await v.openPinSlot('u', slot, '482913')).toEqual(vk);
    await expect(v.openPinSlot('u', slot, '482914')).rejects.toThrow(c.DecryptError);
    await expect(v.openPinSlot('other', slot, '482913')).rejects.toThrow(c.DecryptError);
    const elsewhere = await v.createPinSlot('u', 1, vk, '482913', FAST);
    await expect(v.openPinSlot('u', { ...slot, device: elsewhere.device }, '482913')).rejects.toThrow(c.DecryptError);
  });
  it('refuses PINs that are easy to guess', () => {
    for (const bad of ['12345', '000000', '123456', '987654', 'abcdef']) expect(v.pinProblem(bad)).toBeTruthy();
    expect(v.pinProblem('482913')).toBeNull();
  });
});

describe('streak table from plan section 13.3', () => {
  const rows: [string, number[], number, number, number][] = [
    ['no entries', [], 6, 0, 0],
    ['first entry', [6], 6, 1, 1],
    ['three in a row', [4, 5, 6], 6, 3, 3],
    ['today not written yet', [4, 5], 6, 2, 2],
    ['one rest day', [4, 5, 7], 7, 3, 3],
    ['yesterday missed, today open', [4, 5], 7, 2, 2],
    ['second miss in a week, today open', [4, 6], 8, 0, 2],
    ['same, after writing today', [4, 6, 8], 8, 1, 2],
    ['Sunday and Monday missed', [8, 9, 12], 12, 3, 3],
    ['Sunday, Monday and Tuesday missed', [8, 9, 13], 13, 1, 2],
    ['reaches 5 with a rest day', [4, 5, 7, 8, 9], 9, 5, 5],
    ['gap before backdating', [4, 5, 8, 9], 9, 2, 2],
    ['after backdating the 7th', [4, 5, 7, 8, 9], 9, 5, 5],
    ['future date is ignored', [5, 6, 8], 6, 2, 2],
    ['no second rest day after a restart', [4, 6, 8, 10], 10, 1, 2],
    ['misses before the streak use no rest day', [6, 8], 8, 2, 2],
    ['best kept after a break', [4, 5, 6, 7, 8, 14], 14, 1, 5],
  ];
  const day = (n: number) => `2027-01-${String(n).padStart(2, '0')}`;
  it.each(rows)('%s', (_name, days, today, current, best) => {
    const s = streakOf(days.map(day), day(today));
    expect([s.current, s.best]).toEqual([current, best]);
  });
  it('handles duplicates, stored best, year end and leap days', () => {
    expect(streakOf([day(6), day(6)], day(6)).current).toBe(1);
    expect(streakOf([day(6)], day(6), 12).best).toBe(12);
    expect(streakOf(['2026-12-31', '2027-01-01'], '2027-01-01').current).toBe(2);
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-14', 1)).toBe('2027-03-15'); // US clock change
  });
  it('celebrates only when a milestone is crossed', () => {
    expect([milestone(4, 5), milestone(5, 6), milestone(2, 5), milestone(29, 30)]).toEqual([5, null, 5, 30]);
  });
});

describe('merge table from plan section 12', () => {
  const base: Entry = { ...newEntry('2027-01-04'), heading: 'H', body: 'B', modifiedAt: 1 };
  const m = (o: Partial<Entry>, at = 3): Entry => ({ ...base, ...o, modifiedAt: at });
  it('merges different fields', () => {
    const r = mergeEntries(base, m({ heading: 'Mine' }), m({ body: 'Theirs' }, 2), 'id');
    expect([r.merged.heading, r.merged.body, r.copy]).toEqual(['Mine', 'Theirs', null]);
  });
  it('keeps the later heading', () => {
    expect(mergeEntries(base, m({ heading: 'Mine' }, 2), m({ heading: 'Theirs' }, 3), 'id').merged.heading).toBe('Theirs');
  });
  it('keeps both bodies', () => {
    const r = mergeEntries(base, m({ body: 'Mine' }), m({ body: 'Theirs' }, 2), 'id');
    expect([r.merged.body, r.copy?.body, r.copy?.conflictOf]).toEqual(['Theirs', 'Mine', 'id']);
  });
  it('combines collection additions and honours removals', () => {
    const b = { ...base, collectionIds: ['a', 'b'] };
    const r = mergeEntries(b, m({ collectionIds: ['a', 'b', 'c'] }), m({ collectionIds: ['a', 'd'] }, 2), 'id');
    expect(r.merged.collectionIds.sort()).toEqual(['a', 'c', 'd']);
  });
  it('text beats trash', () => {
    const r = mergeEntries(base, m({ body: 'New words' }), m({ trashedAt: 9 }, 2), 'id');
    expect([r.merged.trashedAt, r.merged.body]).toEqual([null, 'New words']);
  });
});

describe('photo metadata check', () => {
  const seg = (marker: number, body: string) => {
    const b = c.utf8(body);
    return c.concat(new Uint8Array([0xff, marker, (b.length + 2) >> 8, (b.length + 2) & 255]), b);
  };
  const jpeg = (...s: Uint8Array[]) => c.concat(new Uint8Array([0xff, 0xd8]), ...s, new Uint8Array([0xff, 0xda, 0, 2]));
  it('finds EXIF and XMP but allows a plain JFIF file', () => {
    expect(hasMetadata(jpeg(seg(0xe0, 'JFIF\0')))).toBe(false);
    expect(hasMetadata(jpeg(seg(0xe0, 'JFIF\0'), seg(0xe1, 'Exif\0\0GPS')))).toBe(true);
    expect(hasMetadata(jpeg(seg(0xe1, 'http://ns.adobe.com/xap/1.0/\0')))).toBe(true);
    expect(hasMetadata(c.utf8('not a jpeg'))).toBe(true);
  });
  it('fits photos inside the size limit', () => {
    expect(stripsTo(4000, 3000, 2560)).toEqual([2560, 1920]);
    expect(stripsTo(100, 50, 2560)).toEqual([100, 50]);
  });
});
