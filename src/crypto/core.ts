/**
 * Encryption primitives and the stored-data format (plan sections 4.1, 7 and 10.2).
 *
 * Every stored ciphertext is: 12-byte random IV + AES-256-GCM ciphertext + 16-byte tag.
 * Media parts are the exception. They use a fixed nonce and store no IV.
 */
export type Bytes = Uint8Array<ArrayBuffer>;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const utf8 = (s: string): Bytes => encoder.encode(s) as Bytes;
export const fromUtf8 = (b: Bytes): string => decoder.decode(b);

export function randomBytes(n: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function toB64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) {
    s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64(s: string): Bytes {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** 128 random bits as 22 URL-safe characters. Used for document and media ids. */
export const randomId = (): string => toB64(randomBytes(16));

/** Thrown when data cannot be decrypted. Deliberately carries no detail. */
export class DecryptError extends Error {
  constructor() {
    super('decrypt-failed');
  }
}

/* ---------- keys ---------- */

export async function hkdf(ikm: Bytes, salt: Bytes, info: string): Promise<Bytes> {
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(info) }, base, 256),
  );
}

/** Derives a non-extractable AES key. */
export async function deriveKey(ikm: Bytes, salt: Bytes, info: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: utf8(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export const importAes = (raw: Bytes): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

/* ---------- AES-GCM ---------- */

export async function seal(key: CryptoKey, plain: Bytes, aad: string): Promise<Bytes> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(aad) }, key, plain);
  return concat(iv, new Uint8Array(ct));
}

export async function open(key: CryptoKey, ct: Bytes, aad: string): Promise<Bytes> {
  if (ct.length < 28) throw new DecryptError();
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: ct.slice(0, 12), additionalData: utf8(aad) },
        key,
        ct.slice(12),
      ),
    );
  } catch {
    throw new DecryptError();
  }
}

/* ---------- padding ---------- */

export const MAX_PADDED = 512 * 1024;

export class TooLargeError extends Error {
  constructor() {
    super('too-large');
  }
}

/** Pads to 1, 2, 4 ... KiB so the stored size only hints at the length. */
export function pad(data: Bytes, max = MAX_PADDED): Bytes {
  let size = 1024;
  while (size < data.length + 4) size *= 2;
  if (size > max) throw new TooLargeError();
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(data, 4);
  return out;
}

export function unpad(padded: Bytes): Bytes {
  const n = new DataView(padded.buffer, padded.byteOffset).getUint32(0);
  if (n > padded.length - 4) throw new DecryptError();
  return padded.slice(4, 4 + n);
}

/* ---------- documents ---------- */

export const docAad = (uid: string, path: string, rev: number, kv: number) =>
  `journal/v1/doc|${uid}|${path}|${rev}|${kv}`;

export async function sealJson(key: CryptoKey, value: unknown, aad: string, max?: number): Promise<Bytes> {
  return seal(key, pad(utf8(JSON.stringify(value)), max), aad);
}

export async function openJson<T>(key: CryptoKey, ct: Bytes, aad: string): Promise<T> {
  return JSON.parse(fromUtf8(unpad(await open(key, ct, aad)))) as T;
}

/* ---------- media ---------- */

export type Variant = 'full' | 'thumb';
export const PART_SIZE = 4 * 1024 * 1024;
const PAD_BLOCK = 64 * 1024;

export const partName = (variant: Variant, part: number) => `${variant}-${part}`;
export const partCount = (byteLength: number) => Math.max(1, Math.ceil(byteLength / PART_SIZE));

function mediaNonce(variant: Variant, part: number): Bytes {
  const iv = new Uint8Array(12);
  iv[0] = variant === 'full' ? 0 : 1;
  new DataView(iv.buffer).setUint32(8, part);
  return iv;
}

const mediaAad = (uid: string, mediaId: string, variant: Variant, part: number, count: number) =>
  `journal/v1/media|${uid}|${mediaId}|${variant}|${part}|${count}`;

/**
 * Encrypts one variant of a file. Call this once per key and variant: the nonce
 * is fixed, so retries must resend the returned ciphertext, never encrypt again.
 */
export async function sealMedia(
  rawKey: Bytes,
  uid: string,
  mediaId: string,
  variant: Variant,
  data: Bytes,
): Promise<Bytes[]> {
  const key = await importAes(rawKey);
  const count = partCount(data.length);
  const out: Bytes[] = [];
  for (let i = 0; i < count; i++) {
    const slice = data.subarray(i * PART_SIZE, (i + 1) * PART_SIZE);
    const padded = new Uint8Array(Math.max(1, Math.ceil(slice.length / PAD_BLOCK)) * PAD_BLOCK);
    padded.set(slice);
    const ct = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: mediaNonce(variant, i),
        additionalData: utf8(mediaAad(uid, mediaId, variant, i, count)),
      },
      key,
      padded,
    );
    out.push(new Uint8Array(ct));
  }
  return out;
}

export async function openMedia(
  rawKey: Bytes,
  uid: string,
  mediaId: string,
  variant: Variant,
  parts: Bytes[],
  byteLength: number,
): Promise<Bytes> {
  if (parts.length !== partCount(byteLength)) throw new DecryptError();
  const key = await importAes(rawKey);
  const plain: Uint8Array[] = [];
  for (let i = 0; i < parts.length; i++) {
    try {
      plain.push(
        new Uint8Array(
          await crypto.subtle.decrypt(
            {
              name: 'AES-GCM',
              iv: mediaNonce(variant, i),
              additionalData: utf8(mediaAad(uid, mediaId, variant, i, parts.length)),
            },
            key,
            parts[i],
          ),
        ),
      );
    } catch {
      throw new DecryptError();
    }
  }
  return concat(...plain).slice(0, byteLength);
}
