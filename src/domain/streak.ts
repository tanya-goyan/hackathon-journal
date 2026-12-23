/** Calendar-date helpers and the streak rules (plan section 13). */

const two = (n: number) => String(n).padStart(2, '0');

/** Local calendar date as YYYY-MM-DD. */
export const isoDate = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const localTime = (d = new Date()) => `${two(d.getHours())}:${two(d.getMinutes())}`;

/** Date arithmetic runs in UTC, so clock changes can never shift a day. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export const mondayOf = (date: string) => addDays(date, -((weekday(date) + 6) % 7));

export interface Streak {
  current: number;
  best: number;
  /** Days covered by the weekly rest day. */
  rest: Set<string>;
  restLeft: boolean;
  wroteToday: boolean;
  /** Full 30-day plants grown so far. */
  completed: number;
}

export function streakOf(dates: Iterable<string>, today: string, storedBest = 0): Streak {
  const days = new Set([...dates].filter((d) => d <= today));
  const out: Streak = {
    current: 0,
    best: storedBest,
    rest: new Set(),
    restLeft: true,
    wroteToday: days.has(today),
    completed: 0,
  };
  if (!days.size) return out;
  let run = 0;
  let restWeek = '';
  for (let d = [...days].sort()[0]; d <= today; d = addDays(d, 1)) {
    if (days.has(d)) {
      run++;
      out.best = Math.max(out.best, run);
      if (run % 30 === 0) out.completed++;
    } else if (d === today) {
      // Today is still open.
    } else if (run > 0) {
      if (restWeek !== mondayOf(d)) {
        restWeek = mondayOf(d);
        out.rest.add(d);
      } else {
        run = 0;
      }
    }
  }
  out.current = run;
  out.restLeft = restWeek !== mondayOf(today);
  return out;
}

/** The milestone crossed by a save, if any. */
export const milestone = (before: number, after: number): 5 | 30 | null =>
  before < 30 && after >= 30 ? 30 : before < 5 && after >= 5 ? 5 : null;
