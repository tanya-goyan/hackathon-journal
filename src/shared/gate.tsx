/** Theme, icons and small pieces shared by /signin and /app. */
import type { ReactNode } from 'react';
import { Motif } from '../app/art';

export type Theme = 'light' | 'dark';
/** Kept in plain storage because it is needed before unlock. */
export const savedTheme = (): Theme =>
  (localStorage.getItem('theme') as Theme | null) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export function Gate(p: { kicker: string; title: string; text?: ReactNode; art?: 'lock' | 'plant' | 'device'; opened?: boolean; children: ReactNode }) {
  return (
    <div className={`gate seedGate ${p.opened ? 'opened' : ''}`}>
      <div className="gate-art">
        <Motif type={p.art ?? 'lock'} />
      </div>
      <div className="gate-b">
        <div className="kicker">{p.kicker}</div>
        <h1>{p.title}</h1>
        {p.text && <p className="intro">{p.text}</p>}
        <div className="flowActions">{p.children}</div>
      </div>
    </div>
  );
}

const stroke = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const GoogleLogo = () => (
  <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);
export const VideoIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} strokeWidth="1.8" aria-hidden="true">
    <rect x="2" y="5" width="13" height="14" rx="3" />
    <path d="M15 10L22 6V18L15 14Z" />
  </svg>
);
export const FolderIcon = ({ add }: { add: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...stroke} strokeWidth="1.7" aria-hidden="true">
    <path d="M2 7V5a1 1 0 0 1 1-1h6l2 3h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7Z" />
    {add && <path d="M9 13.5h6M12 10.5v6" />}
  </svg>
);
export const TurnIcon = ({ redo }: { redo?: boolean }) => (
  <svg width="21" height="21" viewBox="0 0 24 24" {...stroke} strokeWidth="1.8" aria-hidden="true">
    <path transform={redo ? 'translate(24 0) scale(-1 1)' : undefined} d="M9 4L3 10l6 6M3 10h10a7 7 0 0 1 7 7v2" />
  </svg>
);
export const SmileIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} strokeWidth="1.8" aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" />
    <path d="M8 14q4 4.5 8 0M9 9v.6M15 9v.6" />
  </svg>
);
export const MoreIcon = () => (
  <svg width="22" height="22" viewBox="0 0 22 22" fill="currentColor" aria-hidden="true">
    <circle cx="4" cy="11" r="1.9" />
    <circle cx="11" cy="11" r="1.9" />
    <circle cx="18" cy="11" r="1.9" />
  </svg>
);
export const GearIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 2h4l.6 2.6 2 .9 2.3-1.3 2.1 3.6-2 1.8.2 2.4 2.3 1.5-1.6 3.9-2.7-.3-1.6 1.6-.7 3.1H9l-.6-2.8-2-1.2-2.7.3-1.6-4 2.3-1.6V10L2.5 8 4.7 4.5 7 5.6l2.4-1.1Z" />
    <circle cx="12" cy="12" r="3.5" />
  </svg>
);
export const Chevron = () => (
  <svg className="rowChevron" viewBox="0 0 24 24" width="22" height="22" {...stroke} strokeWidth="2" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
);
