/** Garden artwork from the mock, as React elements so nothing needs raw HTML. */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

/** Day within the current 30-day plant. */
export const plantDay = (n: number) => (n ? ((n - 1) % 30) + 1 : 0);
export const plural = (n: number, w: string, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

export function plantHint(n: number): string {
  const d = plantDay(n);
  if (!d) return 'Write today to start a plant.';
  if (d === 30) return 'Fully grown. Your next entry day starts a new plant.';
  if (d === 5) return 'Your flower opened. Keep growing to day 30.';
  return d < 5 ? `${plural(5 - d, 'day')} until your flower opens.` : `${plural(30 - d, 'day')} until your plant is fully grown.`;
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let shown = 0;
/** Counts up to a streak. Only when it has changed, so it doesn't repeat on every visit. */
export function DaysInARow({ n }: { n: number }) {
  const [k, setK] = useState(() => (still() || shown === n ? n : 0));
  useEffect(() => {
    shown = n;
    if (k === n) return;
    const t = setTimeout(() => setK(k > n ? n : Math.min(n, k + Math.ceil(n / 12))), 90);
    return () => clearTimeout(t);
  }, [k, n]);
  return <>{plural(k, 'day')} in a row</>;
}

/** The current 30-day plant, one mark per day. */
export function Track({ day }: { day: number }) {
  return (
    <div className="track" role="img" aria-label={`Day ${day} of 30`}>
      {Array.from({ length: 30 }, (_, i) => (
        <i key={i} className={i >= day ? '' : (i + 1) % 5 ? 'leafDay' : 'flowerDay'} style={{ '--i': i } as CSSProperties} />
      ))}
    </div>
  );
}

/** A stem that grows one leaf per day, with a flower every fifth day. */
function PlantShape({ n, w, h }: { n: number; w: number; h: number }) {
  const N = Math.min(n, 30);
  const y0 = h * 0.9;
  const top = y0 - Math.min(1, 0.42 + (N / 30) * 0.58) * h * 0.74;
  const at = (t: number): [number, number] => [w / 2 + Math.sin(t * 3.1) * w * 0.07, y0 + (top - y0) * t];
  const stem = 'M' + Array.from({ length: 24 }, (_, i) => at(i / 23).map((v) => v.toFixed(1)).join(',')).join('L');
  const parts: ReactNode[] = [];
  for (let i = 1; i <= N; i++) {
    const [x, y] = at(Math.min(0.1 + (0.88 * i) / Math.max(N, 4), 1));
    const t = 0.1 + (0.88 * i) / Math.max(N, 4);
    const left = i % 2;
    const l = 42 * (1 - t * 0.35) * (N > 15 ? 0.85 : 1);
    const delay = { '--i': i } as CSSProperties;
    if (i % 5) {
      parts.push(
        <g key={i} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${left ? -28 : 208})`}>
          <path
            className="grow"
            style={delay}
            d={`M0 0C${l * 0.3} ${-l * 0.42} ${l * 0.8} ${-l * 0.34} ${l} 0C${l * 0.75} ${l * 0.2} ${l * 0.3} ${l * 0.22} 0 0Z`}
            fill="var(--accent)"
            fillOpacity={[0.95, 0.7, 0.5, 0.82][i % 4]}
          />
        </g>,
      );
    } else {
      const [fx, fy] = i === N ? at(1) : [x + (left ? 24 : -24), y - 10];
      parts.push(
        <g key={i} className="bloom" style={delay}>
          {i !== N && <path d={`M${x} ${y}L${fx} ${fy}`} stroke="var(--accent)" strokeWidth="2" />}
          <g transform={`translate(${fx} ${fy})`}>
            {[0, 72, 144, 216, 288].map((a) => (
              <ellipse key={a} cx="0" cy="-9" rx="6" ry="9.5" transform={`rotate(${a})`} fill="var(--petal)" />
            ))}
            <circle r="4.2" fill="var(--accent)" />
          </g>
        </g>,
      );
    }
  }
  return (
    <>
      <g className="sway" style={{ '--leaves': N } as CSSProperties}>
        <path className="stem" d={stem} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />
        {parts}
      </g>
      <path d={`M${w * 0.3} ${y0}H${w * 0.7}`} stroke="var(--line)" strokeWidth="2.5" strokeLinecap="round" />
    </>
  );
}

export function Plant({ streak }: { streak: number }) {
  const d = plantDay(streak);
  return (
    <svg viewBox="0 0 260 320" className="art" role="img" aria-label={`Plant progress: ${d} of 30 days`}>
      {d ? (
        <PlantShape n={d} w={260} h={320} />
      ) : (
        <>
          <ellipse cx="130" cy="270" rx="10" ry="6" fill="var(--accent)" />
          <path d="M80 278h100" stroke="var(--line)" />
        </>
      )}
    </svg>
  );
}

/** More leaves means more entries. */
export function Leaves({ n }: { n: number }) {
  return (
    <svg viewBox="0 0 28 18" aria-hidden="true">
      {Array.from({ length: Math.min(n, 4) }, (_, i) => {
        const s = i % 2 ? 1 : -1;
        return (
          <path
            key={i}
            d={`M14 17C${14 + 9 * s} ${15 - i * 1.5} ${14 + 11 * s} ${8 - i * 1.6} ${14 + 8 * s} ${5 - i}C${14 + 2 * s} ${6 - i} 14 11 14 17Z`}
            fill="var(--accent)"
            fillOpacity={1 - i * 0.16}
          />
        );
      })}
    </svg>
  );
}

export function Motif({ type }: { type: 'lock' | 'plant' | 'device' }) {
  const place = { lock: 'translate(113 138) scale(.36)', device: 'translate(93 94) scale(.51)', plant: 'translate(30 4)' }[type];
  return (
    <svg viewBox="0 0 320 320" className="art" aria-hidden="true">
      <circle cx="160" cy="160" r="142" fill="var(--tint)" />
      <circle className="halo" cx="160" cy="160" r="125" fill="none" stroke="var(--accent)" strokeOpacity=".16" strokeDasharray="1 6" strokeWidth="2" />
      {type === 'device' && (
        <rect x="103" y="54" width="114" height="210" rx="20" fill="var(--surface)" stroke="var(--accent)" strokeWidth="3" />
      )}
      {type === 'lock' && (
        <>
          <path className="shackle" d="M114 150v-38a46 46 0 0 1 92 0v38" stroke="var(--accent)" fill="none" strokeWidth="7" />
          <rect x="84" y="129" width="152" height="117" rx="25" fill="var(--surface)" stroke="var(--accent)" strokeWidth="3" />
        </>
      )}
      <g transform={place}>
        <PlantShape n={{ lock: 5, device: 10, plant: 20 }[type]} w={260} h={270} />
      </g>
      {type === 'plant' && <path d="M77 229Q162 208 242 229" stroke="var(--line)" fill="none" />}
      <path
        className="twinkle"
        fill="var(--accent)"
        opacity=".6"
        d="M74 94q0 10 9 10-9 0-9 10 0-10-9-10 9 0 9-10M246 183q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8"
      />
    </svg>
  );
}

export function Petals({ n }: { n: number }) {
  return (
    <div className="confetti" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <svg
          key={i}
          width="16"
          height="20"
          viewBox="-7 -10 14 20"
          style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i * 173) % 1500}ms` }}
        >
          <ellipse rx="6" ry="9.5" fill={i % 4 ? 'var(--petal)' : 'var(--accent)'} />
        </svg>
      ))}
    </div>
  );
}

export const Ic = ({ n }: { n: string }) => (
  <i className="ic" aria-hidden="true">
    {n}
  </i>
);
