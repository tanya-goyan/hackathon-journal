/** Home, calendar, search, streak, collections, Trash and privacy. */
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { counts } from '../domain/entry';
import { addDays, isoDate, weekday } from '../domain/streak';
import { DaysInARow, Ic, Leaves, Petals, Plant, plantDay, plantHint, plural, Track } from './art';
import { KINDS } from './capture';
import { stickerNames } from './stickers';
import { growthMs, musicOn, playGrowth, quiet, setMusic } from './music';
import { Confirm, DayList, Dialog, Empty, EntryRow, fmt, Header, listed, longDate, relDate, titleOf, useJournal, useUi } from './ui';

/** Voice, Video and Photo buttons. */
function Captures({ date, collectionIds }: { date?: string; collectionIds?: string[] }) {
  const { write } = useUi();
  return (
    <div className="caps">
      {(['voice', 'video', 'photo'] as const).map((k) => (
        <button key={k} className="btn take" onClick={() => write(date, collectionIds, k)} aria-label={`Add ${k}`} title={KINDS[k].label}>
          {KINDS[k].icon}
          <span>{KINDS[k].label}</span>
        </button>
      ))}
    </div>
  );
}

const ASKS = ['Write', 'What made you smile today?', 'One line is enough', 'Who did you talk to?'];
/** The hint changes now and then. The button is always called Write for screen readers. */
function Ask() {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setI((n) => (n + 1) % ASKS.length), 4500);
    return () => clearInterval(t);
  }, []);
  return (
    <span key={i} className="ask">
      {ASKS[i]}
    </span>
  );
}

function Composer({ collectionIds }: { collectionIds?: string[] }) {
  const { write } = useUi();
  return (
    <div className="composer">
      <button className="write" aria-label="Write" onClick={() => write(undefined, collectionIds)}>
        <Ic n="edit" />
        <Ask />
      </button>
      <Captures collectionIds={collectionIds} />
    </div>
  );
}

let calendarDay = ''; // Which day the calendar opens on.

/** `onAddBackup` is set while the journal has no backup. */
export function Home({ onAddBackup }: { onAddBackup?: () => void }) {
  const j = useJournal();
  const { go } = useUi();
  const rows = listed(j);
  const s = j.streak();
  const [folding, setFolding] = useState(false);
  return (
    <>
      <Header title="Haven" />
      <div className="page wide split">
        <div>
          <h1>{longDate(isoDate())}</h1>
          <Composer />
          {onAddBackup && rows.length > 0 && j.status.ready && j.status.online && (!j.settings.backupAsked || folding) && (
            <section className={`note col backupNote ${folding ? 'gone' : ''}`} aria-label="Backup reminder">
              <b>Add a backup code</b>
              <p>If you forget your PIN, you’ll lose your journal unless you have a backup.</p>
              <div className="caps">
                <button className="btn pri" onClick={onAddBackup}>
                  Create backup code
                </button>
                <button className="btn ghost" onClick={() => {
                    setFolding(true);
                    setTimeout(() => setFolding(false), 380);
                    j.setSettings({ backupAsked: true });
                  }}>
                  Not now
                </button>
              </div>
            </section>
          )}
          {rows.length ? (
            <DayList
              rows={rows}
              onDay={(d) => {
                calendarDay = d;
                go({ v: 'calendar' });
              }}
            />
          ) : (
            <section className="firstNote">
              <h2>{j.status.ready || !j.status.online ? 'What would you like to remember?' : 'Getting your journal…'}</h2>
              <p className="sub">Write a line, speak, or capture a moment above.</p>
            </section>
          )}
        </div>
        <aside className="aside">
          <button className={`plantcard ${plantDay(s.current) < 10 ? 'young' : ''}`} onClick={() => go({ v: 'streak' })} aria-label="Open streak page">
            <Plant streak={s.current} />
            <b>
              <DaysInARow n={s.current} />
            </b>
          </button>
        </aside>
      </div>
    </>
  );
}

const monthName = (m: string) => fmt(`${m}-01`, { month: 'long', year: 'numeric' });
const shift = (m: string, n: number) => {
  const [y, k] = m.split('-').map(Number);
  return new Date(Date.UTC(y, k - 1 + n, 1)).toISOString().slice(0, 7);
};
const daysIn = (m: string) => {
  const [y, k] = m.split('-').map(Number);
  return Array.from({ length: new Date(Date.UTC(y, k, 0)).getUTCDate() }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
};

export function Calendar() {
  const j = useJournal();
  const { write } = useUi();
  const today = isoDate();
  const [day, setDay] = useState(calendarDay || today);
  const [month, setMonth] = useState(day.slice(0, 7));
  const [year, setYear] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const count = new Map<string, number>();
  for (const e of j.entries.values()) if (counts(e)) count.set(e.entryDate, (count.get(e.entryDate) ?? 0) + 1);
  const { rest } = j.streak();
  const days = daysIn(month);
  const total = days.reduce((n, d) => n + (count.get(d) ?? 0), 0);
  const rows = listed(j).filter(([, e]) => e.entryDate === day).reverse();
  const pick = (d: string) => {
    calendarDay = d;
    setDay(d);
    setMonth(d.slice(0, 7));
  };
  const keys = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = addDays(day, step);
    if (next > today) return;
    pick(next);
    setTimeout(() => grid.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus());
  };
  // One tab stop inside the grid, always on a day that is visible.
  const stop = days.includes(day) ? day : days[0];
  const step = year ? 12 : 1;
  const now = today.slice(0, 7);
  const last = year ? month.slice(0, 4) >= today.slice(0, 4) : month >= now;
  const nav = (
    <div className="cal-h">
      <h1>
        <button className="cal-title" aria-expanded={year} aria-label={year ? 'Back to month' : `${monthName(month)}, choose another month`} onClick={() => setYear(!year)}>
          {year ? month.slice(0, 4) : monthName(month)}
        </button>
      </h1>
      <span className="sp" />
      {(month !== now || year) && (
        <button
          className="btn"
          onClick={() => {
            setYear(false);
            pick(today);
          }}
        >
          Today
        </button>
      )}
      <button className="btn icon" aria-label={`Previous ${year ? 'year' : 'month'}`} onClick={() => setMonth(shift(month, -step))}>
        <Ic n="chevron_left" />
      </button>
      <button
        className="btn icon"
        aria-label={`Next ${year ? 'year' : 'month'}`}
        disabled={last}
        onClick={() => setMonth(shift(month, step) > now ? now : shift(month, step))}
      >
        <Ic n="chevron_right" />
      </button>
    </div>
  );
  if (year)
    return (
      <>
        <Header title="Calendar" />
        <div className="page wide cal">
          {nav}
          <div className="year">
            {Array.from({ length: 12 }, (_, i) => {
              const m = `${month.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`;
              const list = daysIn(m);
              const n = list.reduce((k, d) => k + (count.get(d) ?? 0), 0);
              return (
                <button
                  key={m}
                  className="mini"
                  disabled={m > now}
                  aria-label={`${monthName(m)}, ${plural(n, 'journal')}`}
                  onClick={() => {
                    setMonth(m);
                    setYear(false);
                  }}
                >
                  <span className="mini-h">
                    <b>{fmt(`${m}-01`, { month: 'short' })}</b>
                    <span>{n || ''}</span>
                  </span>
                  <span className="mini-g">
                    {Array.from({ length: weekday(list[0]) }, (_, k) => (
                      <i key={`x${k}`} />
                    ))}
                    {list.map((d) => (
                      <i key={d} className={`on${Math.min(count.get(d) ?? 0, 3)}`} />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </>
    );
  return (
    <>
      <Header title="Calendar" />
      <div className="page wide cal">
        <div className="cal-l">
          {nav}
          <p className="sub">{plural(total, 'journal')} this month</p>
          <div className="dow" aria-hidden="true">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x, i) => (
              <span key={i}>{x}</span>
            ))}
          </div>
          <div className="grid" key={month} ref={grid} onKeyDown={keys}>
            {Array.from({ length: weekday(days[0]) }, (_, i) => (
              <span key={`x${i}`} />
            ))}
            {days.map((d) => {
              const n = count.get(d) ?? 0;
              return (
                <button
                  key={d}
                  className={`cell ${n ? 'has' : ''} ${d === today ? 'today' : ''} ${d === day ? 'sel' : ''}`}
                  disabled={d > today}
                  tabIndex={d === stop ? 0 : -1}
                  aria-pressed={d === day}
                  aria-label={`${longDate(d)}, ${n ? plural(n, 'entry', 'entries') : rest.has(d) ? 'rest day' : 'no entries'}`}
                  onClick={() => pick(d)}
                >
                  <span className="num">{Number(d.slice(8))}</span>
                  <span className="mark" style={{ '--i': Number(d.slice(8)) } as React.CSSProperties}>{n > 0 && <Leaves n={n} />}</span>
                  {n ? <span className="cnt">{n}</span> : rest.has(d) ? <span className="rest">rest</span> : null}
                </button>
              );
            })}
          </div>
        </div>
        <aside className="dayp" aria-live="polite">
          <div className="swap" key={day}>
          <h2>{relDate(day)}</h2>
          <p className="sub">{rows.length ? plural(rows.length, 'journal') : 'No journals'}</p>
          <div className="dayp-new">
            <button className="btn pri" onClick={() => write(day)}>
              <Ic n="add" />
              New journal
            </button>
            <Captures date={day} />
          </div>
          {rows.map((r) => (
            <EntryRow key={r[0]} row={r} />
          ))}
          {!rows.length && <p className="hint">{day === today ? 'Today is still open.' : 'You can still add something for this day.'}</p>}
          </div>
        </aside>
      </div>
    </>
  );
}

export function Search() {
  const j = useJournal();
  const { go } = useUi();
  const [q, setQ] = useState('');
  const text = q.trim().toLowerCase();
  // Everything searchable stays in memory. Nothing is sent anywhere.
  const index = useMemo(
    () =>
      listed(j).map((r) => ({
        r,
        text: [
          r[1].heading,
          r[1].body,
          ...stickerNames(r[1].stickers),
          ...r[1].collectionIds.map((c) => j.collections.get(c)?.name),
          ...r[1].media.flatMap((m) => [m.caption, m.transcript?.text]),
        ]
          .join('\n')
          .toLowerCase(),
      })),
    [j.version],
  );
  const hits = text ? index.filter((x) => x.text.includes(text)).map((x) => x.r) : [];
  return (
    <>
      <Header title="Search" />
      <div className="page">
        <label className="lab" htmlFor="q">
          Search your journals
        </label>
        <div className="field">
          <Ic n="search" />
          <input id="q" type="search" autoFocus autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {!text ? (
          <>
            <p className="sub">Titles, text, captions and voice transcripts.</p>
            <div className="chips">
              {[...j.collections].map(([id, c]) => (
                <button key={id} className="chip" onClick={() => go({ v: 'collection', id })}>
                  {c.name}
                </button>
              ))}
            </div>
          </>
        ) : hits.length ? (
          <>
            <p className="sub" role="status">
              {plural(hits.length, 'match', 'matches')}
            </p>
            <DayList rows={hits} find={text} />
          </>
        ) : (
          <Empty title="No matches">Try a shorter word, or a collection name.</Empty>
        )}
      </div>
    </>
  );
}

export function StreakPage() {
  const j = useJournal();
  const { write, dialog } = useUi();
  const s = j.streak();
  return (
    <>
      <Header title="Streak" />
      <div className="page wide stp">
        <div className="st-art">
          <Plant streak={s.current} />
        </div>
        <div className="st-b">
          <h1>
            <DaysInARow n={s.current} />
          </h1>
          <p className="lead">{!s.current && s.best ? `Fresh start. Your best is ${plural(s.best, 'day')}.` : plantHint(s.current)}</p>
          {s.current > 0 && <Track day={plantDay(s.current)} />}
          <dl className="facts">
            <div>
              <dt>Current plant</dt>
              <dd>{plantDay(s.current)} / 30 days</dd>
            </div>
            <div>
              <dt>Plants grown</dt>
              <dd>{s.completed}</dd>
            </div>
            <div>
              <dt>Longest streak</dt>
              <dd id="best">{plural(s.best, 'day')}</dd>
            </div>
            <div>
              <dt>Rest day this week</dt>
              <dd>{s.restLeft ? 'Available' : 'Used'}</dd>
            </div>
          </dl>
          <p className="sub">Any entry counts, even one line. Miss a day and your weekly rest day covers it.</p>
          {s.current > 0 && (
            <button className="btn" onClick={() => dialog(<GrowthDialog streak={s.current} />)}>
              Watch my garden grow
            </button>
          )}
          {!s.wroteToday && (
            <button className="btn pri" onClick={() => write()}>
              <Ic n="edit" />
              Write today
            </button>
          )}
        </div>
      </div>
    </>
  );
}

export function CollectionPage({ id }: { id: string }) {
  const j = useJournal();
  const ui = useUi();
  const c = j.collections.get(id);
  if (!c) return <Header title="Collection" back />;
  const rows = listed(j).filter(([, e]) => e.collectionIds.includes(id));
  return (
    <>
      <Header title="Collection" />
      <div className="page">
        <h1>{c.name}</h1>
        <p className="sub">{plural(rows.length, 'journal')}</p>
        <Composer collectionIds={[id]} />
        {rows.length ? <DayList rows={rows} /> : <Empty title={`Nothing in ${c.name} yet`}>Pick this collection while writing and the journal will show up here.</Empty>}
        <div className="acts">
          <button className="btn ghost" onClick={() => ui.dialog(<NameCollection title="Rename collection" start={c.name} onName={(n) => j.renameCollection(id, n)} />)}>
            Rename
          </button>
          <button
            className="btn ghost danger"
            onClick={() =>
              ui.dialog(
                <Confirm
                  title="Remove this collection?"
                  yes="Remove"
                  danger
                  onYes={() => {
                    ui.go({ v: 'home' });
                    j.removeCollection(id);
                  }}
                >
                  Its journals stay. They just won’t be grouped any more.
                </Confirm>,
              )
            }
          >
            Remove
          </button>
        </div>
      </div>
    </>
  );
}

export function NameCollection(p: { title?: string; start?: string; onName: (name: string) => void }) {
  const { dialog } = useUi();
  const [name, setName] = useState(p.start ?? '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    dialog(null);
    p.onName(name.trim());
  };
  return (
    <Dialog title={p.title ?? 'New collection'}>
      <form onSubmit={submit}>
        <label className="lab" htmlFor="nc">
          Name
        </label>
        <div className="field">
          <input id="nc" maxLength={40} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="acts">
          <button type="button" className="btn ghost" onClick={() => dialog(null)}>
            Cancel
          </button>
          <button className="btn pri" disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function Trash() {
  const j = useJournal();
  const { dialog } = useUi();
  const rows = [...j.entries].filter(([, e]) => e.trashedAt).sort((a, b) => b[1].trashedAt! - a[1].trashedAt!);
  return (
    <>
      <Header title="Trash" back />
      <div className="page preferences">
        <h1>Trash</h1>
        <p className="sub">Journals are removed for good after 30 days. </p>
        {rows.map(([id, e]) => (
          <div className="optionRow" key={id}>
            <span>
              <b>{titleOf(e)}</b>
              <small>{longDate(e.entryDate)}</small>
            </span>
            <span className="caps">
              <button className="btn" onClick={() => j.edit(id, { trashedAt: null })}>
                Restore
              </button>
              <button
                className="btn ghost danger"
                onClick={() =>
                  dialog(
                    <Confirm title="Delete for good?" yes="Delete now" danger onYes={() => j.purge(id)}>
                      This can’t be undone. Its photos and recordings go too.
                    </Confirm>,
                  )
                }
              >
                Delete now
              </button>
            </span>
          </div>
        ))}
        {!rows.length && <Empty title="Trash is empty">Deleted journals wait here for 30 days.</Empty>}
      </div>
    </>
  );
}

export function Privacy() {
  return (
    <>
      <Header title="Privacy" />
      <div className="page col">
        <h1>What stays private</h1>
        <p className="lead">Your journal is encrypted before it leaves this device, and your PIN is the key.</p>
        <h2>Encrypted on this device before it is stored</h2>
        <p>Headings, text, captions, transcripts, the dates you choose, collection names, photos, recordings, streaks and searches.</p>
        <h2>Still visible to the service</h2>
        <p>Your account email, when things are saved, how many entries and files you have, and their rough sizes. An entry written today is saved today, so the save time usually gives the date away.</p>
        <h2>How strong is the PIN?</h2>
        <p>It keeps out anyone who picks up your device or gets into your Google account. It is not strong enough to stop someone who has a copy of the database and time to try every number.</p>
        <h2>Good to know</h2>
        <p>Browser extensions with access to this page can read what is on screen. If you turn on transcription, some browsers send live audio to their maker.</p>
      </div>
    </>
  );
}

/** The plant growing, with its tune. Shown at 5 and 30 days, or on request. */
export function GrowthDialog({ streak, celebrate }: { streak: number; celebrate?: boolean }) {
  const { dialog } = useUi();
  const [music, set] = useState(musicOn);
  const [round, setRound] = useState(celebrate ? 1 : 0);
  const d = plantDay(streak);
  const big = d === 30;
  useEffect(() => {
    if (round) playGrowth(big);
    return quiet;
  }, [round]);
  const title = !celebrate ? 'Your plant' : big ? 'Thirty days, fully grown' : `${plural(streak, 'day')} in a row`;
  return (
    <Dialog title={title} center under={celebrate ? <Petals n={big ? 60 : 34} /> : undefined}>
      <div className={`c-art ${round ? 'growing' : ''}`} key={round} style={{ '--grow': `${growthMs(big)}ms` } as React.CSSProperties}>
        <Plant streak={streak} />
      </div>
      <p>
        {plural(streak, 'day')} in a row · Plant day {d} of 30
      </p>
      <p className="sub">{plantHint(streak)}</p>
      <div className="music">
        <button
          className="btn ghost"
          aria-pressed={music}
          onClick={() => {
            setMusic(!music);
            set(!music);
          }}
        >
          {music ? '♫ Music on' : 'Music off'}
        </button>
        <button className="btn ghost" onClick={() => setRound(round + 1)}>
          {round ? '↻ Replay' : 'Watch my garden grow'}
        </button>
      </div>
      <div className="acts">
        <button className="btn pri" onClick={() => dialog(null)}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
