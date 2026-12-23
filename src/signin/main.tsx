/** Sign-in page. The only page allowed to load Google's scripts (plan section 3). */
import { browserPopupRedirectResolver, GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signInWithPopup } from 'firebase/auth';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../app/app.css';
import { auth, LOCAL } from '../shared/firebase';
import { Gate, GoogleLogo, savedTheme } from '../shared/gate';

/** Set when the app needs a fresh sign-in before deleting the account. */
const deleting = new URLSearchParams(location.search).get('next') === 'delete';
const go = () => location.replace(deleting ? '/app#delete' : '/app');

const MESSAGES: Record<string, string> = {
  'auth/popup-closed-by-user': 'The Google window was closed before sign-in finished.',
  'auth/cancelled-popup-request': 'The Google window was closed before sign-in finished.',
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this page, then try again.',
  'auth/unauthorized-domain': 'This address isn’t allowed yet. Add it in Firebase under Authentication, Settings, Authorized domains.',
  'auth/operation-not-allowed': 'Google sign-in isn’t turned on in Firebase yet.',
  'auth/network-request-failed': 'No connection. Check your internet and try again.',
};

async function signIn() {
  if (LOCAL) {
    // Automated tests only. Emulators can't show Google's real window, so this uses a made-up account.
    const email = localStorage.getItem('test-email') ?? 'you@example.com';
    return signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true })));
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider, browserPopupRedirectResolver);
}

function SignIn() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [returning, setReturning] = useState(false);

  useEffect(() => onAuthStateChanged(auth, (u) => void (u && !deleting && go())), []);

  const google = async () => {
    setBusy(true);
    setError('');
    try {
      await signIn();
      go();
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'unknown';
      setError(MESSAGES[code] ?? `Sign-in didn’t finish (${code}). Please try again.`);
      setBusy(false);
    }
  };

  const copy = deleting
    ? { kicker: 'Haven · Account', title: 'Confirm it’s you.', text: 'Sign in again to continue deleting your account.' }
    : returning
      ? {
          kicker: 'Haven · New device',
          title: 'Bring your journal with you.',
          text: 'Choose the Google account you used before. You’ll unlock your journal separately.',
        }
      : {
          kicker: 'Haven',
          title: 'A little space for yourself.',
          text: 'Write a few lines, take a photo or record a thought. Start by choosing your Google account.',
        };

  return (
    <div className="app" data-skin="garden" data-theme={savedTheme()}>
      <main className="view">
        <Gate {...copy} art={returning ? 'device' : 'plant'}>
          <button className="btn google" disabled={busy} onClick={() => void google()}>
            <GoogleLogo />
            Continue with Google
          </button>
          {deleting ? (
            <a className="btn ghost" href="/app">
              Cancel
            </a>
          ) : (
            <button className="btn ghost" onClick={() => setReturning(!returning)}>
              {returning ? 'Start a new journal' : 'I already have a journal'}
            </button>
          )}
          <p className="err" role="alert">
            {error}
          </p>
          {LOCAL && <p className="fine">Offline test build. It signs in a made-up account.</p>}
        </Gate>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SignIn />
  </StrictMode>,
);
