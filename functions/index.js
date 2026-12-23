/**
 * Account deletion (plan section 14). Uses only the caller's own uid, and every
 * step can be repeated safely. Logs a random request id, step and result only.
 */
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';

initializeApp();
const db = getFirestore();
const REGION = 'us-central1';
const RECENT_SECONDS = 5 * 60;
const DAY = 24 * 60 * 60 * 1000;

async function erase(uid, requestId) {
  const marker = db.doc(`deletions/${uid}`);
  const step = async (name, fn) => {
    await fn();
    logger.info('deletion', { requestId, step: name, result: 'ok' });
  };
  const user = db.doc(`users/${uid}`);
  // Removing the vault document first makes the rules refuse every later write.
  await step('vault', () => user.delete());
  await step('documents', () => db.recursiveDelete(user));
  await step('media', () => getStorage().bucket().deleteFiles({ prefix: `users/${uid}/`, force: true }));
  await step('allowlist', () => db.doc(`allowedUsers/${uid}`).delete());
  await step('login', () =>
    getAuth()
      .deleteUser(uid)
      .catch((e) => {
        if (e.code !== 'auth/user-not-found') throw e;
      }),
  );
  await marker.set({ doneAt: FieldValue.serverTimestamp() }, { merge: true });
}

export const deleteAccount = onCall({ region: REGION, timeoutSeconds: 540 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'sign-in-required');
  if (Date.now() / 1000 - request.auth.token.auth_time > RECENT_SECONDS) {
    throw new HttpsError('failed-precondition', 'recent-sign-in-required');
  }
  const requestId = randomUUID();
  await db.doc(`deletions/${uid}`).set({ startedAt: FieldValue.serverTimestamp(), doneAt: null });
  try {
    await erase(uid, requestId);
  } catch {
    logger.error('deletion', { requestId, step: 'any', result: 'will-retry' });
    throw new HttpsError('unavailable', 'will-retry');
  }
  return { ok: true };
});

/** Finishes interrupted deletions and removes markers a day after completion. */
export const retryDeletions = onSchedule({ region: REGION, schedule: 'every 60 minutes', timeoutSeconds: 540 }, async () => {
  const open = await db.collection('deletions').where('doneAt', '==', null).get();
  for (const d of open.docs) {
    const requestId = randomUUID();
    await erase(d.id, requestId).catch(() => logger.error('deletion', { requestId, step: 'any', result: 'will-retry' }));
  }
  const old = await db.collection('deletions').where('doneAt', '<', Timestamp.fromMillis(Date.now() - DAY)).get();
  for (const d of old.docs) await d.ref.delete();
});
