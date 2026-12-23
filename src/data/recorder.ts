/** Voice recording with optional browser transcription (plan section 10.3). The audio always wins. */
import { randomId, type Bytes } from '../crypto/core';
import type { Transcript } from '../domain/entry';
import type { Journal } from './journal';
import { FREE_PLAN } from './mediaStore';

const FORMATS = {
  audio: ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'],
  video: ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'],
};
/** Low enough that a few minutes of video still fits the free plan's file limit. */
const VIDEO_BITS = FREE_PLAN ? 600_000 : 1_500_000;
const SLICE_MS = 3000;
export const MAX_SECONDS = { audio: 60 * 60, video: FREE_PLAN ? 4 * 60 : 15 * 60 };

interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}
type RecognitionClass = (new () => Recognition) & {
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
};
const speech = (): RecognitionClass | undefined => {
  const w = window as unknown as Record<string, RecognitionClass | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

/** Where speech would be processed in this browser. */
export async function transcription(): Promise<'none' | 'device' | 'browser'> {
  const S = speech();
  if (!S) return 'none';
  try {
    if ((await S.available?.({ langs: [navigator.language], processLocally: true })) === 'available') return 'device';
  } catch {
    // Fall through: assume audio may leave the device.
  }
  return 'browser';
}

export class Recorder {
  readonly id = randomId();
  private slices = 1;
  private writes: Promise<unknown> = Promise.resolve();
  private ms = 0;
  private since = 0;
  private recognition: Recognition | null = null;
  private finals = '';
  private source: 'device' | 'browser' = 'browser';
  onText: (text: string) => void = () => {};
  onStop: () => void = () => {};
  onFail: (code: string) => void = () => {};

  private constructor(
    private journal: Journal,
    private stream: MediaStream,
    private media: MediaRecorder,
  ) {}

  /** Asks for the devices. Throws NotAllowedError when refused. */
  static openDevices = (kind: 'audio' | 'video', facing: 'user' | 'environment' = 'user') =>
    navigator.mediaDevices.getUserMedia({
      audio: true,
      video: kind === 'video' && { facingMode: { ideal: facing }, width: { ideal: 960 }, height: { ideal: 540 } },
    });

  static async start(
    journal: Journal,
    entryId: string,
    kind: 'audio' | 'video',
    stream: MediaStream,
    mode: 'none' | 'device' | 'browser',
  ): Promise<Recorder> {
    const mimeType = FORMATS[kind].find((f) => MediaRecorder.isTypeSupported(f));
    const r = new Recorder(
      journal,
      stream,
      new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000, videoBitsPerSecond: kind === 'video' ? VIDEO_BITS : undefined }),
    );
    r.media.ondataavailable = (e) => {
      if (!e.data.size) return;
      const n = r.slices++;
      r.writes = r.writes
        .then(async () => journal.saveSlice(r.id, n, new Uint8Array(await e.data.arrayBuffer()) as Bytes))
        .catch((err) => r.onFail(err?.name === 'QuotaExceededError' ? 'storage-full' : 'local-save-failed'));
    };
    // Unplugged microphone, or the browser took it away: keep what we have.
    for (const t of stream.getTracks()) t.onended = () => r.onStop();
    r.media.onerror = () => r.onStop();
    await journal.startRecording(r.id, { kind, startedAt: Date.now(), mime: r.media.mimeType, entryId });
    r.media.start(SLICE_MS);
    r.since = performance.now();
    if (mode !== 'none') r.listen(mode);
    return r;
  }

  private listen(mode: 'device' | 'browser') {
    const S = speech();
    if (!S) return;
    this.source = mode;
    try {
      const s = (this.recognition = new S());
      s.lang = navigator.language;
      s.continuous = s.interimResults = true;
      if (mode === 'device') s.processLocally = true;
      s.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) this.finals = `${this.finals} ${t.trim()}`.trim();
          else interim += t;
        }
        this.onText(`${this.finals} ${interim}`.trim());
      };
      let failed = false;
      s.onerror = (e) => (failed ||= e.error !== 'no-speech');
      // Browsers stop after silence. Restart while still recording, but not after a real failure.
      s.onend = () => {
        if (!failed && this.recognition === s && this.media.state === 'recording') s.start();
      };
      s.start();
    } catch {
      this.recognition = null; // Recording carries on without a transcript.
    }
  }

  get paused() {
    return this.media.state === 'paused';
  }
  get seconds() {
    return (this.ms + (this.media.state === 'recording' ? performance.now() - this.since : 0)) / 1000;
  }

  toggle() {
    if (this.media.state === 'recording') {
      this.ms += performance.now() - this.since;
      this.media.pause();
      this.recognition?.stop();
    } else {
      this.since = performance.now();
      this.media.resume();
      try {
        this.recognition?.start();
      } catch {
        // Already running.
      }
    }
  }

  /** Stops and saves the last slice, so the take can be kept or discarded. */
  async end() {
    const s = this.recognition;
    this.recognition = null;
    s?.stop();
    if (this.media.state !== 'inactive') {
      this.ms = this.seconds * 1000;
      await new Promise((ok) => {
        this.media.onstop = ok;
        this.media.stop();
      });
    }
    this.stream.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    await this.writes;
  }

  async keep(text: string): Promise<void> {
    const seconds = this.seconds;
    await this.end();
    const transcript: Transcript | undefined = text.trim()
      ? { text: text.trim(), lang: navigator.language, source: this.source, edited: text.trim() !== this.finals }
      : undefined;
    await this.journal.finishRecording(this.id, Math.max(1, Math.round(seconds)), transcript);
  }

  async discard() {
    await this.end();
    await this.journal.discardRecording(this.id);
  }
}
