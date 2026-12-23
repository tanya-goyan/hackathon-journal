/** Sign-in page. The only page allowed to load Google's scripts (plan section 3). */
import { browserPopupRedirectResolver, GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signInWithPopup } from 'firebase/auth';
import { StrictMode, useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '../app/app.css';
import { auth, LOCAL } from '../shared/firebase';
import { Gate, savedTheme } from '../shared/gate';

/** Set when the app needs a fresh sign-in before deleting the account. */
const deleting = new URLSearchParams(location.search).get('next') === 'delete';
const go = () => location.replace(deleting ? '/app#delete' : '/app');

function SignIn() {
  const [error, setError] = useState('');
  const [email, setEmail] = useState('ann');
  const [busy, setBusy] = useState(false);

  useEffect(() => onAuthStateChanged(auth, (u) => void (u && !deleting && go())), []);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      go();
    } catch {
      setError('Sign-in did not finish. Please try again.');
      setBusy(false);
    }
  }
  const google = () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    void run(() => signInWithPopup(auth, provider, browserPopupRedirectResolver));
  };
  // The Auth emulator accepts made-up Google accounts. This path is not in production builds.
  const test = (e: FormEvent) => {
    e.preventDefault();
    const name = email.trim().toLowerCase();
    const address = name.includes('@') ? name : `${name.replace(/\s+/g, '.')}@example.com`;
    const token = JSON.stringify({ sub: address, email: address, email_verified: true });
    void run(() => signInWithCredential(auth, GoogleAuthProvider.credential(token)));
  };

  return (
    <div className="app" data-skin="garden" data-theme={savedTheme()}>
      <main className="view">
        <Gate
          kicker="Haven"
          art="plant"
          title={deleting ? 'Confirm it’s you.' : 'A little space for yourself.'}
          text={
            deleting
              ? 'Sign in again to continue deleting your account.'
              : 'Write a few lines, add a photo or record a thought. Sign in to find your journal. Your unlock method opens it.'
          }
        >
          {LOCAL ? (
            <form onSubmit={test} className="col">
              <label className="lab" htmlFor="email">
                Test account: type any name (real Google sign-in comes later)
              </label>
              <div className="field">
                <input id="email" type="text" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <button className="btn pri" disabled={busy}>
                Continue with test account
              </button>
            </form>
          ) : (
            <button className="btn google" disabled={busy} onClick={google}>
              Continue with Google
            </button>
          )}
          {deleting && (
            <a className="btn ghost" href="/app">
              Cancel
            </a>
          )}
          <p className="err" role="alert">
            {error}
          </p>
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
