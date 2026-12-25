/** Shared app context, dialogs and list pieces. */
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Journal } from '../data/journal';
import { counts, type Entry, type Media } from '../domain/entry';
import { addDays, isoDate } from '../domain/streak';
import type { Theme } from '../shared/gate';
import type { Kind } from './capture';
import { Ic, Leaves, plural } from './art';
import { Sticker, stickerNames } from './stickers';

export type Route =
  | { v: 'home' | 'calendar' | 'search' | 'streak' | 'settings' | 'security' | 'storage' | 'trash' | 'privacy' }
  | { v: 'editor'; id: string }
  | { v: 'collection'; id: string };

export interface Ui {
  uid: string;
  email: string;
  journal: Journal;
  theme: Theme;
  setTheme: (t: Theme) => void;
  go: (r: Route) => void;
  back: () => void;
  menu: () => void;
  dialog: (d: ReactNode) => void;
  toast: (text: string, action?: { label: string; run: () => void }) => void;
  lock: () => void;
  write: (date?: string, collectionIds?: string[], add?: Kind) => void;
}
export const UiContext = createContext<Ui>(null!);
export const useUi = () => useContext(UiContext);

/** Re-renders whenever the journal changes. */
export function useJournal(): Journal {
  const { journal } = useUi();
  useSyncExternalStore(journal.subscribe, () => journal.version);
  return journal;
}

/* ---------- dates ---------- */

const at = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day, 12);
};
export const fmt = (d: string, o: Intl.DateTimeFormatOptions) => at(d).toLocaleDateString('en-US', o);
export const longDate = (d: string) => fmt(d, { weekday: 'long', month: 'long', day: 'numeric' });
export const relDate = (d: string) => (d === isoDate() ? 'Today' : d === addDays(isoDate(), -1) ? 'Yesterday' : longDate(d));
export const mmss = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
export const fmtTime = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export function defaultTitle(e: Entry) {
  const h = Number(e.entryTime.slice(0, 2));
  const part = h < 5 ? 'late night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night';
  return `${fmt(e.entryDate, { weekday: 'long' })} ${part}`;
}
export const titleOf = (e: Entry) => e.heading.trim() || defaultTitle(e);

/* ---------- entries ---------- */

export type Row = [string, Entry];
const newest = (a: Row, b: Row) => (b[1].entryDate + b[1].entryTime).localeCompare(a[1].entryDate + a[1].entryTime);
export const listed = (j: Journal): Row[] => [...j.entries].filter(([, e]) => counts({ ...e, conflictOf: null })).sort(newest);

export function useMedia(m: Media | undefined, variant: 'full' | 'thumb' = 'full') {
  const { journal } = useUi();
  const [state, set] = useState<{ url?: string; failed?: boolean }>({});
  useEffect(() => {
    let live = true;
    set({});
    if (m) journal.mediaUrl(m, variant).then((url) => live && set({ url }), () => live && set({ failed: true }));
    return () => void (live = false);
  }, [journal, m?.mediaId, variant]);
  return state;
}

export const photoAlt = (m: Media) => m.caption.trim() || 'Photo, no caption';

function Thumb({ m }: { m: Media }) {
  const { url } = useMedia(m, 'thumb');
  return url ? <img className="thumb" src={url} alt={photoAlt(m)} /> : <span className="thumb" />;
}

/** Marks the searched words. */
function Found({ text, find }: { text: string; find?: string }) {
  const i = find ? text.toLowerCase().indexOf(find) : -1;
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + find!.length)}</mark>
      {text.slice(i + find!.length)}
    </>
  );
}

export function EntryRow({ row: [id, e], find }: { row: Row; find?: string }) {
  const { go, journal } = useUi();
  const photo = e.media.find((m) => m.kind === 'photo');
  const audio = e.media.find((m) => m.kind === 'audio');
  const video = e.media.find((m) => m.kind === 'video');
  const clip = audio ?? video;
  const names = e.collectionIds.flatMap((c) => journal.collections.get(c)?.name ?? []);
  const text = e.body.trim() || audio?.transcript?.text || photo?.caption || clip?.caption || (video ? 'Video' : audio ? 'Voice note' : stickerNames(e.stickers).join(', '));
  return (
    <button className="row" onClick={() => go({ v: 'editor', id })}>
      <span className="row-t">
        <b>
          <Found text={titleOf(e)} find={find} />
        </b>
        {e.conflictOf && <span className="badge">Two versions · open to choose</span>}
        <span className="ex">
          <Found text={text.replace(/\s+/g, ' ').slice(0, 300)} find={find} />
        </span>
        <span className="meta">
          <span>{fmtTime(e.entryTime)}</span>
          {names.length > 0 && <span>{names.join(', ')}</span>}
          {clip && (
            <span className="m-a">
              {clip.kind === 'audio' ? <Ic n="mic" /> : 'Video'} {mmss(clip.duration ?? 0)}
            </span>
          )}
        </span>
      </span>
      {!!e.stickers?.length && (
        <span className="rowStickers">
          {e.stickers.slice(0, 2).map((s) => (
            <Sticker key={s} id={s} />
          ))}
        </span>
      )}
      {photo && <Thumb m={photo} />}
    </button>
  );
}

export function DayList({ rows, onDay, find }: { rows: Row[]; onDay?: (d: string) => void; find?: string }) {
  const [max, setMax] = useState(100);
  const days = new Map<string, Row[]>();
  for (const r of rows.slice(0, max)) days.set(r[1].entryDate, [...(days.get(r[1].entryDate) ?? []), r]);
  return (
    <>
      {[...days].map(([d, list]) => (
        <section className="day" key={d}>
          <h2>{onDay ? <button className="daylink" onClick={() => onDay(d)}>{relDate(d)}</button> : relDate(d)}</h2>
          {list.map((r) => (
            <EntryRow key={r[0]} row={r} find={find} />
          ))}
        </section>
      ))}
      {rows.length > max && (
        <button className="btn" onClick={() => setMax(max + 200)}>
          Show more
        </button>
      )}
    </>
  );
}

export const Empty = (p: { title: string; children: ReactNode }) => (
  <div className="empty">
    <span className="gl">
      <Leaves n={2} />
    </span>
    <h3>{p.title}</h3>
    <p>{p.children}</p>
  </div>
);

/* ---------- chrome ---------- */

export function Header(p: { title: ReactNode; back?: boolean | (() => void); right?: ReactNode }) {
  const ui = useUi();
  const j = useJournal();
  const n = j.streak().current;
  return (
    <header className="bar">
      {p.back ? (
        <button className="btn icon ghost" onClick={typeof p.back === 'function' ? p.back : ui.back} aria-label="Back">
          <Ic n="arrow_back" />
        </button>
      ) : (
        <button className="btn icon ghost burger" onClick={ui.menu} aria-label="Open menu">
          <Ic n="menu" />
        </button>
      )}
      <span className="bar-t">{p.title}</span>
      <span className="sp" />
      {p.right ?? (
        <>
          <button className="streak-btn" onClick={() => ui.go({ v: 'streak' })} aria-label={`${plural(n, 'day')} streak, open streak page`}>
            <span className="gl">
              <Leaves n={2} />
            </span>
            <b>{n}</b>
          </button>
          <button className="btn icon ghost" onClick={() => ui.go({ v: 'search' })} aria-label="Search journals">
            <Ic n="search" />
          </button>
          <button className="btn icon ghost" onClick={() => ui.go({ v: 'calendar' })} aria-label="Open calendar">
            <Ic n="calendar_month" />
          </button>
        </>
      )}
    </header>
  );
}

/** A dialog that takes focus, closes with Escape and gives focus back. */
export function Dialog(p: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
  center?: boolean;
  under?: ReactNode;
  className?: string;
  phase?: string;
  /** The content draws its own heading. */
  bare?: boolean;
}) {
  const { dialog } = useUi();
  const ref = useRef<HTMLDivElement>(null);
  const close = p.onClose ?? (() => dialog(null));
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('input') ?? el).focus();
    // Wait a moment so the page behind is no longer inert.
    return () => void setTimeout(() => before?.isConnected && before.focus());
  }, []);
  return (
    <div className={`ov ${p.center ? 'cele' : ''}`} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="scrim" onClick={close} />
      {p.under}
      <div className={`dlg ${p.className ?? ''}`} data-phase={p.phase} role="dialog" aria-modal="true" aria-label={p.title} tabIndex={-1} ref={ref}>
        {!p.bare && <h2>{p.title}</h2>}
        {p.children}
      </div>
    </div>
  );
}

export function Confirm(p: { title: string; children: ReactNode; yes: string; no?: string; danger?: boolean; onYes: () => void }) {
  const { dialog } = useUi();
  return (
    <Dialog title={p.title}>
      <div>{p.children}</div>
      <div className="acts">
        <button className="btn ghost" onClick={() => dialog(null)}>
          {p.no ?? 'Cancel'}
        </button>
        <button
          className={`btn ${p.danger ? 'danger' : 'pri'}`}
          onClick={() => {
            dialog(null);
            p.onYes();
          }}
        >
          {p.yes}
        </button>
      </div>
    </Dialog>
  );
}
