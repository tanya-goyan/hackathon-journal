/** Stickers and smileys for the written page. Only the sticker's id is saved, inside the encrypted entry. */
import type { ReactNode, RefObject } from 'react';
import { Dialog, useJournal, useUi } from './ui';

const ink = '#2b2a33';
const face = (x: number, y: number, r: number, fill: string, mood: 'happy' | 'sleepy' | 'sad') => (
  <g transform={`translate(${x} ${y})`} stroke={ink} strokeWidth="2.2" strokeLinecap="round" fill="none">
    <circle r={r} fill={fill} stroke="none" />
    {mood === 'sleepy' ? <path d="M-8 -2q3 3 6 0M2 -2q3 3 6 0" /> : <path d="M-5 -4v3M5 -4v3" />}
    <path d={mood === 'sad' ? 'M-5 7q5 -5 10 0' : 'M-5 4q5 6 10 0'} />
  </g>
);
const words = (lines: string[], y: number, size = 17, fill = ink) =>
  lines.map((l, i) => (
    <text key={i} x="70" y={y + i * (size + 1)} textAnchor="middle" fontSize={size} fontWeight="700" fill={fill} letterSpacing="-.3">
      {l}
    </text>
  ));

/** Never rename an id: saved entries point to it. */
export const STICKERS: Record<string, { name: string; bg: string; art: ReactNode }> = {
  'good-day': {
    name: 'It was a good day',
    bg: '#ffd977',
    art: (
      <>
        <g stroke="#f29b38" strokeWidth="4" strokeLinecap="round">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <path key={a} d="M0 -20v-6" transform={`translate(70 36) rotate(${a})`} />
          ))}
        </g>
        {face(70, 36, 16, '#f9b64d', 'happy')}
        {words(['It was a', 'good day'], 78, 15)}
      </>
    ),
  },
  work: {
    name: 'Work work work',
    bg: '#a9c8f5',
    art: (
      <>
        {words(['work'], 38, 18, '#6f93cb')}
        {words(['work'], 62, 24, '#41669f')}
        {words(['WORK'], 92, 31, '#1f3f73')}
      </>
    ),
  },
  win: {
    name: 'Small win!',
    bg: '#bfe5c5',
    art: (
      <>
        <path d="M70 14l9 18 20 3-15 14 4 20-18-10-18 10 4-20-15-14 20-3Z" fill="#f6b93f" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
        {words(['Small win!'], 91, 19)}
      </>
    ),
  },
  coffee: {
    name: 'But first, coffee',
    bg: '#ecd3b8',
    art: (
      <>
        <path d="M58 24q-5-6 0-11M70 24q-5-6 0-11M82 24q-5-6 0-11" stroke="#a87a55" strokeWidth="3" fill="none" strokeLinecap="round" />
        <path d="M92 36h7a8 8 0 0 1 0 17h-8" stroke="#8a5a3a" strokeWidth="5" fill="none" />
        <path d="M46 30h48v18a14 14 0 0 1-14 14H60a14 14 0 0 1-14-14Z" fill="#8a5a3a" />
        {words(['But first,', 'coffee'], 78, 14.5)}
      </>
    ),
  },
  cosy: {
    name: 'Cosy day in',
    bg: '#f4b8a5',
    art: (
      <>
        <path d="M40 40L70 14l30 26" stroke="#8d4636" strokeWidth="6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M48 38v26h44V38L70 20Z" fill="#fff3e6" />
        <path d="M70 57c-11-7-12-15-6-17 3-1 5 1 6 4 1-3 3-5 6-4 6 2 5 10-6 17Z" fill="#e0645a" />
        {words(['Cosy day in'], 91, 17)}
      </>
    ),
  },
  rainy: {
    name: 'Rainy mood',
    bg: '#c2d3dc',
    art: (
      <>
        <path d="M46 50a13 13 0 0 1 2-26 19 19 0 0 1 36-3 15 15 0 0 1 8 29Z" fill="#fff" />
        <path d="M54 57l-3 9M70 57l-3 9M86 57l-3 9" stroke="#4d86b5" strokeWidth="4" strokeLinecap="round" />
        {words(['Rainy mood'], 91, 17)}
      </>
    ),
  },
  proud: {
    name: 'So proud',
    bg: '#d9c4f2',
    art: (
      <>
        <path d="M58 40l-7 26 12-5 7 9 7-9 12 5-7-26Z" fill="#7d57b8" />
        <circle cx="70" cy="33" r="20" fill="#f6b93f" stroke="#fff" strokeWidth="3" />
        <path d="M61 33l6 7 12-13" stroke="#fff" strokeWidth="4.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {words(['So proud'], 92, 19)}
      </>
    ),
  },
  hug: {
    name: 'Need a hug',
    bg: '#f7c4d3',
    art: (
      <>
        {face(70, 38, 22, '#fff0dc', 'sad')}
        <path d="M40 62c-9-6-10-13-5-15 3-1 4 1 5 3 1-2 3-4 5-3 5 2 4 9-5 15ZM102 30c-8-5-9-11-4-13 2-1 4 1 4 3 1-2 3-4 5-3 4 2 3 8-5 13Z" fill="#e0645a" />
        {words(['Need a hug'], 91, 17)}
      </>
    ),
  },
  tired: {
    name: 'Tired but happy',
    bg: '#b9bfe8',
    art: (
      <>
        {face(66, 38, 20, '#ffe3a3', 'sleepy')}
        <text x="90" y="30" fontSize="15" fontWeight="700" fill="#4a4f91">z</text>
        <text x="99" y="20" fontSize="11" fontWeight="700" fill="#4a4f91">z</text>
        {words(['Tired but', 'happy'], 77, 14.5)}
      </>
    ),
  },
  movie: {
    name: 'Movie night',
    bg: '#f3a39b',
    art: (
      <>
        <g fill="#fff6d8">
          <circle cx="56" cy="28" r="8" />
          <circle cx="70" cy="22" r="9" />
          <circle cx="84" cy="28" r="8" />
        </g>
        <path d="M46 32h48l-6 36H52Z" fill="#fff" />
        <path d="M54 32h9l2 36h-9ZM77 32h9l-2 36h-9Z" fill="#d9483f" />
        {words(['Movie night'], 92, 17)}
      </>
    ),
  },
  grateful: {
    name: 'Grateful',
    bg: '#cfe3d4',
    art: (
      <>
        <path d="M70 48v22M70 62q-13 1-15-9 13-1 15 9M70 66q13 1 15-9-13-1-15 9" stroke="#3f8a63" strokeWidth="3" fill="#6fb48e" />
        <g transform="translate(70 34)">
          {[0, 72, 144, 216, 288].map((a) => (
            <ellipse key={a} cy="-10" rx="7.4" ry="11" transform={`rotate(${a})`} fill="#e58ea3" />
          ))}
          <circle r="5.4" fill="#f6c453" />
        </g>
        {words(['Grateful'], 91, 19)}
      </>
    ),
  },
  fresh: {
    name: 'Fresh start',
    bg: '#dcecb0',
    art: (
      <>
        <path d="M70 66V40M70 46C52 46 47 34 48 24c14 0 22 7 22 22ZM70 40c0-14 8-20 22-20 1 11-5 20-22 20Z" stroke="#4d8b3d" strokeWidth="3" fill="#83bd63" strokeLinejoin="round" />
        <path d="M48 66h44" stroke="#8a6a45" strokeWidth="6" strokeLinecap="round" />
        {words(['Fresh start'], 91, 18)}
      </>
    ),
  },
};

export const stickerNames = (ids: string[] = []) => ids.flatMap((s) => STICKERS[s]?.name ?? []);

export function Sticker({ id }: { id: string }) {
  const s = STICKERS[id];
  return s ? (
    <svg viewBox="0 0 140 112" className="sticker" role="img" aria-label={s.name}>
      <rect x="4" y="4" width="132" height="104" rx="30" fill={s.bg} stroke="#fff" strokeWidth="6" />
      {s.art}
    </svg>
  ) : null;
}

const SMILEYS = [
  ...['😀', '😄', '😊', '🥰', '😍', '😎', '🤩', '🥳', '😂', '🤣', '😅', '🙂', '😉', '😌', '😋', '🤗'],
  ...['🤔', '🙄', '😴', '🥱', '😐', '😬', '😢', '😭', '😤', '😡', '🤯', '😱', '🥺', '🤒', '🤧', '😇'],
  ...['❤️', '💛', '💚', '💔', '✨', '🔥', '🎉', '🙏', '👏', '💪', '👍', '🌸', '🌧️', '☀️', '🌙', '☕'],
];

/** Stickers sit on the page. Smileys go into the text where the cursor was. */
export function StickerPicker({ id, caret }: { id: string; caret: RefObject<number | null> }) {
  const j = useJournal();
  const { dialog } = useUi();
  const e = j.entries.get(id);
  if (!e) return null;
  const on = e.stickers ?? [];
  const smile = (s: string) => {
    const at = Math.min(caret.current ?? e.body.length, e.body.length);
    caret.current = at + s.length;
    j.edit(id, { body: e.body.slice(0, at) + s + e.body.slice(at) });
  };
  return (
    <Dialog title="Stickers and smileys" className="d-stickers">
      <div className="stickerGrid" role="group" aria-label="Stickers">
        {Object.entries(STICKERS).map(([k, s]) => (
          <button key={k} aria-pressed={on.includes(k)} aria-label={s.name} onClick={() => j.edit(id, { stickers: on.includes(k) ? on.filter((x) => x !== k) : [...on, k] })}>
            <Sticker id={k} />
          </button>
        ))}
      </div>
      <div className="smileys" role="group" aria-label="Smileys">
        {SMILEYS.map((s) => (
          <button key={s} onClick={() => smile(s)} aria-label={`Add ${s}`}>
            {s}
          </button>
        ))}
      </div>
      <div className="acts">
        <button className="btn pri" onClick={() => dialog(null)}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
