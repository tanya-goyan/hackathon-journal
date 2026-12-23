/** Theme and small pieces shared by /signin and /app. */
import type { ReactNode } from 'react';
import { Motif } from '../app/art';

export type Theme = 'light' | 'dark';
/** Kept in plain storage because it is needed before unlock. */
export const savedTheme = (): Theme =>
  (localStorage.getItem('theme') as Theme | null) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export function Gate(p: { kicker: string; title: string; text?: ReactNode; art?: 'lock' | 'plant' | 'device'; children: ReactNode }) {
  return (
    <div className="gate seedGate">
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
