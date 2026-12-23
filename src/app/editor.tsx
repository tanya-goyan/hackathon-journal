/** Entry editor, photo picker, voice recorder and the "Two versions" choice. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PhotoError } from '../data/jpeg';
import { MAX_SECONDS, Recorder, transcription } from '../data/recorder';
import { type Media, type VoiceChoice } from '../domain/entry';
import { isoDate } from '../domain/streak';
import { Ic, Petals, Plant, plantDay, plantHint, plural } from './art';
import { NameCollection } from './screens';
import { Confirm, defaultTitle, Dialog, fmtTime, Header, mmss, photoAlt, titleOf, useJournal, useMedia, useUi } from './ui';

function TextArea(p: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string; autoFocus?: boolean }) {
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
    />
  );
}

function MediaItem({ m, onChange, onRemove }: { m: Media; onChange: (m: Media) => void; onRemove: () => void }) {
  const { url, failed } = useMedia(m);
  const { dialog } = useUi();
  const [adding, setAdding] = useState(false);
  const word = m.kind === 'photo' ? 'photo' : 'recording';
  const remove = (
    <button
      className="btn icon ghost rm"
      aria-label={`Remove ${word}`}
      onClick={() =>
        dialog(
          <Confirm title={`Remove this ${word}?`} yes="Remove" danger onYes={onRemove}>
            Only this entry will change.
          </Confirm>,
        )
      }
    >
      <Ic n="close" />
    </button>
  );
  const waiting = <div className="missing">{failed ? `This ${word} isn’t available right now` : 'Opening…'}</div>;
  if (m.kind === 'photo')
    return (
      <figure className="ph">
        {remove}
        {url ? <img src={url} alt={photoAlt(m)} /> : waiting}
        <input className="cap" aria-label="Photo caption" placeholder="Add a caption" value={m.caption} onChange={(e) => onChange({ ...m, caption: e.target.value })} />
      </figure>
    );
  const t = m.transcript;
  return (
    <div className="au">
      {remove}
      <p className="fine">Recording · {mmss(m.duration ?? 0)}</p>
      {url ? <audio controls src={url} aria-label="Play recording" /> : waiting}
      {t || adding ? (
        <>
          <span className="lab">Transcript</span>
          <TextArea
            className="tr"
            label="Transcript"
            autoFocus={adding}
            value={t?.text ?? ''}
            onChange={(text) => onChange({ ...m, transcript: { lang: t?.lang ?? navigator.language, source: t?.source ?? 'typed', edited: true, text } })}
          />
        </>
      ) : (
        <button className="btn ghost" onClick={() => setAdding(true)}>
          Add transcript
        </button>
      )}
    </div>
  );
}

function RecorderDialog({ id }: { id: string }) {
  const ui = useUi();
  const j = useJournal();
  const [mode, setMode] = useState<'none' | 'device' | 'browser' | null>(null);
  const [rec, setRec] = useState<Recorder | null>(null);
  const [asking, setAsking] = useState(!j.settings.voiceChoice);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [, tick] = useState(0);
  const current = useRef<Recorder | null>(null);

  useEffect(() => {
    void transcription().then(setMode);
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => {
      clearInterval(timer);
      // Closed some other way, such as auto-lock: slices are saved and recovered at next unlock.
      const r = current.current;
      if (r) void r.keep('').catch(() => {});
    };
  }, []);

  const start = async (choice: VoiceChoice) => {
    setAsking(false);
    setError('');
    try {
      const r = await Recorder.start(j, id, choice === 'transcribe' && mode ? mode : 'none');
      r.onText = setText;
      r.onFail = (code) => setError(code === 'storage-full' ? 'This device is out of space. Stop now to keep what you have.' : 'Part of this recording could not be saved.');
      r.onStop = () => void keep();
      current.current = r;
      setRec(r);
    } catch (e) {
      setError((e as Error).name === 'NotAllowedError' ? 'Microphone access is blocked. Allow it in your browser settings, then try again.' : 'No microphone is available.');
    }
  };
  const choose = (c: VoiceChoice) => {
    j.setSettings({ voiceChoice: c });
    void start(c);
  };
  const keep = async (t = text) => {
    const r = current.current;
    current.current = null;
    if (r) await r.keep(t);
    ui.dialog(null);
  };
  const cancel = async () => {
    const r = current.current;
    current.current = null;
    await r?.discard();
    ui.dialog(null);
  };
  const full = !!rec && rec.seconds >= MAX_SECONDS;
  useEffect(() => void (full && keep()), [full]);

  if (asking)
    return (
      <Dialog title="How should voice notes work here?">
        {mode && mode !== 'none' && (
          <button className="btn pri" onClick={() => choose('transcribe')}>
            Record and transcribe
          </button>
        )}
        {mode && mode !== 'none' && (
          <p className="fine">
            Your browser turns speech into text.{' '}
            {mode === 'device' ? 'Audio stays on this device.' : 'In this browser, live audio may be sent to its maker.'}
          </p>
        )}
        <button className="btn" onClick={() => choose('record')}>
          Record only
        </button>
        <p className="fine">Audio stays encrypted. You can type a transcript later.</p>
      </Dialog>
    );
  const live = j.settings.voiceChoice === 'transcribe' && mode !== 'none';
  return (
    <Dialog title="Voice note" onClose={() => void (rec ? undefined : cancel())}>
      <p className="fine">
        {live ? (mode === 'device' ? 'Transcribing on this device' : 'Transcribing with your browser’s speech service') : 'Record only'}
        {!rec && (
          <button className="btn ghost" onClick={() => setAsking(true)}>
            Change
          </button>
        )}
      </p>
      <div role="status" className="sub">
        {rec && !rec.paused && <span className="recdot" />}
        {rec ? (rec.paused ? 'Paused' : 'Recording') : 'Ready'}
      </div>
      <div className="clock">{mmss(rec?.seconds ?? 0)}</div>
      {live && rec && <TextArea className="tr" label="Transcript" placeholder="Words appear here as you speak" value={text} onChange={setText} />}
      <p className="err" role="alert">
        {error}
      </p>
      <div className="acts">
        <button className="btn ghost" onClick={() => void cancel()}>
          {rec ? 'Discard' : 'Cancel'}
        </button>
        {rec ? (
          <>
            <button
              className="btn"
              onClick={() => {
                rec.toggle();
                tick((n) => n + 1);
              }}
            >
              {rec.paused ? 'Resume' : 'Pause'}
            </button>
            <button className="btn pri" onClick={() => void keep()}>
              Stop and keep
            </button>
          </>
        ) : (
          <button className="btn pri" disabled={!mode} onClick={() => void start(j.settings.voiceChoice)}>
            Start recording
          </button>
        )}
      </div>
    </Dialog>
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
    <Dialog title="Collections">
      <div className="folderList">
        {[...j.collections].map(([c, v]) => (
          <label className="sw" key={c}>
            <input type="checkbox" checked={e.collectionIds.includes(c)} onChange={() => toggle(c)} />
            <span className="sw-b" />
            {v.name}
          </label>
        ))}
      </div>
      <button className="btn" onClick={() => dialog(<NameCollection onName={(n) => j.edit(id, { collectionIds: [...e.collectionIds, j.addCollection(n)] })} />)}>
        New collection
      </button>
      <div className="acts">
        <button className="btn pri" onClick={() => dialog(null)}>
          Done
        </button>
      </div>
    </Dialog>
  );
}

function Celebrate({ streak }: { streak: number }) {
  const { dialog } = useUi();
  const d = plantDay(streak);
  return (
    <Dialog title={d >= 30 ? 'Thirty days, fully grown' : `${plural(streak, 'day')} in a row`} center under={<Petals n={d >= 30 ? 60 : 34} />}>
      <div className="c-art">
        <Plant streak={streak} />
      </div>
      <p>{plantHint(streak)}</p>
      <div className="acts">
        <button className="btn pri" onClick={() => dialog(null)}>
          Carry on
        </button>
      </div>
    </Dialog>
  );
}

function TwoVersions({ id }: { id: string }) {
  const j = useJournal();
  const { go } = useUi();
  const e = j.entries.get(id)!;
  const other = j.entries.get(e.conflictOf!);
  const leave = (to: string) => go({ v: 'editor', id: to });
  return (
    <div className="note col" role="region" aria-label="Two versions">
      <b>Two versions of this entry</b>
      <p>It was changed on two devices at once. This is the version from the device that saved later. To merge by hand, edit one and keep it.</p>
      {other && <div className="note"><b>The other version</b><p className="ex">{other.body}</p></div>}
      <div className="caps">
        {other && (
          <button
            className="btn"
            onClick={() => {
              j.edit(e.conflictOf!, { body: e.body, heading: e.heading });
              j.purge(id);
              leave(e.conflictOf!);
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
              leave(e.conflictOf!);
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

export function Editor({ id, add }: { id: string; add?: 'voice' | 'photo' }) {
  const j = useJournal();
  const ui = useUi();
  const file = useRef<HTMLInputElement>(null);
  const before = useRef(j.streak().current);
  const [note, setNote] = useState('');
  const e = j.entries.get(id);

  useEffect(() => {
    if (add === 'voice') ui.dialog(<RecorderDialog id={id} />);
    if (add === 'photo') file.current?.click();
    const start = before.current;
    return () => {
      // Runs on every way out: Done, Back, the menu or the browser's back button.
      void j.leave(id, start).then((m) => m && ui.dialog(<Celebrate streak={j.streak().current} />));
    };
  }, []);

  if (!e) return <Header title="" back />;

  const pick = async (files: FileList | null) => {
    for (const f of files ?? []) {
      setNote('Adding photo…');
      try {
        await j.addPhoto(id, f);
        setNote('');
      } catch (err) {
        setNote(
          err instanceof PhotoError
            ? 'This photo can’t be opened here. Try a JPEG, PNG or WebP.'
            : 'This photo could not be saved on this device. Your entry is safe.',
        );
      }
    }
    if (file.current) file.current.value = '';
  };
  const setMedia = (m: Media) => j.edit(id, { media: e.media.map((x) => (x.mediaId === m.mediaId ? m : x)) });
  const names = e.collectionIds.flatMap((c) => j.collections.get(c)?.name ?? []);
  const trash = () => {
    j.edit(id, { trashedAt: Date.now() });
    ui.back();
    ui.toast('Moved to Trash', { label: 'Undo', run: () => j.edit(id, { trashedAt: null }) });
  };
  const big = e.body.length > 400_000;
  return (
    <>
      <Header
        title=""
        back
        right={
          <>
            <button className="btn icon ghost" aria-label="Delete journal" onClick={trash}>
              <Ic n="delete" />
            </button>
            <button className="btn pri" onClick={ui.back}>
              Done
            </button>
          </>
        }
      />
      <div className="page ed">
        {e.conflictOf && <TwoVersions id={id} />}
        <input className="ttl" aria-label="Heading" autoComplete="off" placeholder={defaultTitle(e)} value={e.heading} onChange={(x) => j.edit(id, { heading: x.target.value })} />
        <div className="ed-m">
          <span className="chip">
            <input type="date" aria-label="Entry date" max={isoDate()} value={e.entryDate} onChange={(x) => x.target.value && j.edit(id, { entryDate: x.target.value })} />
          </span>
          <span>{fmtTime(e.entryTime)}</span>
          <button className="chip" onClick={() => ui.dialog(<PickCollections id={id} />)}>
            {names.length ? names.join(', ') : 'Add to collection'}
          </button>
        </div>
        <div className="blocks">
          <TextArea label="Journal text" placeholder="Start anywhere" autoFocus={!add} value={e.body} onChange={(body) => j.edit(id, { body })} />
        </div>
        {big && <p className="note">This entry is getting very long. Start a new one soon, or it may be too big to save.</p>}
        <p className="fine" role="status">
          {note}
        </p>
        <div className="media">
          {e.media.map((m) => (
            <MediaItem key={m.mediaId} m={m} onChange={setMedia} onRemove={() => j.edit(id, { media: e.media.filter((x) => x.mediaId !== m.mediaId) })} />
          ))}
        </div>
      </div>
      <div className="tools">
        <button className="btn" aria-label="Add voice" onClick={() => ui.dialog(<RecorderDialog id={id} />)}>
          <Ic n="mic" />
          <span>Voice</span>
        </button>
        <button className="btn" aria-label="Add photo" onClick={() => file.current?.click()}>
          <Ic n="photo_camera" />
          <span>Photo</span>
        </button>
        <input ref={file} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" aria-label={`Photo for ${titleOf(e)}`} onChange={(x) => void pick(x.target.files)} />
      </div>
    </>
  );
}
