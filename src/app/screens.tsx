/** Home, calendar, search, streak, collections, Trash and privacy. */
import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { counts } from '../domain/entry';
import { addDays, isoDate, weekday } from '../domain/streak';
import { Ic, Leaves, Plant, plantDay, plantHint, plural } from './art';
import { Confirm, DayList, Dialog, Empty, EntryRow, fmt, Header, listed, longDate, relDate, titleOf, useJournal, useUi } from './ui';

function Composer({ date, collectionIds }: { date?: string; collectionIds?: string[] }) {
  const { write } = useUi();
  return (
    <div className="composer">
      <button className="write" onClick={() => write(date, collectionIds)}>
        <Ic n="edit" />
        <span>Write</span>
      </button>
      <div className="caps">
        <button className="btn take" onClick={() => write(date, collectionIds, 'voice')} aria-label="Add voice">
          <Ic n="mic" />
          <span>Voice</span>
        </button>
        <button className="btn take" onClick={() => write(date, collectionIds, 'photo')} aria-label="Add photo">
          <Ic n="photo_camera" />
          <span>Photo</span>
        </button>
      </div>
    </div>
  );
}

let calendarDay = ''; // Which day the calendar opens on.

export function Home() {
  const j = useJournal();
  const { go } = useUi();
  const rows = listed(j);
  const s = j.streak();
  return (
    <>
      <Header title="Haven" />
      <div className="page wide split">
        <div>
          <h1>{longDate(isoDate())}</h1>
          <Composer />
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
              <p className="sub">Write a line, speak, or add a photo above.</p>
            </section>
          )}
        </div>
        <aside className="aside">
          <button className="plantcard" onClick={() => go({ v: 'streak' })} aria-label="Open streak page">
            <Plant streak={s.current} />
            <b>{plural(s.current, 'day')} in a row</b>
            <span>{plantHint(s.current)}</span>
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
  return (
    <>
      <Header title="Calendar" />
      <div className="page wide cal">
        <div className="cal-l">
          <div className="cal-h">
            <h1>{monthName(month)}</h1>
            <span className="sp" />
            {month !== today.slice(0, 7) && (
              <button className="btn" onClick={() => pick(today)}>
                Today
              </button>
            )}
            <button className="btn icon" aria-label="Previous month" onClick={() => setMonth(shift(month, -1))}>
              <Ic n="chevron_left" />
            </button>
            <button className="btn icon" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(shift(month, 1))}>
              <Ic n="chevron_right" />
            </button>
          </div>
          <p className="sub">{plural(total, 'journal')} this month</p>
          <div className="dow" aria-hidden="true">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => (
              <span key={i}>{x}</span>
            ))}
          </div>
          <div className="grid" ref={grid} onKeyDown={keys}>
            {Array.from({ length: (weekday(days[0]) + 6) % 7 }, (_, i) => (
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
                  <span className="mark">{n > 0 && <Leaves n={n} />}</span>
                  {n ? <span className="cnt">{n}</span> : rest.has(d) ? <span className="rest">rest</span> : null}
                </button>
              );
            })}
          </div>
        </div>
        <aside className="dayp" aria-live="polite">
          <h2>{relDate(day)}</h2>
          <p className="sub">{rows.length ? plural(rows.length, 'journal') : 'No journals'}</p>
          <div className="dayp-new">
            <button className="btn pri" onClick={() => write(day)}>
              <Ic n="add" />
              New journal
            </button>
          </div>
          {rows.map((r) => (
            <EntryRow key={r[0]} row={r} />
          ))}
          {!rows.length && <p className="hint">{day === today ? 'Today is still open.' : 'You can still add something for this day.'}</p>}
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
            <DayList rows={hits} />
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
  const { write } = useUi();
  const s = j.streak();
  return (
    <>
      <Header title="Streak" />
      <div className="page wide stp">
        <div className="st-art">
          <Plant streak={s.current} />
        </div>
        <div className="st-b">
          <h1>{plural(s.current, 'day')} in a row</h1>
          <p className="lead">{!s.current && s.best ? `Fresh start. Your best is ${plural(s.best, 'day')}.` : plantHint(s.current)}</p>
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
        <p className="sub">Journals are removed for good after 30 days. Hidden copies of photos and recordings expire about a week after that.</p>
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
        <p className="lead">Your journal is stored so that we can’t read it. You are still trusting the app code we send you.</p>
        <h2>Encrypted on this device before it is stored</h2>
        <p>Headings, text, captions, transcripts, the dates you choose, collection names, photos, recordings, streaks and searches.</p>
        <h2>Still visible to the service</h2>
        <p>Your account email, when things are saved, how many entries and files you have, and their rough sizes. An entry written today is saved today, so the save time usually gives the date away.</p>
        <h2>Good to know</h2>
        <p>Browser extensions with access to this page can read what is on screen. If you turn on transcription, some browsers send live audio to their maker.</p>
      </div>
    </>
  );
}
