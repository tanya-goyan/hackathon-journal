/** Passkey calls (plan section 4.2). The PRF output is never sent, stored or logged. */
import { randomBytes, toB64, type Bytes } from '../crypto/core';
import type { Slot } from '../crypto/vault';

export class PasskeyError extends Error {
  constructor(readonly reason: 'unsupported' | 'cancelled') {
    super(reason);
  }
}

const PARAMS = [-7, -257].map((alg) => ({ type: 'public-key' as const, alg }));

async function call<T>(fn: () => Promise<T | null>): Promise<T> {
  if (!window.PublicKeyCredential) throw new PasskeyError('unsupported');
  try {
    const r = await fn();
    if (!r) throw new PasskeyError('cancelled');
    return r;
  } catch (e) {
    if (e instanceof PasskeyError) throw e;
    throw new PasskeyError((e as Error).name === 'NotAllowedError' ? 'cancelled' : 'unsupported');
  }
}

/** Asks for one of these passkeys. Returns its id and secret. */
export async function usePasskey(options: { id: Bytes; salt: Bytes }[]): Promise<{ id: Bytes; secret: Bytes }> {
  const cred = await call(
    () =>
      navigator.credentials.get({
        publicKey: {
          challenge: randomBytes(32),
          rpId: location.hostname,
          userVerification: 'required',
          allowCredentials: options.map((o) => ({ type: 'public-key', id: o.id })),
          extensions: { prf: { evalByCredential: Object.fromEntries(options.map((o) => [toB64(o.id), { first: o.salt }])) } },
        },
      }) as Promise<PublicKeyCredential | null>,
  );
  const out = cred.getClientExtensionResults().prf?.results?.first;
  if (!out) throw new PasskeyError('unsupported');
  const view = ArrayBuffer.isView(out) ? new Uint8Array(out.buffer, out.byteOffset, out.byteLength) : new Uint8Array(out);
  return { id: new Uint8Array(cred.rawId).slice(), secret: view.slice() as Bytes };
}

/**
 * Creates a passkey, then does a real unlock with it. create() may only claim
 * support, so the caller saves a slot only after this returns a secret.
 */
export async function createPasskey(email: string): Promise<{ id: Bytes; salt: Bytes; secret: Bytes }> {
  const cred = await call(
    () =>
      navigator.credentials.create({
        publicKey: {
          rp: { id: location.hostname, name: 'Haven' },
          // A fresh id each time. Reusing one would replace an earlier passkey on the same device.
          user: { id: randomBytes(16), name: email, displayName: email },
          challenge: randomBytes(32),
          pubKeyCredParams: PARAMS,
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
          extensions: { prf: {} },
        },
      }) as Promise<PublicKeyCredential | null>,
  );
  const id = new Uint8Array(cred.rawId).slice();
  const salt = randomBytes(32);
  const { secret } = await usePasskey([{ id, salt }]);
  return { id, salt, secret };
}

export const passkeyOptions = (slots: Slot[]) =>
  slots.filter((s) => s.type === 'passkey' && s.credentialId).map((s) => ({ id: s.credentialId!, salt: s.salt }));
