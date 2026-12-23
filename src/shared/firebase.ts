/** Firebase app and Auth only, so /signin loads nothing that can reach entries. */
import { initializeApp } from 'firebase/app';
import { browserLocalPersistence, connectAuthEmulator, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth';

const env = import.meta.env;
/** True only in the local build, which talks to emulators and never to a real project. */
export const LOCAL = env.VITE_USE_EMULATORS === '1';

export const app = initializeApp({
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  appId: env.VITE_FIREBASE_APP_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
});

// No popup resolver here. It would pull Google's sign-in scripts into /app.
export const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
if (LOCAL) connectAuthEmulator(auth, location.origin, { disableWarnings: true });

/** Passkeys belong to one host, so a vault may only be created there (plan section 4.4). */
export const RIGHT_HOST = location.hostname === env.VITE_APP_HOST;
