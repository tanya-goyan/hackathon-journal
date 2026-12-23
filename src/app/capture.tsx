/** Adding voice, video and photos: choose, record, review. Follows the mock's dialogs. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PhotoError } from '../data/jpeg';
import { FREE_PLAN, LIMITS_MB, tooBig } from '../data/mediaStore';
import { MAX_SECONDS, Recorder, transcription } from '../data/recorder';
import type { VoiceChoice } from '../domain/entry';
import { VideoIcon } from '../shared/gate';
import { Ic } from './art';
import { Dialog, mmss, useJournal, useUi } from './ui';

export type Kind = 'voice' | 'video' | 'photo';

export const KINDS: Record<Kind, { word: string; action: string; label: string; icon: ReactNode; accept: string; limit: number }> = {
  voice: {
    word: 'audio',
    action: 'Record audio',
    label: 'Voice',
    icon: <Ic n="mic" />,
    accept: 'audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/x-wav,audio/webm,audio/ogg,audio/aac,audio/flac',
    limit: LIMITS_MB.audio,
  },
  video: {
    word: 'video',
    action: 'Record video',
    label: 'Video',
    icon: <VideoIcon />,
    accept: 'video/mp4,video/webm,video/quicktime,video/ogg',
    limit: LIMITS_MB.video,
  },
  photo: {
    word: 'photo',
    action: 'Take a photo',
    label: 'Photo',
    icon: <Ic n="photo_camera" />,
    accept: 'image/jpeg,image/png,image/webp',
    limit: LIMITS_MB.photo,
  },
};

/** Reads a clip's length, and proves this browser can play it. */
function clipLength(file: Blob, tag: 'audio' | 'video'): Promise<number> {
  const el = document.createElement(tag);
  const url = URL.createObjectURL(file);
  return new Promise<number>((ok, no) => {
    const timer = setTimeout(no, 12_000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      clearTimeout(timer);
      if (tag === 'video' && !(el as HTMLVideoElement).videoWidth) no();
      else ok(Number.isFinite(el.duration) ? Math.max(1, Math.round(el.duration)) : 0);
    };
    el.onerror = () => no();
    el.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}

export function AddMedia({ id, kind }: { id: string; kind: Kind }) {
  const j = useJournal();
  const { dialog } = useUi();
  const k = KINDS[kind];
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    setNote('Checking file…');
    try {
      for (const f of list) {
        if (!f.size || tooBig(kind === 'voice' ? 'audio' : kind, f.size)) {
          setBusy(false);
          return setNote(`Choose a ${k.word} file up to ${k.limit} MB.`);
        }
        if (kind === 'photo') await j.addPhoto(id, f);
        else {
          const tag = kind === 'voice' ? 'audio' : 'video';
          await j.addClip(id, tag, f, await clipLength(f, tag));
        }
      }
      dialog(null);
    } catch (e) {
      const full = (e as Error | undefined)?.name === 'QuotaExceededError';
      setNote(full ? 'This device is out of space.' : `Cannot open this file. Try ${{ voice: 'MP3 or WAV', video: 'MP4 or WebM', photo: 'JPEG, PNG or WebP' }[kind]}.`);
      setBusy(false);
    }
    if (file.current) file.current.value = '';
  };

  return (
    <Dialog title={`Add ${k.word}`} className="d-choose">
      <button className="btn pri" onClick={() => dialog(kind === 'photo' ? <Camera id={id} /> : <Studio id={id} kind={kind} />)}>
        {k.icon}
        {k.action}
      </button>
      <button className="btn" disabled={busy} onClick={() => file.current?.click()}>
        Choose {k.word} from device
      </button>
      <input ref={file} type="file" hidden multiple={kind === 'photo'} accept={k.accept} aria-label={`Choose ${k.word}`} onChange={(e) => void pick(e.target.files)} />
      <p className="fine" role="status">
        {note ||
          (kind === 'photo'
            ? `Up to ${k.limit} MB per file. Location and camera details are removed.`
            : `Up to ${k.limit} MB per file. Files keep any details your camera saved in them.`)}
      </p>
      <button className="btn ghost" onClick={() => dialog(null)}>
        Cancel
      </button>
    </Dialog>
  );
}

const refused = (e: unknown, what: string) =>
  (e as Error).name === 'NotAllowedError'
    ? `Access blocked. Allow ${what} access in your browser settings, then try again.`
    : `Device unavailable. Check your ${what} connection or close other apps using it.`;

/** Voice and video recorder. */
function Studio({ id, kind }: { id: string; kind: 'voice' | 'video' }) {
  const ui = useUi();
  const j = useJournal();
  const video = kind === 'video';
  const tag = video ? 'video' : 'audio';
  const [asking, setAsking] = useState(!video && !j.settings.voiceChoice);
  const [mode, setMode] = useState<'none' | 'device' | 'browser' | null>(null);
  const [phase, setPhase] = useState<'waiting' | 'ready' | 'recording' | 'paused' | 'saving' | 'error'>('waiting');
  const [note, setNote] = useState('');
  const [text, setText] = useState('');
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [, tick] = useState(0);
  const stream = useRef<MediaStream | null>(null);
  const rec = useRef<Recorder | null>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const meter = useRef<HTMLCanvasElement>(null);

  const release = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };

  const open = async (face: 'user' | 'environment') => {
    release();
    setPhase('waiting');
    try {
      const s = await Recorder.openDevices(tag, face);
      stream.current = s;
      if (preview.current) preview.current.srcObject = s;
      setFacing(face);
      setPhase('ready');
    } catch (e) {
      setNote(refused(e, video ? 'camera and microphone' : 'microphone'));
      setPhase('error');
    }
  };

  useEffect(() => {
    void transcription().then(setMode);
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => {
      clearInterval(timer);
      // Closed some other way, such as auto-lock. Slices are already saved, so keep what there is.
      const r = rec.current;
      rec.current = null;
      if (r) void r.keep('').catch(() => {});
      else release();
    };
  }, []);
  useEffect(() => {
    if (!asking) void open('user');
  }, [asking]);

  // Level meter, so people can see the microphone works before they start.
  useEffect(() => {
    const s = stream.current;
    const canvas = meter.current;
    if (!s || !canvas || !(phase === 'ready' || phase === 'recording')) return;
    const ctx = new AudioContext();
    const node = ctx.createAnalyser();
    node.fftSize = 1024;
    ctx.createMediaStreamSource(s).connect(node);
    const data = new Uint8Array(node.fftSize);
    const levels = Array<number>(60).fill(0);
    const g = canvas.getContext('2d')!;
    g.fillStyle = getComputedStyle(canvas).color;
    const timer = setInterval(() => {
      node.getByteTimeDomainData(data);
      levels.shift();
      levels.push(Math.min(108, Math.max(...data.map((n) => Math.abs(n - 128))) * 2));
      g.clearRect(0, 0, 720, 110);
      levels.forEach((n, i) => g.fillRect(12 * i + 2, 55 - Math.max(5, n) / 2, 7, Math.max(5, n)));
    }, 60);
    return () => {
      clearInterval(timer);
      void ctx.close();
    };
  }, [phase]);

  const start = async () => {
    if (!stream.current) return;
    const live = !video && j.settings.voiceChoice === 'transcribe' && mode ? mode : 'none';
    const r = await Recorder.start(j, id, tag, stream.current, live);
    r.onText = setText;
    r.onFail = (code) => setNote(code === 'storage-full' ? 'This device is out of space. Stop now to keep what you have.' : 'Part of this recording could not be saved.');
    r.onStop = () => void keep();
    rec.current = r;
    setPhase('recording');
  };
  const keep = async (t = text) => {
    const r = rec.current;
    rec.current = null;
    setPhase('saving');
    if (r) await r.keep(t);
    ui.dialog(null);
  };
  const discard = async () => {
    const r = rec.current;
    rec.current = null;
    if (r) await r.discard();
    else release();
    ui.dialog(null);
  };
  const seconds = rec.current?.seconds ?? 0;
  const full = seconds >= MAX_SECONDS[tag];
  useEffect(() => void (full && keep()), [full]);

  if (asking) {
    const choose = (c: VoiceChoice) => {
      j.setSettings({ voiceChoice: c });
      setAsking(false);
    };
    return (
      <Dialog title="How should voice notes work here?">
        {mode && mode !== 'none' && (
          <>
            <button className="btn pri" onClick={() => choose('transcribe')}>
              Record and transcribe
            </button>
            <p className="fine">
              Your browser turns speech into text.{' '}
              {mode === 'device' ? 'Audio stays on this device.' : 'In this browser, live audio may be sent to its maker.'}
            </p>
          </>
        )}
        <button className="btn" onClick={() => choose('record')}>
          Record only
        </button>
        <p className="fine">Audio stays encrypted. You can type a transcript later.</p>
      </Dialog>
    );
  }

  const state = {
    waiting: video ? 'Allow camera and microphone access to preview.' : 'Allow microphone access to check your level.',
    ready: video ? 'Camera preview · Not recording' : 'Mic check · Not recording',
    recording: 'Recording',
    paused: 'Paused',
    saving: 'Encrypting and saving…',
    error: note,
  }[phase];
  const active = phase === 'recording' || phase === 'paused';
  return (
    <Dialog title={video ? 'Video' : 'Voice note'} className={`studio d-${kind}`} phase={phase} onClose={() => void (active || phase === 'saving' ? undefined : discard())} bare>
      <div className="topline">
        <h2>{video ? 'Video' : 'Voice note'}</h2>
        {phase !== 'saving' && (
          <button className="btn ghost" onClick={() => void discard()}>
            {active ? 'Discard' : 'Cancel'}
          </button>
        )}
      </div>
      {video && phase !== 'error' && (
        <div id="screen">
          <video ref={preview} muted autoPlay playsInline aria-label="Camera preview" />
          {phase === 'ready' && (
            <button className="btn flipLens" onClick={() => void open(facing === 'user' ? 'environment' : 'user')}>
              Flip camera
            </button>
          )}
        </div>
      )}
      <div className="readout">
        <div className="state" role="status">
          {state}
        </div>
        {phase !== 'error' && <div className="clock">{mmss(seconds)}</div>}
        {(phase === 'ready' || phase === 'recording') && <canvas ref={meter} width="720" height="110" aria-label="Microphone level" />}
      </div>
      {active && note && (
        <p className="err" role="alert">
          {note}
        </p>
      )}
      {active && !video && j.settings.voiceChoice === 'transcribe' && mode !== 'none' && (
        <textarea className="txt tr" aria-label="Transcript" rows={3} placeholder="Words appear here as you speak" value={text} onChange={(e) => setText(e.target.value)} />
      )}
      <div className="controls">
        {phase === 'ready' && (
          <button className="btn pri" onClick={() => void start()}>
            Start recording
          </button>
        )}
        {active && (
          <>
            <button
              className="btn"
              onClick={() => {
                rec.current?.toggle();
                setPhase(rec.current?.paused ? 'paused' : 'recording');
              }}
            >
              {phase === 'paused' ? 'Resume' : 'Pause'}
            </button>
            <button className="btn pri" onClick={() => void keep()}>
              Stop and keep
            </button>
          </>
        )}
        {phase === 'error' && (
          <button className="btn pri" onClick={() => void open(facing)}>
            Try again
          </button>
        )}
      </div>
      <p className="fine">
        {video
          ? `Encrypted on this device.${FREE_PLAN ? ` Up to ${MAX_SECONDS.video / 60} minutes.` : ''}`
          : j.settings.voiceChoice === 'transcribe' && mode !== 'none'
            ? mode === 'device'
              ? 'Transcribing on this device'
              : 'Transcribing with your browser’s speech service'
            : 'Record only · No speech service is used'}
        {!video && phase === 'ready' && (
          <button
            className="btn ghost"
            onClick={() => {
              release();
              setAsking(true);
            }}
          >
            Change
          </button>
        )}
      </p>
    </Dialog>
  );
}

function Camera({ id }: { id: string }) {
  const j = useJournal();
  const { dialog } = useUi();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);
  const [facing, setFacing] = useState<'user' | 'environment'>('environment');
  const [note, setNote] = useState('Opening camera…');
  const [failed, setFailed] = useState(false);

  const release = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  const open = async (face: 'user' | 'environment') => {
    release();
    setFailed(false);
    setNote('Opening camera…');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: face }, width: { ideal: 1600 } } });
      stream.current = s;
      if (!video.current) return release();
      video.current.srcObject = s;
      setFacing(face);
      setNote('Camera preview · Microphone off');
    } catch (e) {
      setFailed(true);
      setNote(refused(e, 'camera'));
    }
  };
  useEffect(() => {
    void open('environment');
    return release;
  }, []);
  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);

  const take = async () => {
    const v = video.current;
    if (!v?.videoWidth) return setNote('No camera image. Try again.');
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
    if (!blob) return setNote('No camera image. Try again.');
    release();
    setShot({ blob, url: URL.createObjectURL(blob) });
    setNote('Review your photo');
  };
  const keep = async () => {
    try {
      await j.addPhoto(id, shot!.blob);
      dialog(null);
    } catch (e) {
      setNote(e instanceof PhotoError ? 'This photo can’t be used. Please retake it.' : 'This photo could not be saved on this device.');
    }
  };
  return (
    <Dialog title="Take a photo" className="studio" bare>
      <div className="topline">
        <h2>Take a photo</h2>
        <button className="btn ghost" onClick={() => dialog(null)}>
          Cancel
        </button>
      </div>
      <div id="screen">
        {shot ? <img src={shot.url} alt="Your photo" /> : <video ref={video} hidden={failed} muted autoPlay playsInline aria-label="Camera preview" />}
      </div>
      <p className="sub" role="status">
        {note}
      </p>
      <div className="controls">
        {shot ? (
          <>
            <button
              className="btn"
              onClick={() => {
                setShot(null);
                setTimeout(() => void open(facing));
              }}
            >
              Retake
            </button>
            <button className="btn pri" onClick={() => void keep()}>
              Keep photo
            </button>
          </>
        ) : failed ? (
          <button className="btn pri" onClick={() => void open(facing)}>
            Try again
          </button>
        ) : (
          <>
            <button className="btn" onClick={() => void open(facing === 'user' ? 'environment' : 'user')}>
              Flip camera
            </button>
            <button className="btn pri" onClick={() => void take()}>
              Take photo
            </button>
          </>
        )}
      </div>
    </Dialog>
  );
}
