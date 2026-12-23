/** PIN, recovery code and passkey screens, following the mock's sign-in flows. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { DecryptError, type Bytes } from '../crypto/core';
import { pinProblem, type PinSlot, type Slot } from '../crypto/vault';
import { errorCode } from '../data/cloud';
import type { LocalStore } from '../data/local';
import { PasskeyError, passkeyOptions } from '../data/passkey';
import { PinError, recoveryMethod, unlockWithPasskey, unlockWithPin, unlockWithRecovery, type Method } from '../data/vaultOps';
import { Gate } from '../shared/gate';

/** A readable default name for a new passkey. */
export const deviceName = () => {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.exec(ua)?.[0] ?? (/Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Linux');
  return `${os} passkey`;
};

export const problem = (e: unknown): string => {
  if (e instanceof PinError)
    return e.left > 0
      ? `That PIN didn’t match. ${e.left} ${e.left === 1 ? 'try' : 'tries'} left.`
      : 'Too many wrong tries, so this device’s PIN was removed. Use a recovery option.';
  if (e instanceof PasskeyError)
    return e.reason === 'cancelled'
      ? `The passkey prompt was closed, blocked or timed out. Nothing changed. (${e.detail})`
      : `This passkey can’t open your journal here. Use your recovery code instead. (${e.detail})`;
  if (e instanceof DecryptError) return 'That didn’t open your journal. Your entries haven’t changed.';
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

/* ---------- PIN ---------- */

/** Six dots over one real input, so keyboards, paste and screen readers all work. */
function PinInput(p: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!p.disabled) ref.current?.focus();
  }, [p.disabled]);
  return (
    <label className="pinBox">
      <span className="vh">{p.label}</span>
      <input
        ref={ref}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        value={p.value}
        disabled={p.disabled}
        onChange={(e) => p.onChange(e.target.value.replace(/\D/g, ''))}
      />
      <span className="samplePin" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <i key={i} className={i < p.value.length ? 'on' : ''} />
        ))}
      </span>
    </label>
  );
}

/** Asks for this device's PIN and hands back the vault key. */
export function EnterPin(p: { uid: string; store: LocalStore; slot: PinSlot; label?: string; onVk: (vk: Bytes, pin: string) => Promise<void> | void; onLocked?: () => void }) {
  const [pin, setPin] = useState('');
  const t = useTask();
  const submit = (value: string) =>
    void t.run(async () => {
      try {
        const vk = await unlockWithPin(p.uid, p.store, p.slot, value);
        await p.onVk(vk, value);
      } catch (e) {
        setPin('');
        if (e instanceof PinError && e.left <= 0) p.onLocked?.();
        throw e;
      }
    });
  return (
    <form
      className="col"
      onSubmit={(e) => {
        e.preventDefault();
        if (pin.length === 6) submit(pin);
      }}
    >
      <PinInput
        label="6-digit PIN"
        value={pin}
        disabled={t.busy}
        onChange={(v) => {
          setPin(v);
          if (v.length === 6) submit(v);
        }}
      />
      <Err>{t.error}</Err>
      <button className="btn pri" disabled={t.busy || pin.length < 6}>
        {t.busy ? 'Unlocking…' : (p.label ?? 'Unlock')}
      </button>
    </form>
  );
}

/** Choose a PIN, then repeat it. `wrap` draws each step, as a full page or inside a dialog. */
export function ChoosePin(p: {
  wrap: (confirming: boolean, body: ReactNode) => ReactNode;
  onDone: (pin: string) => Promise<void> | void;
  cancel: string;
  onCancel: () => void;
}) {
  const [first, setFirst] = useState('');
  const [pin, setPin] = useState('');
  const t = useTask();
  const next = (value: string) => {
    if (!first) {
      const bad = pinProblem(value);
      setPin('');
      if (bad) return t.setError(bad);
      t.setError('');
      return setFirst(value);
    }
    if (value !== first) {
      setPin('');
      return t.setError('Those didn’t match. Try again.');
    }
    void t.run(async () => p.onDone(value));
  };
  return p.wrap(
    !!first,
    <form
      className="col"
      onSubmit={(e) => {
        e.preventDefault();
        if (pin.length === 6) next(pin);
      }}
    >
      <PinInput
        key={first ? 'again' : 'new'}
        label={first ? 'Repeat your PIN' : 'New 6-digit PIN'}
        value={pin}
        disabled={t.busy}
        onChange={(v) => {
          setPin(v);
          if (v.length === 6) next(v);
        }}
      />
      <Err>{t.error}</Err>
      <button className="btn pri" disabled={t.busy || pin.length < 6}>
        {first ? 'Confirm PIN' : 'Continue'}
      </button>
      <button
        type="button"
        className="btn ghost"
        onClick={() => {
          if (!first) return p.onCancel();
          setFirst('');
          setPin('');
          t.setError('');
        }}
      >
        {first ? 'Start again' : p.cancel}
      </button>
    </form>,
  );
}

/* ---------- recovery code ---------- */

/** Shows a new code, then checks two groups to prove a copy was saved. */
export function SaveCode(p: {
  wrap: (checking: boolean, group: 2 | 5, body: ReactNode) => ReactNode;
  onDone: (m: Method) => Promise<void> | void;
  back?: { label: string; run: () => void };
}) {
  const [made, setMade] = useState<{ method: Method; code: string; choices: string[] } | null>(null);
  const [checking, setChecking] = useState(false);
  const [found, setFound] = useState('');
  const [copied, setCopied] = useState('Or write down the groups in order.');
  const t = useTask();
  useEffect(
    () =>
      void recoveryMethod().then((m) => {
        const g = m.code.split('-');
        setMade({ ...m, choices: [g[3], g[1], g[5], g[4]] });
      }),
    [],
  );
  if (!made) return p.wrap(false, 2, null);
  const groups = made.code.split('-');
  const pick = (c: string) => {
    if (c !== (found ? groups[4] : groups[1])) {
      setFound('');
      return t.setError('That didn’t match. Try group 2 again.');
    }
    t.setError('');
    if (!found) return setFound(c);
    void t.run(async () => p.onDone(made.method));
  };
  if (!checking)
    return p.wrap(
      false,
      2,
      <div className="col">
        <ol className="groups" id="code" aria-label="Recovery code">
          {groups.map((g, i) => (
            <li key={i}>
              <small>{i + 1}</small>
              <b>{g}</b>
            </li>
          ))}
        </ol>
        <button
          className="btn"
          onClick={() =>
            void navigator.clipboard.writeText(made.code).then(
              () => setCopied('Copied. Paste it somewhere safe outside Haven.'),
              () => setCopied('Copying didn’t work here. Please write it down.'),
            )
          }
        >
          Copy code
        </button>
        <p className="fine" id="copyStatus" role="status">
          {copied}
        </p>
        <button className="btn pri" onClick={() => setChecking(true)}>
          I saved the code
        </button>
        {p.back && (
          <button className="btn ghost" onClick={p.back.run}>
            {p.back.label}
          </button>
        )}
      </div>,
    );
  return p.wrap(
    true,
    found ? 5 : 2,
    <div className="col">
      <div className="codeChoices">
        {made.choices.map((c) => (
          <button key={c} className="btn" aria-pressed={c === found} disabled={c === found || t.busy} onClick={() => pick(c)}>
            {c}
          </button>
        ))}
      </div>
      <p className="fine" role="status">
        {found ? '1 of 2 confirmed' : 'First of two checks'}
      </p>
      <Err>{t.error}</Err>
      <button
        className="btn ghost"
        onClick={() => {
          setChecking(false);
          setFound('');
          t.setError('');
        }}
      >
        Show the code again
      </button>
    </div>,
  );
}

export const codeCopy = (checking: boolean, group: 2 | 5, replacing: boolean) =>
  checking
    ? { title: 'Check your copy.', text: `Choose group ${group} from your saved code.` }
    : {
        title: replacing ? 'Save your new code.' : 'Save your recovery code.',
        text: `Keep a copy outside Haven. If you lose every unlock method and this code, nobody can recover your journal.${
          replacing ? ' Confirm this copy to replace the old code.' : ''
        }`,
      };

/* ---------- getting back in ---------- */

/** "Forgot your PIN?" and "Open your journal here." Hands back the vault key once access is proven. */
export function Recover(p: {
  uid: string;
  slots: Slot[];
  newDevice: boolean;
  offline: boolean;
  note?: string;
  onVk: (vk: Bytes, how: 'passkey' | 'recovery') => void;
  onBack: () => void;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const [step, setStep] = useState<'choose' | 'code' | 'stuck'>('choose');
  const [code, setCode] = useState('');
  const t = useTask();
  const kicker = p.newDevice ? 'Haven · New device' : 'Haven · Recovery';
  const back = (
    <button
      type="button"
      className="btn ghost"
      onClick={() => {
        setStep('choose');
        t.setError('');
      }}
    >
      Try another way
    </button>
  );

  if (step === 'code') {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      void t.run(async () => {
        const vk = await unlockWithRecovery(p.uid, p.slots, code);
        if (!vk) return t.setError('That code has a typing mistake. Check each group.');
        p.onVk(vk, 'recovery');
      });
    };
    return (
      <Gate kicker={kicker} title="Use your recovery code." text="After setting a PIN, you’ll save a replacement code. Your old code will stop working.">
        <form onSubmit={submit} className="col">
          <label className="lab" htmlFor="rcode">
            Recovery code
          </label>
          <div className="field">
            <input id="rcode" type="text" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <Err>{t.error}</Err>
          <button className="btn pri" disabled={t.busy || !code.trim()}>
            Verify code
          </button>
          {back}
        </form>
      </Gate>
    );
  }
  if (step === 'stuck')
    return (
      <Gate
        kicker="Haven · Recovery"
        title="Look for a saved copy."
        text="Check your passkey manager or your recovery code. Without one of these, Haven can’t recover your journal. Google sign-in alone isn’t enough."
      >
        <button className="btn pri" onClick={() => setStep('choose')}>
          Back to recovery
        </button>
        <button className="btn ghost danger" onClick={p.onDelete}>
          Delete this journal and start over
        </button>
      </Gate>
    );
  if (p.offline)
    return (
      <Gate kicker="Haven · Offline" title={p.newDevice ? 'You’re offline.' : 'Forgot your PIN?'} text="Your journal is safe. Reconnect to recover access.">
        <button className="btn pri" onClick={p.onRetry}>
          Try again
        </button>
        <button className="btn ghost" onClick={p.onBack}>
          Back
        </button>
      </Gate>
    );
  const hasPasskey = passkeyOptions(p.slots).length > 0;
  return (
    <Gate
      kicker={kicker}
      art={p.newDevice ? 'device' : 'lock'}
      title={p.newDevice ? 'Open your journal here.' : 'Forgot your PIN?'}
      text={
        p.note ??
        (p.newDevice
          ? 'Each device has its own PIN. Verify access before choosing one here.'
          : 'Choose a way to open your journal before setting a new PIN. Signing in alone can’t reset it.')
      }
    >
      {hasPasskey && (
        <button className="btn pri" disabled={t.busy} onClick={() => void t.run(async () => p.onVk(await unlockWithPasskey(p.uid, p.slots), 'passkey'))}>
          Use a passkey
        </button>
      )}
      <button className={`btn ${hasPasskey ? '' : 'pri'}`} onClick={() => setStep('code')}>
        Use a recovery code
      </button>
      <button className="btn ghost" onClick={() => setStep('stuck')}>
        I can’t use any of these
      </button>
      <button className="btn ghost" onClick={p.onBack}>
        {p.newDevice ? 'Back to sign-in' : 'Back to PIN'}
      </button>
      <Err>{t.error}</Err>
    </Gate>
  );
}
