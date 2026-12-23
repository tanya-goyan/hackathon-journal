/** Photo resizing and the metadata check (plan section 10.1). */
import type { Bytes } from '../crypto/core';

/** Scales a size down to fit `max` on the long edge. Never scales up. */
export function stripsTo(w: number, h: number, max: number): [number, number] {
  const k = Math.min(1, max / Math.max(w, h));
  return [Math.round(w * k), Math.round(h * k)];
}

/**
 * True when a JPEG still carries EXIF, XMP, IPTC or a comment. Anything that does
 * not parse as a JPEG also counts, so a surprise can never slip through.
 */
export function hasMetadata(b: Bytes): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return true;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return true;
    const marker = b[i + 1];
    if (marker === 0xda) return false; // Image data starts. Metadata only comes before it.
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) return true;
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return true;
}

export class PhotoError extends Error {}

async function draw(src: ImageBitmap, max: number, quality: number) {
  const [width, height] = stripsTo(src.width, src.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff'; // JPEG has no transparency
  g.fillRect(0, 0, width, height);
  g.drawImage(src, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', quality));
  if (!blob) throw new PhotoError('unreadable');
  const data = new Uint8Array(await blob.arrayBuffer());
  if (hasMetadata(data)) throw new PhotoError('metadata');
  return { data, width, height };
}

export async function preparePhoto(file: Blob) {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new PhotoError('unreadable');
  }
  try {
    return { full: await draw(bitmap, 2560, 0.85), thumb: await draw(bitmap, 480, 0.8) };
  } finally {
    bitmap.close();
  }
}
