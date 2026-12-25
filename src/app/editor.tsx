/** Entry editor, collections and the "Two versions" choice. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Entry, Media } from '../domain/entry';
import { isoDate } from '../domain/streak';
import { FolderIcon, MoreIcon, SmileIcon, TurnIcon } from '../shared/gate';
import { Ic } from './art';
import { AddMedia, KINDS, type Kind } from './capture';
import { Sticker, StickerPicker, STICKERS } from './stickers';
import { GrowthDialog, NameCollection } from './screens';
import { Confirm, defaultTitle, Dialog, fmtTime, Header, mmss, photoAlt, relDate, useJournal, useMedia, useUi } from './ui';

function TextArea(p: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string; autoFocus?: boolean; onCaret?: (at: number) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = ref.current!;
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight}px`;
  }, [p.value]);
  return (
    <textarea
      ref={ref}
      className={`txt ${p.className ?? ''}`}
      rows={1}
      aria-label={p.label}
      placeholder={p.placeholder}
      autoFocus={p.autoFocus}
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
      onSelect={(e) => p.onCaret?.(e.currentTarget.selectionStart)}
    />
  );
}

function MediaItem({ m, onChange, onRemove }: { m: Media; onChange: (m: Media, field: string) => void; onRemove: () => void }) {
  const { url, failed } = useMedia(m);
  const { dialog } = useUi();
  const [adding, setAdding] = useState(false);
  const word = { photo: 'photo', audio: 'recording', video: 'video' }[m.kind];
  const remove = (
    <button
      className="btn icon ghost rm"
      aria-label={`Remove ${word}`}
      onClick={() =>
        dialog(
          <Confirm title={`Remove this ${word}?`} yes="Remove" no="Keep it" onYes={onRemove}>
            Only this journal entry will change. You can undo the removal in the editor.
          </Confirm>,
        )
      }
    >
      <Ic n="close" />
    </button>
  );
  const caption = (
    <input
      className="cap"
      aria-label={m.kind === 'photo' ? 'Photo caption' : 'Clip caption'}
      placeholder="Add a caption"
      value={m.caption}
      onChange={(e) => onChange({ ...m, caption: e.target.value }, `cap${m.mediaId}`)}
    />
  );
  const waiting = <div className="missing">{failed ? `This ${word} isn’t available right now` : 'Opening…'}</div>;
  if (m.kind === 'photo')
    return (
      <figure className="ph">
        {remove}
        {url ? <img src={url} alt={photoAlt(m)} /> : waiting}
        {caption}
      </figure>
    );
  const t = m.transcript;
  return (
    <section className="clip">
      <div className="cliphead">
        <span>
          {m.kind === 'video' ? 'Video' : 'Voice note'} · {mmss(m.duration ?? 0)}
        </span>
        {remove}
      </div>
      {!url ? waiting : m.kind === 'video' ? <video controls playsInline preload="metadata" src={url} aria-label="Play video" /> : <audio controls src={url} aria-label="Play recording" />}
      {caption}
      {m.kind === 'audio' &&
        (t || adding ? (
          <TextArea
            className="tr"
            label="Transcript"
            placeholder="Transcript"
            autoFocus={adding}
            value={t?.text ?? ''}
            onChange={(text) =>
              onChange({ ...m, transcript: { lang: t?.lang ?? navigator.language, source: t?.source ?? 'typed', edited: true, text } }, `tr${m.mediaId}`)
            }
          />
        ) : (
          <button className="btn ghost" onClick={() => setAdding(true)}>
            Add transcript
          </button>
        ))}
    </section>
  );
}

function PickCollections({ id }: { id: string }) {
  const j = useJournal();
  const { dialog } = useUi();
  const e = j.entries.get(id);
  if (!e) return null;
  const toggle = (c: string) =>
    j.edit(id, { collectionIds: e.collectionIds.includes(c) ? e.collectionIds.filter((x) => x !== c) : [...e.collectionIds, c] });
  return (
    <Dialog title={e.collectionIds.length ? 'Change collection' : 'Add to collection'} className="d-folder">
      <button className="btn" onClick={() => dialog(<NameCollection onName={(n) => j.edit(id, { collectionIds: [...e.collectionIds, j.addCollection(n)] })} />)}>
        ＋ New collection
      </button>
      <div className="folderList">
        {[...j.collections].map(([c, v]) => (
          <label className="sw" key={c}>
            <input type="checkbox" checked={e.collectionIds.includes(c)} onChange={() => toggle(c)} />
            <span className="sw-b" />
            {v.name}
          </label>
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

function TwoVersions({ id }: { id: string }) {
  const j = useJournal();
  const { go } = useUi();
  const e = j.entries.get(id)!;
  const otherId = e.conflictOf!;
  const other = j.entries.get(otherId);
  return (
    <div className="note col" role="region" aria-label="Two versions">
      <b>Two versions of this entry</b>
      <p>It was changed on two devices at once. This is the version from the device that saved later. To merge by hand, edit one and keep it.</p>
      {other && (
        <div>
          <b>The other version</b>
          <p className="ex">{other.body}</p>
        </div>
      )}
      <div className="caps">
        {other && (
          <button
            className="btn"
            onClick={() => {
              j.edit(otherId, { body: e.body, heading: e.heading });
              j.purge(id);
              go({ v: 'editor', id: otherId });
            }}
          >
            Keep this one
          </button>
        )}
        {other && (
          <button
            className="btn"
            onClick={() => {
              j.purge(id);
              go({ v: 'editor', id: otherId });
            }}
          >
            Keep the other
          </button>
        )}
        <button className="btn" onClick={() => j.edit(id, { conflictOf: null })}>
          Keep both
        </button>
      </div>
    </div>
  );
}

type Snapshot = Pick<Entry, 'heading' | 'body' | 'collectionIds' | 'media' | 'stickers' | 'entryDate'>;
const snap = (e: Entry): Snapshot => ({ heading: e.heading, body: e.body, collectionIds: e.collectionIds, media: e.media, stickers: e.stickers, entryDate: e.entryDate });
const same = (a: Snapshot, b: Snapshot) => JSON.stringify(a) === JSON.stringify(b);

/** Undo and redo for the whole entry: text, date, collections, photos and clips. */
function useHistory(id: string) {
  const j = useJournal();
  const undo = useRef<Snapshot[]>([]);
  const redo = useRef<Snapshot[]>([]);
  const last = useRef<Snapshot | null>(null);
  const typing = useRef({ field: '', at: 0 });
  const field = useRef('');
  const e = j.entries.get(id);
  const now = e && snap(e);
  // Watch the entry itself, so changes made in dialogs are undoable too.
  if (now && !last.current) last.current = now;
  if (now && last.current && !same(now, last.current)) {
    const t = Date.now();
    const together = field.current && field.current === typing.current.field && t - typing.current.at < 850;
    if (!together) {
      undo.current.push(last.current);
      if (undo.current.length > 100) undo.current.shift();
      redo.current = [];
    }
    typing.current = { field: field.current, at: t };
    field.current = '';
    last.current = now;
  }
  const travel = (from: Snapshot[], to: Snapshot[]) => {
    const s = from.pop();
    if (!s || !now) return;
    to.push(now);
    last.current = s;
    typing.current = { field: '', at: 0 };
    j.edit(id, s);
  };
  return {
    /** Edits one field, joining quick typing into a single step. */
    type: (f: string, patch: Partial<Entry>) => {
      field.current = f;
      j.edit(id, patch);
    },
    undo: () => travel(undo.current, redo.current),
    redo: () => travel(redo.current, undo.current),
    canUndo: undo.current.length > 0,
    canRedo: redo.current.length > 0,
  };
}

export function Editor({ id, add }: { id: string; add?: Kind }) {
  const j = useJournal();
  const ui = useUi();
  const before = useRef(j.streak().current);
  const page = useRef<HTMLDivElement>(null);
  const caret = useRef<number | null>(null);
  const h = useHistory(id);
  const travel = useRef(h);
  travel.current = h;
  const e = j.entries.get(id);

  useEffect(() => {
    if (add) ui.dialog(<AddMedia id={id} kind={add} />);
    // The browser's own undo can't see photos or other fields, so use ours for both.
    const el = page.current;
    const native = (ev: InputEvent) => {
      if (ev.inputType !== 'historyUndo' && ev.inputType !== 'historyRedo') return;
      ev.preventDefault();
      travel.current[ev.inputType === 'historyUndo' ? 'undo' : 'redo']();
    };
    const keys = (ev: KeyboardEvent) => {
      if (!(ev.metaKey || ev.ctrlKey) || ev.key.toLowerCase() !== 'z') return;
      ev.preventDefault();
      travel.current[ev.shiftKey ? 'redo' : 'undo']();
    };
    el?.addEventListener('beforeinput', native as EventListener);
    el?.addEventListener('keydown', keys);
    const start = before.current;
    return () => {
      el?.removeEventListener('beforeinput', native as EventListener);
      el?.removeEventListener('keydown', keys);
      // Runs on every way out: Done, Back, the menu or the browser's back button.
      void j.leave(id, start).then((m) => m && ui.dialog(<GrowthDialog streak={j.streak().current} celebrate />));
    };
  }, []);

  if (!e) return <Header title="" back />;

  const names = e.collectionIds.flatMap((c) => j.collections.get(c)?.name ?? []);
  const trash = () => {
    j.edit(id, { trashedAt: Date.now() });
    ui.back();
    ui.toast('Entry deleted', { label: 'Undo', run: () => j.edit(id, { trashedAt: null }) });
  };
  const more = () =>
    ui.dialog(
      <Dialog title="Entry options">
        <button
          className="btn ghost danger"
          onClick={() =>
            ui.dialog(
              <Confirm title="Delete this entry?" yes="Delete" no="Keep it" onYes={trash}>
                It moves to Trash with its photos and recordings, and is removed for good after 30 days.
              </Confirm>,
            )
          }
        >
          <Ic n="delete" />
          Delete entry
        </button>
        <button className="btn" onClick={() => ui.dialog(null)}>
          Cancel
        </button>
      </Dialog>,
    );
  return (
    <>
      <Header
        title=""
        back
        right={
          <>
            <span className="edits">
              <button className="btn ghost" aria-label="Undo" disabled={!h.canUndo} onClick={h.undo}>
                <TurnIcon />
                <span>Undo</span>
              </button>
              <button className="btn ghost" aria-label="Redo" disabled={!h.canRedo} onClick={h.redo}>
                <TurnIcon redo />
                <span>Redo</span>
              </button>
            </span>
            <button className="btn icon ghost" aria-label="More entry options" onClick={more}>
              <MoreIcon />
            </button>
            <button className="btn pri" onClick={ui.back}>
              Done
            </button>
          </>
        }
      />
      <div className="page ed" ref={page}>
        {e.conflictOf && <TwoVersions id={id} />}
        <input
          className="ttl"
          aria-label="Heading"
          autoComplete="off"
          placeholder={defaultTitle(e)}
          value={e.heading}
          onChange={(x) => h.type('heading', { heading: x.target.value })}
        />
        <div className="ed-m">
          <label className="chip dateChip">
            {relDate(e.entryDate)}
            <input
              type="date"
              aria-label="Entry date"
              max={isoDate()}
              value={e.entryDate}
              onClick={(x) => x.currentTarget.showPicker?.()}
              onChange={(x) => x.target.value && j.edit(id, { entryDate: x.target.value })}
            />
          </label>
          <span>{fmtTime(e.entryTime)}</span>
          <button
            id="folder"
            className="btn ghost"
            aria-label={names.length ? `Change collection: ${names.join(', ')}` : 'Add to collection'}
            onClick={() => ui.dialog(<PickCollections id={id} />)}
          >
            <FolderIcon add={!names.length} />
            {names.length > 0 && <span>{names.join(', ')}</span>}
          </button>
          <span className="saved" role="status">
            {j.saved(id) === 'Saved' && <span className="tick" aria-hidden="true">✓</span>}
            {j.saved(id)}
          </span>
        </div>
        <div className="tools">
          {(['voice', 'video', 'photo'] as const).map((k) => (
            <button key={k} className="btn" aria-label={`Add ${k}`} title={KINDS[k].label} onClick={() => ui.dialog(<AddMedia id={id} kind={k} />)}>
              {KINDS[k].icon}
              <span>{KINDS[k].label}</span>
            </button>
          ))}
          <button className="btn" aria-label="Add sticker" title="Stickers" onClick={() => ui.dialog(<StickerPicker id={id} caret={caret} />)}>
            <SmileIcon />
            <span>Stickers</span>
          </button>
        </div>
        <div className="blocks">
          <TextArea label="Journal text" placeholder="Start anywhere" autoFocus={!add} value={e.body} onChange={(body) => h.type('body', { body })} onCaret={(at) => (caret.current = at)} />
        </div>
        {!!e.stickers?.length && (
          <div className="stickers">
            {e.stickers.map((s) => (
              <button key={s} aria-label={`Remove sticker: ${STICKERS[s]?.name ?? s}`} title="Remove" onClick={() => j.edit(id, { stickers: e.stickers!.filter((x) => x !== s) })}>
                <Sticker id={s} />
              </button>
            ))}
          </div>
        )}
        {e.body.length > 400_000 && <p className="note">This entry is getting very long. Start a new one soon, or it may be too big to save.</p>}
        <div className="media">
          {e.media.map((m) => (
            <MediaItem
              key={m.mediaId}
              m={m}
              onChange={(next, f) => h.type(f, { media: e.media.map((x) => (x.mediaId === m.mediaId ? next : x)) })}
              onRemove={() => j.edit(id, { media: e.media.filter((x) => x.mediaId !== m.mediaId) })}
            />
          ))}
        </div>
      </div>
    </>
  );
}
