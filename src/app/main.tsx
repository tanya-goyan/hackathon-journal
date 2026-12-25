/** App shell: session, locking, navigation. This page loads no third-party scripts. */
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { Component, StrictMode, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Bytes } from '../crypto/core';
import { errorCode, functions } from '../data/cloud';
import { Journal } from '../data/journal';
import { LocalStore, type VaultRow } from '../data/local';
import { FREE_PLAN } from '../data/mediaStore';
import { changeSlots, eraseJournal, loadVault, pinMethod, pinSlots, setUpVault, startRotation } from '../data/vaultOps';
import { auth, LOCAL, RIGHT_HOST } from '../shared/firebase';
import { scriptUrl } from '../shared/scripts';
import { GearIcon, Gate, savedTheme, type Theme } from '../shared/gate';
import { ChoosePin, EnterPin, ForgotPin, useTask } from './access';
import './app.css';
import { Ic, Leaves, plural } from './art';
import { Editor } from './editor';
import { Calendar, CollectionPage, Home, NameCollection, Privacy, Search, StreakPage, Trash } from './screens';
import type { Kind } from './capture';
import { AddBackupCode, Security, Settings, Storage, syncText } from './settings';
import { Dialog, listed, UiContext, useJournal, useUi, type Route, type Ui } from './ui';

type Vault = VaultRow & { offline: boolean };
type Phase =
  | { p: 'loading' }
  | { p: 'error'; code: string }
  | { p: 'setup' }
  | { p: 'waiting'; pin: string }
  | { p: 'locked'; note?: string; opened?: boolean }
  | { p: 'forgot' }
  /** Access proven with a backup: choose a new PIN. */
  | { p: 'newPin'; vk: Bytes }
  | { p: 'rotate'; vk?: Bytes }
  | { p: 'ready'; journal: Journal }
  /** `secured` is set right after someone else's access was cut off. */
  | { p: 'open'; journal: Journal; write?: boolean; secured?: { hadBackup: boolean } }
  | { p: 'delete'; startOver?: boolean };

/* ---------- account deletion ---------- */

function DeleteAccount(p: { uid: string; startOver?: boolean; onCancel: () => void; onErased: () => void }) {
  const [word, setWord] = useState('');
  const t = useTask();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void t.run(async () => {
      if (FREE_PLAN || p.startOver) {
        await eraseJournal(p.uid);
        if (p.startOver) return p.onErased();
        // Needs a recent sign-in. If it is refused, the empty login that remains holds no journal.
        await auth.currentUser?.delete().catch(() => {});
      } else {
        try {
          await httpsCallable(functions, 'deleteAccount', { timeout: 540_000 })();
        } catch (err) {
          if (errorCode(err) === 'failed-precondition') return location.assign('/signin?next=delete');
          throw err;
        }
      }
      await LocalStore.wipe(p.uid);
      await signOut(auth);
    });
  };
  return (
    <Gate
      kicker={p.startOver ? 'Haven' : 'Account'}
      title={p.startOver ? 'Start over?' : 'Delete everything?'}
      text={`This deletes every entry, photo and recording${p.startOver ? ', then lets you choose a new PIN' : ', and your account'}. It can’t be undone.`}
    >
      <form onSubmit={submit} className="col">
        <label className="lab" htmlFor="word">
          Type DELETE to confirm
        </label>
        <div className="field">
          <input id="word" type="text" autoComplete="off" value={word} onChange={(e) => setWord(e.target.value)} />
        </div>
        <p className="err">{t.error}</p>
        <button className="btn danger" disabled={word !== 'DELETE' || t.busy}>
          {t.busy ? 'Deleting…' : p.startOver ? 'Delete and start over' : 'Delete my account'}
        </button>
        <button type="button" className="btn ghost" onClick={p.onCancel}>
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
    s.rotating && 'Securing your journal…',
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

function Secured({ hadBackup, onAdd }: { hadBackup: boolean; onAdd: () => void }) {
  const { dialog } = useUi();
  return (
    <Dialog title="Your journal is secured again">
      <p>{hadBackup ? 'Your old PIN, backup code and passkeys no longer work. Create a new backup code?' : 'Your old PIN no longer works. Create a backup code in case you forget the new one?'}</p>
      <div className="acts">
        <button className="btn ghost" onClick={() => dialog(null)}>
          Not now
        </button>
        <button className="btn pri" onClick={onAdd}>
          Create backup code
        </button>
      </div>
    </Dialog>
  );
}

function Shell(p: {
  user: User;
  journal: Journal;
  data: VaultRow;
  startWriting?: boolean;
  secured?: { hadBackup: boolean };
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
  const addBackup = () => setDialog(<AddBackupCode data={p.data} reload={p.reload} />);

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
    if (p.secured) setDialog(<Secured hadBackup={p.secured.hadBackup} onAdd={addBackup} />);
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
    home: () => <Home onAddBackup={p.data.slots.some((s) => s.type !== 'passphrase') ? undefined : addBackup} />,
    calendar: () => <Calendar />,
    search: () => <Search />,
    streak: () => <StreakPage />,
    trash: () => <Trash />,
    privacy: () => <Privacy />,
    settings: () => <Settings onSignOut={p.onSignOut} onDelete={p.onDelete} />,
    security: () => <Security data={p.data} reload={p.reload} onRotate={p.onRotate} />,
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
  const store = useRef<LocalStore | null>(null);
  const journal = phase.p === 'open' ? phase.journal : null;
  const live = useRef<Journal | null>(null);
  if (phase.p === 'open' || phase.p === 'ready') live.current = phase.journal;

  const load = useCallback(async (): Promise<Vault | null> => {
    store.current ??= await LocalStore.open(uid);
    const v = await loadVault(uid, store.current);
    setData(v);
    return v;
  }, [uid]);

  const start = useCallback(
    async (note?: string) => {
      setPhase({ p: 'loading' });
      try {
        const v = await load();
        setPhase(v ? { p: 'locked', note } : { p: 'setup' });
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
        if (why === 'rotated') void lock('Your PIN was changed on another device. Enter the new one to continue.');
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

  const create = async (chosen: string) => {
    try {
      // Test accounts are invited automatically. A real project still needs the owner to add people.
      if (LOCAL) await fetch(`/__local/allow?uid=${uid}`, { method: 'POST' });
      const vk = await setUpVault(uid, [pinMethod(chosen)]);
      const v = await load();
      setPhase({ p: 'ready', journal: await openJournal(vk, v!) });
    } catch (e) {
      if (errorCode(e) !== 'permission-denied') throw e;
      // Either another device finished first, or this account is not on the list.
      const v = await load();
      setPhase(v ? { p: 'locked', note: 'Your journal was already set up on another device. Enter the PIN you chose there.' } : { p: 'waiting', pin: chosen });
    }
  };

  if (phase.p === 'open')
    return (
      <Shell
        user={user}
        journal={phase.journal}
        data={data!}
        startWriting={phase.write}
        secured={phase.secured}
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
        return (
          <ChoosePin
            cancel="Back to sign-in"
            onCancel={() => void forget()}
            onDone={create}
            wrap={(again, body) => (
              <Gate
                kicker="Setup"
                title={again ? 'Confirm your PIN.' : 'Create a 6-digit PIN.'}
                text={again ? 'Repeat the same six digits.' : 'You’ll use it with your Google account to open Haven on any device. Pick one you’ll remember, because it can’t be looked up.'}
              >
                {body}
              </Gate>
            )}
          />
        );
      case 'waiting':
        return <Waiting uid={uid} retry={() => create(phase.pin)} />;
      case 'locked':
        return (
          <Gate
            kicker={data!.offline ? 'Haven · Offline' : 'Haven · Locked'}
            title="Welcome back."
            opened={phase.opened}
            text={phase.note ?? (data!.offline ? 'You’re offline. Enter your PIN to open the copy on this device.' : 'Enter your 6-digit PIN to open your journal.')}
          >
            <EnterPin uid={uid} slots={data!.slots} onVk={async (vk) => {
                const journal = (live.current = await openJournal(vk, data!));
                // A moment for the lock to open.
                setPhase({ p: 'locked', note: phase.note, opened: true });
                if (!matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise((ok) => setTimeout(ok, 450));
                if (live.current === journal) setPhase({ p: 'open', journal });
              }} />
            <button className="btn ghost" onClick={() => setPhase({ p: 'forgot' })}>
              Forgot PIN?
            </button>
            {!data!.offline && (
              <button className="btn ghost" onClick={() => void forget()}>
                Switch account
              </button>
            )}
          </Gate>
        );
      case 'forgot':
        return (
          <ForgotPin
            uid={uid}
            slots={data!.slots}
            offline={data!.offline}
            onVk={(vk) => setPhase({ p: 'newPin', vk })}
            onBack={() => setPhase({ p: 'locked' })}
            onStartOver={() => setPhase({ p: 'delete', startOver: true })}
          />
        );
      case 'newPin':
        return (
          <ChoosePin
            cancel="Cancel"
            onCancel={() => void start()}
            onDone={async (chosen) => {
              await changeSlots(uid, phase.vk, data!.vault.vkVersion, [pinMethod(chosen)], pinSlots(data!.slots));
              await load();
              setPhase({ p: 'open', journal: await openJournal(phase.vk, data!) });
            }}
            wrap={(again, body) => (
              <Gate kicker="Haven" title={again ? 'Confirm your PIN.' : 'Choose a new PIN.'} text={again ? 'Repeat the same six digits.' : 'It works on all your devices.'}>
                {body}
              </Gate>
            )}
          />
        );
      case 'rotate':
        if (phase.vk)
          return (
            <ChoosePin
              cancel="Cancel"
              onCancel={() => void start()}
              onDone={async (chosen) => {
                const vk = await startRotation(uid, phase.vk!, data!.vault, data!.slots, [pinMethod(chosen)]);
                const hadBackup = data!.slots.some((s) => s.type !== 'passphrase');
                setPhase({ p: 'open', journal: await openJournal(vk, (await load())!), secured: { hadBackup } });
              }}
              wrap={(again, body) => (
                <Gate kicker="Change PIN" title={again ? 'Confirm your PIN.' : 'Choose a new PIN.'} text={again ? 'Repeat the same six digits.' : 'Nothing changes until you finish.'}>
                  {body}
                </Gate>
              )}
            />
          );
        return (
          <Gate kicker="Change PIN" title="Confirm your current PIN." text="Then you’ll choose a new one.">
            <EnterPin uid={uid} slots={data!.slots} label="Confirm PIN" onVk={(vk) => setPhase({ p: 'rotate', vk })} />
            <button className="btn ghost" onClick={() => void start()}>
              Cancel
            </button>
          </Gate>
        );
      case 'ready': {
        const enter = (write: boolean) => setPhase({ p: 'open', journal: phase.journal, write });
        return (
          <Gate kicker="Haven · Ready" title="Your first blank page." text="A single line is enough. You can add a picture or a recording whenever you like." art="plant">
            <button className="btn pri" onClick={() => enter(true)}>
              Write an entry
            </button>
            <button className="btn ghost" onClick={() => enter(false)}>
              Look around first
            </button>
          </Gate>
        );
      }
      case 'delete':
        return (
          <DeleteAccount
            uid={uid}
            startOver={phase.startOver}
            onCancel={() => void start()}
            onErased={() => {
              const s = store.current;
              store.current = null;
              s?.close();
              void LocalStore.wipe(uid).then(() => start());
            }}
          />
        );
      default:
        return null;
    }
  }
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [theme, set] = useState(savedTheme);
  useEffect(() => onAuthStateChanged(auth, (u) => (u ? setUser(u) : location.replace('/signin'))), []);
  const clicked = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const on = (e: PointerEvent) => void (clicked.current = { x: e.clientX, y: e.clientY });
    addEventListener('pointerdown', on, true);
    return () => removeEventListener('pointerdown', on, true);
  }, []);
  const setTheme = (t: Theme) => {
    localStorage.setItem('theme', t);
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return set(t);
    // The new colours spread out from where the person clicked.
    const { x, y } = clicked.current;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    void document.startViewTransition(() => flushSync(() => set(t))).ready.then(
      () =>
        document.documentElement.animate(
          { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
          { duration: 560, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' },
        ),
      () => {},
    );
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
void navigator.serviceWorker?.register(scriptUrl('/sw.js')).catch(() => {});
