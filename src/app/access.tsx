/** Setup, unlock and recovery screens (plan section 4.3). */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { DecryptError, type Bytes } from '../crypto/core';
import { passphraseProblem, suggestPassphrase, type Slot } from '../crypto/vault';
import { errorCode } from '../data/cloud';
import { download } from '../data/export';
import { PasskeyError, passkeyOptions } from '../data/passkey';
import {
  passkeyMethod,
  passphraseMethod,
  recoveryMethod,
  unlockWithPasskey,
  unlockWithPassphrase,
  unlockWithRecovery,
  type Method,
} from '../data/vaultOps';
import { Gate } from '../shared/gate';

/** A readable default name for a new passkey. */
export const deviceName = () => {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.exec(ua)?.[0] ?? (/Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Linux');
  return `${os} passkey`;
};

export const problem = (e: unknown): string => {
  if (e instanceof PasskeyError)
    return e.reason === 'cancelled'
      ? `The passkey prompt was closed, blocked or timed out. Nothing changed. (${e.detail})`
      : `This passkey can’t protect your journal here. Use a passphrase instead. (${e.detail})`;
  if (e instanceof DecryptError) return 'This can’t unlock from here. Your entries haven’t changed. Try another way.';
  return `Something went wrong (${errorCode(e)}). Please try again.`;
};

/** Runs an action with busy and error state. */
export function useTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

const Err = ({ children }: { children: ReactNode }) => (
  <p className="err" role="alert">
    {children}
  </p>
);

export function PassphraseForm(p: { onDone: (m: Method) => void; onBack: () => void; busy?: boolean; error?: string }) {
  const [text, setText] = useState(suggestPassphrase);
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad = passphraseProblem(text);
    if (bad) setError(bad);
    else p.onDone(passphraseMethod(text));
  };
  return (
    <form onSubmit={submit} className="col">
      <label className="lab" htmlFor="newphrase">
        Your passphrase
      </label>
      <div className="field">
        <input id="newphrase" type="text" autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <p className="fine">Write it down before you continue. Someone with a copy of your stored data could try to guess it, so a passkey is safer.</p>
      <Err>{error || p.error}</Err>
      <button className="btn pri" disabled={p.busy}>
        {p.busy ? 'Setting up…' : 'Use this passphrase'}
      </button>
      <button type="button" className="btn ghost" onClick={() => setText(suggestPassphrase())}>
        Suggest another
      </button>
      <button type="button" className="btn ghost" onClick={p.onBack}>
        Back
      </button>
    </form>
  );
}

/** Two typed groups prove the code was really saved. */
export function SaveCode(p: { onDone: (m: Method) => void; busy?: boolean; error?: string }) {
  const [made, setMade] = useState<{ method: Method; code: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => void recoveryMethod().then(setMade), []);
  if (!made) return null;
  const groups = made.code.split('-');
  const check = (e: FormEvent) => {
    e.preventDefault();
    const ok = a.trim().toUpperCase() === groups[1] && b.trim().toUpperCase() === groups[4];
    if (ok) p.onDone(made.method);
    else setError('That doesn’t match. Check your saved copy.');
  };
  if (!checking)
    return (
      <div className="col">
        <div className="codebox" id="code" aria-label={`Recovery code: ${groups.map((g) => [...g].join(' ')).join(', ')}`}>
          {made.code}
        </div>
        <div className="pair">
          <button className="btn" onClick={() => void navigator.clipboard.writeText(made.code).then(() => setCopied(true))}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            className="btn"
            onClick={() => download('haven-recovery-code.txt', new Blob([`Haven recovery code\n${made.code}\n`], { type: 'text/plain' }))}
          >
            Download
          </button>
        </div>
        <button className="btn pri" onClick={() => setChecking(true)}>
          I saved the code
        </button>
      </div>
    );
  return (
    <form onSubmit={check} className="col">
      <div className="pair">
        <label className="lab">
          Group 2
          <span className="field">
            <input type="text" aria-label="Group 2" autoFocus autoComplete="off" maxLength={4} value={a} onChange={(e) => setA(e.target.value)} />
          </span>
        </label>
        <label className="lab">
          Group 5
          <span className="field">
            <input type="text" aria-label="Group 5" autoComplete="off" maxLength={4} value={b} onChange={(e) => setB(e.target.value)} />
          </span>
        </label>
      </div>
      <Err>{error || p.error}</Err>
      <button className="btn pri" disabled={p.busy}>
        Finish
      </button>
      <button type="button" className="btn ghost" onClick={() => setChecking(false)}>
        Show the code again
      </button>
    </form>
  );
}

/** Creates a new way in. Setup stops there. Recovery and rotation also replace the recovery code. */
export function NewWayIn(p: { email: string; kicker: string; title: string; onDone: (m: Method[]) => Promise<void>; onCancel?: () => void; cancel?: string; withCode?: boolean }) {
  const [step, setStep] = useState<'choose' | 'phrase' | 'code'>('choose');
  const [method, setMethod] = useState<Method | null>(null);
  const t = useTask();
  const accept = async (m: Method) => {
    if (!p.withCode) return p.onDone([m]);
    setMethod(m);
    setStep('code');
  };
  const step1 = p.withCode ? `${p.kicker} · 1 of 2` : p.kicker;
  if (step === 'phrase')
    return (
      <Gate kicker={step1} title="Use a passphrase." text="You’ll type this to open your journal. If you lose it, nobody can open your journal, including us.">
        <PassphraseForm busy={t.busy} error={t.error} onDone={(m) => void t.run(() => accept(m))} onBack={() => setStep('choose')} />
      </Gate>
    );
  if (step === 'code')
    return (
      <Gate
        kicker={`${p.kicker} · 2 of 2`}
        title="Save your recovery code."
        text="If you lose your passkey, passphrase and recovery code, nobody can open your journal, including us."
      >
        <SaveCode busy={t.busy} error={t.error} onDone={(code) => void t.run(() => p.onDone([method!, code]))} />
      </Gate>
    );
  return (
    <Gate
      kicker={step1}
      title={p.title}
      text="Use your fingerprint, face or screen lock to open your journal. You’ll be asked twice this first time: once to create the passkey and once to check it works."
    >
      <button className="btn pri" disabled={t.busy} onClick={() => void t.run(async () => accept(await passkeyMethod(p.email, deviceName())))}>
        {t.busy ? 'Setting up…' : 'Create a passkey'}
      </button>
      <button className="btn ghost" disabled={t.busy} onClick={() => setStep('phrase')}>
        Passkey not working? Use a passphrase
      </button>
      {p.onCancel && (
        <button className="btn ghost" onClick={p.onCancel}>
          {p.cancel ?? 'Cancel'}
        </button>
      )}
      <Err>{t.error}</Err>
    </Gate>
  );
}

/** Proves the user can unlock, and hands back the raw vault key. */
export function UnlockForm(p: {
  uid: string;
  slots: Slot[];
  offline?: boolean;
  onVk: (vk: Bytes, how: 'passkey' | 'passphrase' | 'recovery') => Promise<void> | void;
  extra?: ReactNode;
}) {
  const hasPasskey = passkeyOptions(p.slots).length > 0;
  const hasPhrase = p.slots.some((s) => s.type === 'passphrase');
  const hasCode = p.slots.some((s) => s.type === 'recovery');
  const first = hasPasskey ? 'passkey' : hasPhrase ? 'phrase' : 'code';
  const [way, setWay] = useState<'passkey' | 'phrase' | 'code'>(first);
  const [text, setText] = useState('');
  const t = useTask();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void t.run(async () => {
      if (way === 'phrase') return p.onVk(await unlockWithPassphrase(p.uid, p.slots, text), 'passphrase');
      const vk = await unlockWithRecovery(p.uid, p.slots, text);
      if (!vk) return t.setError('That code has a typing mistake. Check each group.');
      await p.onVk(vk, 'recovery');
    });
  };
  const other = (to: typeof way, label: string) =>
    way !== to && (
      <button
        type="button"
        className="btn ghost"
        onClick={() => {
          setWay(to);
          setText('');
          t.setError('');
        }}
      >
        {label}
      </button>
    );
  return (
    <form onSubmit={submit} className="col">
      {way === 'passkey' ? (
        <button
          type="button"
          className="btn pri"
          disabled={t.busy}
          onClick={() => void t.run(async () => p.onVk(await unlockWithPasskey(p.uid, p.slots), 'passkey'))}
        >
          Unlock with passkey
        </button>
      ) : (
        <>
          <label className="lab" htmlFor="unlock">
            {way === 'phrase' ? 'Passphrase' : 'Recovery code'}
          </label>
          <div className="field">
            <input
              id="unlock"
              type={way === 'phrase' ? 'password' : 'text'}
              autoComplete="off"
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <button className="btn pri" disabled={t.busy || !text.trim()}>
            {t.busy ? 'Unlocking…' : 'Unlock'}
          </button>
        </>
      )}
      <Err>{t.error}</Err>
      {hasPasskey && other('passkey', 'Use a passkey')}
      {hasPhrase && other('phrase', 'Use a passphrase')}
      {hasCode && (p.offline ? <p className="fine">Reconnect to use a recovery code.</p> : other('code', 'Use a recovery code'))}
      {p.extra}
    </form>
  );
}
