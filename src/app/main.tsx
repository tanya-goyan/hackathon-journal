/** App shell: session, locking, navigation. This page loads no third-party scripts. */
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { Component, StrictMode, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Bytes } from '../crypto/core';
import { errorCode, functions } from '../data/cloud';
import { Journal } from '../data/journal';
import { LocalStore, type VaultRow } from '../data/local';
import type { PinSlot } from '../crypto/vault';
import { changeSlots, loadPin, loadVault, savePin, setUpVault, startRotation, type Method } from '../data/vaultOps';
import { auth, LOCAL, RIGHT_HOST } from '../shared/firebase';
import { GearIcon, Gate, savedTheme, type Theme } from '../shared/gate';
import { ChoosePin, codeCopy, EnterPin, Recover, SaveCode, useTask } from './access';
import './app.css';
import { Ic, Leaves, plural } from './art';
import { Editor } from './editor';
import { Calendar, CollectionPage, Home, NameCollection, Privacy, Search, StreakPage, Trash } from './screens';
import type { Kind } from './capture';
import { Security, Settings, Storage, syncText } from './settings';
import { listed, UiContext, useJournal, useUi, type Route, type Ui } from './ui';

type Vault = VaultRow & { offline: boolean };
type Phase =
  | { p: 'loading' }
  | { p: 'error'; code: string }
  /** Setup: choose a PIN, then save a recovery code. */
  | { p: 'setup'; pin?: string }
  | { p: 'waiting'; pin: string; code: Method }
  | { p: 'locked' }
  | { p: 'recover'; note?: string }
  /** Access proven another way: set this device's PIN, and replace the code if it was used. */
  | { p: 'newPin'; vk: Bytes; replaceCode: boolean; pin?: string }
  | { p: 'rotate'; vk?: Bytes; pin?: string }
  | { p: 'ready'; journal: Journal; how: 'first' | 'device' | 'pin' }
  | { p: 'open'; journal: Journal; write?: boolean }
  | { p: 'delete' };

/* ---------- account deletion ---------- */

function DeleteAccount({ uid, onCancel }: { uid: string; onCancel: () => void }) {
  const [word, setWord] = useState('');
  const t = useTask();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void t.run(async () => {
      try {
        await httpsCallable(functions, 'deleteAccount', { timeout: 540_000 })();
      } catch (err) {
        if (errorCode(err) === 'failed-precondition') return location.assign('/signin?next=delete');
        throw err;
      }
      await LocalStore.wipe(uid);
      await signOut(auth);
    });
  };
  return (
    <Gate
      kicker="Account"
      title="Delete everything?"
      text="This removes every entry, photo and recording, and your account. It can’t be undone, and your PIN isn’t needed."
    >
      <p className="fine">
        Hidden copies expire later: files after about 7 days, recent database versions after about an hour, and backups after their set period. Remove Haven’s passkeys from your own password manager.
      </p>
      <form onSubmit={submit} className="col">
        <label className="lab" htmlFor="word">
          Type DELETE to confirm
        </label>
        <div className="field">
          <input id="word" type="text" autoComplete="off" value={word} onChange={(e) => setWord(e.target.value)} />
        </div>
        <p className="err">{t.error}</p>
        <button className="btn danger" disabled={word !== 'DELETE' || t.busy}>
          {t.busy ? 'Deleting…' : 'Delete my account'}
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </form>
    </Gate>
  );
}

/** Shown when the owner has not added this account yet. */
function Waiting({ uid, retry }: { uid: string; retry: () => Promise<void> }) {
  const t = useTask();
  return (
    <Gate kicker="Private release" title="One more step." text="Haven is invite-only for now. Send this ID to the owner, then try again once they’ve added you." art="device">
      <div className="codebox">{uid}</div>
      <button className="btn pri" disabled={t.busy} onClick={() => void t.run(retry)}>
        Try again
      </button>
      <p className="err">{t.error}</p>
    </Gate>
  );
}

/* ---------- the open journal ---------- */

const ERRORS: Record<string, string> = {
  'storage-full': 'This device is out of space. Free some up so your writing can be saved.',
  'local-save-failed': 'Your last change could not be saved on this device.',
  'too-large': 'An entry is too long to back up. Split it into two.',
};

function Strip() {
  const j = useJournal();
  const s = j.status;
  if (s.error)
    return (
      <div className="connection" role="status">
        <span>{ERRORS[s.error] ?? `Couldn’t sync (${s.error}). Your changes are still here.`}</span>
        <button className="btn ghost" onClick={() => void j.retryNow()}>
          Retry
        </button>
      </div>
    );
  const parts = [
    !s.online && `${syncText(j)}${s.pending ? '' : ' · Keep writing'}`,
    s.rotating && 'Moving your journal to the new key…',
    s.unreadable && `${plural(s.unreadable, 'item')} could not be opened`,
  ].filter(Boolean);
  return parts.length ? (
    <div className="connection" role="status">
      <span>{parts.join(' · ')}</span>
    </div>
  ) : null;
}

function Menu({ open, route }: { open: boolean; route: Route }) {
  const j = useJournal();
  const ui = useUi();
  const rows = listed(j);
  const item = (v: 'home' | 'calendar' | 'streak' | 'search' | 'settings' | 'privacy', icon: string, label: string, n?: number) => (
    <button className={`mi ${route.v === v ? 'on' : ''}`} aria-current={route.v === v ? 'page' : undefined} onClick={() => ui.go({ v })}>
      {icon === 'gear' ? <GearIcon /> : <Ic n={icon} />}
      <span>{label}</span>
      {n !== undefined && <em>{n}</em>}
    </button>
  );
  return (
    <div className="side" data-closed={open ? undefined : ''}>
      <div className="scrim" onClick={ui.menu} />
      <nav className="menu" aria-label="Main menu" inert={!open} onKeyDown={(e) => e.key === 'Escape' && ui.menu()}>
        <div className="menu-h">
          <b>Haven</b>
          <span className="sp" />
          <button className="btn icon ghost" onClick={ui.menu} aria-label="Close menu">
            <Ic n="close" />
          </button>
        </div>
        <div className="menu-b">
          <div className="mg main">
            {item('home', 'home', 'Journals', rows.length)}
            {item('calendar', 'calendar_month', 'Calendar')}
            {item('streak', 'trending_up', 'Streak', j.streak().current)}
            {item('search', 'search', 'Search')}
            {item('settings', 'gear', 'Settings')}
            <button className="mi" onClick={ui.lock}>
              <Ic n="lock" />
              <span>Lock now</span>
            </button>
          </div>
          <div className="mg cols">
            <h2>Collections</h2>
            {[...j.collections]
              .sort((a, b) => a[1].order - b[1].order)
              .map(([id, c]) => {
                const n = rows.filter(([, e]) => e.collectionIds.includes(id)).length;
                return (
                  <button key={id} className={`mi ${route.v === 'collection' && route.id === id ? 'on' : ''}`} onClick={() => ui.go({ v: 'collection', id })}>
                    <span className="gl">
                      <Leaves n={Math.min(4, 1 + Math.floor(n / 3))} />
                    </span>
                    <span>{c.name}</span>
                    <em>{n}</em>
                  </button>
                );
              })}
            <button
              className="mi"
              onClick={() => {
                ui.menu();
                ui.dialog(<NameCollection onName={(n) => ui.go({ v: 'collection', id: j.addCollection(n) })} />);
              }}
            >
              <Ic n="add" />
              <span>New collection</span>
            </button>
          </div>
          <div className="mg foot">
            <button className="mi" onClick={() => ui.setTheme(ui.theme === 'light' ? 'dark' : 'light')}>
              <Ic n={ui.theme === 'light' ? 'dark_mode' : 'light_mode'} />
              <span>{ui.theme === 'light' ? 'Dark theme' : 'Light theme'}</span>
            </button>
            {item('privacy', 'lock', 'Privacy')}
          </div>
        </div>
      </nav>
    </div>
  );
}

function Shell(p: {
  user: User;
  journal: Journal;
  data: VaultRow;
  store: LocalStore;
  pin: PinSlot | null;
  startWriting?: boolean;
  theme: Theme;
  setTheme: (t: Theme) => void;
  lock: () => void;
  reload: () => Promise<void>;
  onRotate: () => void;
  onSignOut: () => void;
  onDelete: () => void;
}) {
  const { journal } = p;
  // Kept in memory and history state only, so URLs never say anything about entries.
  const [route, setRoute] = useState<Route & { add?: Kind }>({ v: 'home' });
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null);
  const depth = useRef(0);

  useEffect(() => {
    history.replaceState({ v: 'home', depth: 0 }, '');
    const pop = (e: PopStateEvent) => {
      depth.current = e.state?.depth ?? 0;
      setDialog(null);
      setMenu(false);
      setRoute(e.state?.v ? e.state : { v: 'home' });
    };
    addEventListener('popstate', pop);
    return () => removeEventListener('popstate', pop);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.action ? 6000 : 2600);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    void journal.recoverRecordings().then((n) => n && setToast({ text: `Recovered ${plural(n, 'recording')} from last time` }));
    void navigator.storage?.persist?.();
    if (p.startWriting) ui.write();
  }, [journal]);

  const ui = useMemo<Ui>(() => {
    const go = (r: Route & { add?: Kind }) => {
      setMenu(false);
      setDialog(null);
      history.pushState({ ...r, add: undefined, depth: ++depth.current }, '');
      setRoute(r);
    };
    return {
      uid: p.user.uid,
      email: p.user.email ?? '',
      journal,
      theme: p.theme,
      setTheme: p.setTheme,
      go,
      back: () => (depth.current ? history.back() : go({ v: 'home' })),
      menu: () => setMenu((m) => !m),
      dialog: setDialog,
      toast: (text, action) => setToast({ text, action }),
      lock: p.lock,
      write: (date, ids, add) => go({ v: 'editor', id: journal.create(date, ids), add }),
    };
  }, [journal, p.theme]);

  const page = {
    home: () => <Home />,
    calendar: () => <Calendar />,
    search: () => <Search />,
    streak: () => <StreakPage />,
    trash: () => <Trash />,
    privacy: () => <Privacy />,
    settings: () => <Settings onSignOut={p.onSignOut} onDelete={p.onDelete} />,
    security: () => <Security data={p.data} store={p.store} pin={p.pin} reload={p.reload} onRotate={p.onRotate} />,
    storage: () => <Storage />,
    editor: () => 'id' in route && <Editor key={route.id} id={route.id} add={route.add} />,
    collection: () => 'id' in route && <CollectionPage key={route.id} id={route.id} />,
  }[route.v];

  return (
    <UiContext value={ui}>
      <Menu open={menu} route={route} />
      <main className="view enter" key={route.v + ('id' in route ? route.id : '')} inert={menu || !!dialog}>
        <Strip />
        {page()}
      </main>
      <div className={`toast ${toast ? 'on' : ''}`} role="status">
        {toast?.text}
        {toast?.action && (
          <button
            onClick={() => {
              toast.action!.run();
              setToast(null);
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <div className="layer">{dialog}</div>
    </UiContext>
  );
}

/* ---------- session ---------- */

function Session({ user, theme, setTheme }: { user: User; theme: Theme; setTheme: (t: Theme) => void }) {
  const uid = user.uid;
  const [phase, setPhase] = useState<Phase>({ p: 'loading' });
  const [data, setData] = useState<Vault | null>(null);
  const [pin, setPin] = useState<PinSlot | null>(null);
  const store = useRef<LocalStore | null>(null);
  const journal = phase.p === 'open' ? phase.journal : null;
  const live = useRef<Journal | null>(null);
  if (phase.p === 'open' || phase.p === 'ready') live.current = phase.journal;

  const load = useCallback(async (): Promise<Vault | null> => {
    store.current ??= await LocalStore.open(uid);
    const v = await loadVault(uid, store.current);
    setData(v);
    setPin(v && (await loadPin(store.current, v.vault)));
    return v;
  }, [uid]);

  const start = useCallback(
    async (note?: string) => {
      setPhase({ p: 'loading' });
      try {
        const v = await load();
        if (!v) return setPhase({ p: 'setup' });
        const hasPin = await loadPin(store.current!, v.vault);
        setPhase(hasPin ? { p: 'locked' } : { p: 'recover', note });
      } catch (e) {
        setPhase({ p: 'error', code: errorCode(e) });
      }
    },
    [load],
  );

  useEffect(() => {
    if (location.hash === '#delete') {
      history.replaceState(null, '', '/app');
      setPhase({ p: 'delete' });
    } else void start();
  }, [start]);

  const shut = useCallback(async () => {
    const j = live.current;
    live.current = null;
    setPhase({ p: 'loading' });
    await j?.close();
  }, []);
  const lock = useCallback(
    async (note?: string) => {
      if (!live.current) return;
      await shut();
      await start(note);
    },
    [shut, start],
  );

  const forget = useCallback(async () => {
    await shut();
    store.current?.close();
    await LocalStore.wipe(uid);
    await signOut(auth);
  }, [shut, uid]);

  const openJournal = useCallback(
    async (vk: Bytes, v: Vault): Promise<Journal> => {
      const j = await Journal.open(uid, vk, v.vault, store.current!);
      j.onEnd = (why) => {
        if (live.current !== j) return;
        if (why === 'rotated') void lock('The journal key was changed on another device. Recover access to continue.');
        else void forget();
      };
      return j;
    },
    [uid, lock, forget],
  );

  // Auto-lock after the page has been hidden for long enough. Also save whenever it is hidden.
  useEffect(() => {
    if (!journal) return;
    let hiddenAt = 0;
    let timer = 0;
    const limit = () => journal.settings.autoLockMinutes * 60_000;
    const onChange = () => {
      clearTimeout(timer);
      if (document.hidden) {
        hiddenAt = Date.now();
        void journal.save();
        void journal.flush();
        timer = window.setTimeout(() => void lock(), limit());
      } else if (hiddenAt && Date.now() - hiddenAt > limit()) void lock();
    };
    const onHide = () => void journal.save();
    document.addEventListener('visibilitychange', onChange);
    addEventListener('pagehide', onHide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onChange);
      removeEventListener('pagehide', onHide);
    };
  }, [journal, lock]);

  const create = async (chosen: string, code: Method) => {
    try {
      // Test accounts are invited automatically. A real project still needs the owner to add people.
      if (LOCAL) await fetch(`/__local/allow?uid=${uid}`, { method: 'POST' });
      const vk = await setUpVault(uid, [code]);
      await savePin(uid, store.current!, 1, vk, chosen);
      const v = await load();
      setPhase({ p: 'ready', journal: await openJournal(vk, v!), how: 'first' });
    } catch (e) {
      if (errorCode(e) !== 'permission-denied') throw e;
      // Either another device finished first, or this account is not on the list.
      const v = await load();
      setPhase(v ? { p: 'recover', note: 'Your journal was already set up on another device.' } : { p: 'waiting', pin: chosen, code });
    }
  };

  /** Saves this device's PIN after access was proven, replacing a used recovery code. */
  const adopt = async (vk: Bytes, chosen: string, code?: Method) => {
    const v = data!;
    const wasNew = !(await store.current!.getMeta('pin'));
    if (code) await changeSlots(uid, vk, v.vault.vkVersion, [code], v.slots.filter((s) => s.type === 'recovery'));
    await savePin(uid, store.current!, v.vault.vkVersion, vk, chosen);
    await load();
    setPhase({ p: 'ready', journal: await openJournal(vk, v), how: wasNew ? 'device' : 'pin' });
  };

  if (phase.p === 'open')
    return (
      <Shell
        user={user}
        journal={phase.journal}
        data={data!}
        store={store.current!}
        pin={pin}
        startWriting={phase.write}
        theme={theme}
        setTheme={setTheme}
        lock={() => void lock()}
        reload={async () => void (await load())}
        onRotate={() => void shut().then(() => setPhase({ p: 'rotate' }))}
        onSignOut={() => void forget()}
        onDelete={() => void shut().then(() => setPhase({ p: 'delete' }))}
      />
    );
  return <main className="view">{gate()}</main>;

  function codeGate(kicker: string, replacing: boolean, onDone: (m: Method) => Promise<void>, back?: () => void) {
    return (
      <SaveCode
        onDone={onDone}
        back={back && { label: 'Change PIN', run: back }}
        wrap={(checking, group, body) => (
          <Gate kicker={`${kicker} · ${checking ? 3 : 2} of 3`} {...codeCopy(checking, group, replacing)}>
            {body}
          </Gate>
        )}
      />
    );
  }

  function gate() {
    switch (phase.p) {
      case 'loading':
        return <div className="spin sub">Opening…</div>;
      case 'error':
        return (
          <Gate kicker="Haven" title="Can’t reach your journal." text={`Check your connection and try again. (${phase.code})`}>
            <button className="btn pri" onClick={() => void start()}>
              Try again
            </button>
            <button className="btn ghost" onClick={() => void signOut(auth)}>
              Switch account
            </button>
          </Gate>
        );
      case 'setup':
        if (!RIGHT_HOST)
          return (
            <Gate kicker="Haven" title="Wrong address." text="Passkeys only work on Haven’s own address, so a journal can’t be set up here.">
              <p />
            </Gate>
          );
        if (phase.pin) return codeGate('Setup', false, (m) => create(phase.pin!, m), () => setPhase({ p: 'setup' }));
        return (
          <ChoosePin
            cancel="Back to sign-in"
            onCancel={() => void forget()}
            onDone={(chosen) => setPhase({ p: 'setup', pin: chosen })}
            wrap={(again, body) => (
              <Gate
                kicker="Setup · 1 of 3"
                title={again ? 'Confirm your PIN.' : 'Create a 6-digit PIN.'}
                text={again ? 'Repeat the same six digits to make sure they match.' : 'Use it to unlock Haven on this device. Next, save a recovery code in case you forget it.'}
              >
                {body}
              </Gate>
            )}
          />
        );
      case 'waiting':
        return <Waiting uid={uid} retry={() => create(phase.pin, phase.code)} />;
      case 'locked':
        return (
          <Gate
            kicker={data!.offline ? 'Haven · Offline' : 'Haven · Locked'}
            title="Welcome back."
            text={data!.offline ? 'You’re offline. Use the PIN for this device to open your local journal.' : 'Use your 6-digit PIN to unlock this device.'}
          >
            <EnterPin
              uid={uid}
              store={store.current!}
              slot={pin!}
              onLocked={() => setPhase({ p: 'recover', note: 'Too many wrong tries, so this device’s PIN was removed. Choose another way to open your journal.' })}
              onVk={async (vk) => setPhase({ p: 'open', journal: await openJournal(vk, data!) })}
            />
            <button className="btn ghost" onClick={() => setPhase({ p: 'recover' })}>
              Forgot PIN?
            </button>
          </Gate>
        );
      case 'recover':
        return (
          <Recover
            uid={uid}
            slots={data!.slots}
            newDevice={!pin}
            offline={data!.offline}
            note={phase.note}
            onVk={(vk, how) => setPhase({ p: 'newPin', vk, replaceCode: how === 'recovery' })}
            onBack={() => (pin ? setPhase({ p: 'locked' }) : void forget())}
            onRetry={() => void start()}
            onDelete={() => setPhase({ p: 'delete' })}
          />
        );
      case 'newPin':
        if (phase.pin) return codeGate('Recovery', true, (m) => adopt(phase.vk, phase.pin!, m));
        return (
          <ChoosePin
            cancel="Cancel"
            onCancel={() => void start()}
            onDone={async (chosen) => (phase.replaceCode ? setPhase({ ...phase, pin: chosen }) : adopt(phase.vk, chosen))}
            wrap={(again, body) => (
              <Gate
                kicker={pin ? 'Haven · Reset PIN' : 'Haven · New device'}
                title={again ? 'Confirm your PIN.' : pin ? 'Choose a new PIN.' : 'Set a PIN for this device.'}
                text={again ? 'Repeat the same six digits to make sure they match.' : 'Only this device will use the new PIN. Your entries and other devices won’t change.'}
              >
                {body}
              </Gate>
            )}
          />
        );
      case 'rotate':
        if (phase.vk && phase.pin)
          return codeGate('New key', true, async (m) => {
            const vk = await startRotation(uid, phase.vk!, data!.vault, data!.slots, [m]);
            const v = (await loadVault(uid, store.current!))!;
            await savePin(uid, store.current!, v.vault.vkVersion, vk, phase.pin!);
            await load();
            setPhase({ p: 'open', journal: await openJournal(vk, v) });
          });
        return (
          <Gate kicker="New key · 1 of 3" title="Confirm your PIN." text="You’ll keep this PIN on this device. Nothing changes until you finish.">
            {pin && <EnterPin uid={uid} store={store.current!} slot={pin} label="Confirm PIN" onLocked={() => void start()} onVk={(vk, typed) => setPhase({ p: 'rotate', vk, pin: typed })} />}
            <button className="btn ghost" onClick={() => void start()}>
              Cancel
            </button>
          </Gate>
        );
      case 'ready': {
        const copy = {
          first: { kicker: 'Haven · Ready', title: 'Your first blank page.', text: 'A single line is enough. You can add a picture or a recording whenever you like.' },
          device: {
            kicker: 'New device · Ready',
            title: 'Your journal is here.',
            text: 'Text and captions sync first, so search works offline. Photos and recordings load when you open them.',
          },
          pin: { kicker: 'Haven · Ready', title: 'Your new PIN is ready.', text: 'Your journal is unchanged. Use the new PIN next time you unlock this device.' },
        }[phase.how];
        const enter = (write: boolean) => setPhase({ p: 'open', journal: phase.journal, write });
        return (
          <Gate {...copy} art={phase.how === 'device' ? 'device' : 'plant'}>
            {phase.how === 'first' && (
              <button className="btn pri" onClick={() => enter(true)}>
                Write an entry
              </button>
            )}
            <button className={`btn ${phase.how === 'first' ? 'ghost' : 'pri'}`} onClick={() => enter(false)}>
              {phase.how === 'first' ? 'Look around first' : 'Open journal'}
            </button>
          </Gate>
        );
      }
      case 'delete':
        return <DeleteAccount uid={uid} onCancel={() => void start()} />;
      default:
        return null;
    }
  }
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [theme, set] = useState(savedTheme);
  useEffect(() => onAuthStateChanged(auth, (u) => (u ? setUser(u) : location.replace('/signin'))), []);
  const setTheme = (t: Theme) => {
    localStorage.setItem('theme', t);
    set(t);
  };
  return (
    <div className="app" data-skin="garden" data-theme={theme}>
      {user ? <Session key={user.uid} user={user} theme={theme} setTheme={setTheme} /> : <div className="spin sub">Opening…</div>}
    </div>
  );
}

/** Shows a plain message instead of a blank page. Never logs the error, which could hold text. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="app" data-skin="garden" data-theme={savedTheme()}>
        <main className="view">
          <Gate kicker="Haven" title="Something broke." text="Your saved writing is safe on this device.">
            <button className="btn pri" onClick={() => location.reload()}>
              Reload
            </button>
          </Gate>
        </main>
      </div>
    );
  }
}

createRoot(document.getElementById('root')!, { onUncaughtError: () => {}, onCaughtError: () => {} }).render(
  <StrictMode>
    <Boundary>
      <App />
    </Boundary>
  </StrictMode>,
);

/* The service worker keeps the app itself available offline. */
interface Policy {
  createScriptURL(s: string): string;
}
const tt = (window as { trustedTypes?: { createPolicy(n: string, p: Policy): Policy } }).trustedTypes;
const policy = tt?.createPolicy('haven', {
  createScriptURL: (s) => {
    if (s !== '/sw.js') throw new TypeError('blocked');
    return s;
  },
});
void navigator.serviceWorker?.register(policy ? policy.createScriptURL('/sw.js') : '/sw.js').catch(() => {});
