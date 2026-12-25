/**
 * Face stickers and colours for the camera. The camera picture is drawn to a canvas, which is what
 * people see and what is saved. Faces are found on this device, with files served by Haven itself.
 */
import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import { scriptUrl } from '../shared/scripts';

export interface Shape {
  d: string;
  fill?: string;
  stroke?: string;
  w?: number;
  /** x, y, degrees, scale */
  at?: [number, number, number, number];
}

const oval = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
const flower = (x: number, y: number, s: number, fill = '#e8a5b5'): Shape[] => [
  ...[0, 72, 144, 216, 288].map((a): Shape => ({ d: oval(0, -9, 6.4, 9.6), fill, at: [x, y, a, s] })),
  { d: oval(0, 0, 4.6, 4.6), fill: '#f3cf6b', at: [x, y, 0, s] },
];
const leaf = (x: number, y: number, deg: number): Shape => ({ d: 'M0 0C6 -9 17 -8 22 0C16 5 6 5 0 0Z', fill: '#5da37d', at: [x, y, deg, 1] });
const lens = (x: number): Shape => ({
  d: `M${x + 15} -24h8a15 15 0 0 1 15 15v3a15 15 0 0 1 -15 15h-8a15 15 0 0 1 -15 -15v-3a15 15 0 0 1 15 -15Z`,
  fill: '#7cc7a033',
  stroke: '#1c2b24',
  w: 4,
});

/** Drawn for a face about 102 wide and 126 tall, centred on 0,0. `on` is the point placed on the face. */
export const FACE_STICKERS = {
  cap: {
    name: 'Cap',
    box: '-78 -112 156 100',
    on: ['forehead', 0, -44],
    shapes: [
      { d: 'M-58 -34C-62 -84 -30 -104 0 -104S62 -84 58 -34C30 -46 -30 -46 -58 -34Z', fill: '#2f7d5b' },
      { d: 'M0 -104C-9 -84 -10 -62 -9 -43M0 -104C9 -84 10 -62 9 -43', stroke: '#25664a', w: 2 },
      { d: oval(0, -104, 5, 5), fill: '#7cc7a0' },
      { d: 'M-60 -36C-34 -52 34 -52 60 -36C76 -27 78 -17 66 -18C34 -30 -34 -30 -66 -18C-78 -17 -76 -27 -60 -36Z', fill: '#7cc7a0' },
      ...flower(0, -70, 0.9),
    ],
  },
  glasses: {
    name: 'Glasses',
    box: '-62 -36 124 58',
    on: ['eyes', 0, -8],
    shapes: [
      { d: 'M-56 -10L-43 -8M56 -10L43 -8', stroke: '#1c2b24', w: 4 },
      lens(-43),
      lens(5),
      { d: 'M-5 -9Q0 -14 5 -9', stroke: '#1c2b24', w: 4 },
      { d: 'M-35 -13l8 -7M13 -13l8 -7', stroke: '#ffffffbf', w: 3 },
    ],
  },
  flowers: {
    name: 'Flowers',
    box: '-74 -84 148 66',
    on: ['forehead', 0, -54],
    shapes: [
      leaf(-54, -30, 200),
      leaf(-40, -52, 230),
      leaf(-14, -64, 250),
      leaf(16, -64, -70),
      leaf(42, -52, -45),
      leaf(54, -30, -20),
      ...flower(-52, -36, 1),
      ...flower(-29, -54, 1.15, '#f0c0a0'),
      ...flower(0, -62, 1.4),
      ...flower(29, -54, 1.15, '#f0c0a0'),
      ...flower(52, -36, 1),
    ],
  },
} satisfies Record<string, { name: string; box: string; on: ['forehead' | 'eyes', number, number]; shapes: Shape[] }>;
export type FaceSticker = keyof typeof FACE_STICKERS;

export const LOOKS = {
  warm: { name: 'Warm', css: 'sepia(.28) saturate(1.35) hue-rotate(-8deg)' },
  cool: { name: 'Cool', css: 'saturate(.9) hue-rotate(14deg) brightness(1.04)' },
  soft: { name: 'Soft', css: 'brightness(1.1) contrast(.86) saturate(.9)' },
  bw: { name: 'Black & white', css: 'grayscale(1) contrast(1.08)' },
  vintage: { name: 'Vintage', css: 'sepia(.5) contrast(.92) brightness(1.04)' },
} as const;
export type Look = keyof typeof LOOKS;
/** Some browsers can't draw filters. */
export const LOOKS_WORK = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

const runScript = (path: string) =>
  new Promise<void>((ok, no) => {
    const s = document.createElement('script');
    s.src = scriptUrl(path);
    s.crossOrigin = 'anonymous';
    s.onload = () => ok();
    s.onerror = () => no(new Error('vision-failed'));
    document.head.append(s);
  });

let finder: Promise<FaceLandmarker> | null = null;
/** About 13 MB, so it loads the first time someone picks a sticker. */
function faceFinder(): Promise<FaceLandmarker> {
  finder ??= (async () => {
    const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
    const make = async (delegate: 'GPU' | 'CPU') => {
      // Loaded here because the library's own loader is blocked by Trusted Types. It must run before each start.
      await runScript('/vision/vision_wasm_internal.js');
      return FaceLandmarker.createFromOptions(
        { wasmLoaderPath: '', wasmBinaryPath: '/vision/vision_wasm_internal.wasm' },
        { baseOptions: { modelAssetPath: '/vision/face_landmarker.task', delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true },
      );
    };
    return make('GPU').catch(() => make('CPU'));
  })();
  finder.catch(() => (finder = null));
  return finder;
}
let lastStamp = 0;

interface Pose {
  forehead: [number, number];
  eyes: [number, number];
  angle: number;
  size: number;
}
/** Where a sticker goes, from the face outline: 10 and 152 are top and chin, 234 and 454 the cheeks, 33 and 263 the eyes. */
export function poseOf(p: Pick<NormalizedLandmark, 'x' | 'y'>[], w: number, h: number): Pose {
  const at = (i: number): [number, number] => [p[i].x * w, p[i].y * h];
  const far = (a: number, b: number) => Math.hypot(at(a)[0] - at(b)[0], at(a)[1] - at(b)[1]);
  const [l, r, top, left, right] = [at(33), at(263), at(10), at(234), at(454)];
  const angle = Math.atan2(r[1] - l[1], r[0] - l[0]);
  // When the head turns, the forehead moves further than the head itself. Slide back towards its middle.
  const back = 0.65 * (((left[0] + right[0]) / 2 - top[0]) * Math.cos(angle) + ((left[1] + right[1]) / 2 - top[1]) * Math.sin(angle));
  return {
    forehead: [top[0] + back * Math.cos(angle), top[1] + back * Math.sin(angle)],
    eyes: [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2],
    angle,
    // The width shrinks when the head turns, so the height is used too.
    size: Math.max(far(234, 454) / 102, far(10, 152) / 126),
  };
}
const mix = (a: number, b: number) => a + (b - a) * 0.55;
const blend = (a: Pose, b: Pose): Pose =>
  Math.abs(a.angle - b.angle) > 1
    ? b
    : {
        forehead: [mix(a.forehead[0], b.forehead[0]), mix(a.forehead[1], b.forehead[1])],
        eyes: [mix(a.eyes[0], b.eyes[0]), mix(a.eyes[1], b.eyes[1])],
        angle: mix(a.angle, b.angle),
        size: mix(a.size, b.size),
      };

export type LensState = 'loading' | 'ready' | 'no-face' | 'failed';

export class Lens {
  look: Look | null = null;
  onState: (s: LensState) => void = () => {};
  private sticker: FaceSticker | null = null;
  private face: FaceLandmarker | null = null;
  private raw = document.createElement('canvas');
  private pose: Pose | null = null;
  private seen = 0;
  private state: LensState = 'ready';
  private nextLook = 0;
  private petals: { x: number; at: number; spin: number }[] = [];
  private timer: number;

  constructor(
    private video: HTMLVideoElement,
    private canvas: HTMLCanvasElement,
  ) {
    // A timer, not animation frames, so a recording keeps going when the tab is in the background.
    this.timer = window.setInterval(() => this.draw(), 33);
  }
  stop() {
    clearInterval(this.timer);
  }

  private tell(s: LensState) {
    if (s === this.state) return;
    this.state = s;
    this.onState(s);
  }

  async wear(id: FaceSticker | null) {
    this.sticker = id;
    this.petals = [];
    if (!id) return this.tell('ready');
    if (this.face) return;
    this.tell('loading');
    try {
      this.face = await faceFinder();
      this.seen = performance.now();
    } catch {
      this.sticker = null;
      this.tell('failed');
    }
  }

  private find(w: number, h: number) {
    const now = performance.now();
    if (now < this.nextLook || !this.face) return;
    lastStamp = Math.max(lastStamp + 1, now);
    let r;
    try {
      r = this.face.detectForVideo(this.video, lastStamp);
    } catch {
      // For example, a browser without WebGL. The camera itself keeps working.
      this.sticker = null;
      this.face = null;
      return this.tell('failed');
    }
    // On slow devices, look less often so the picture stays smooth.
    this.nextLook = now + (performance.now() - now) * 1.5;
    const p = r.faceLandmarks[0];
    if (!p) {
      if (now - this.seen > 700) {
        this.pose = null;
        this.tell('no-face');
      }
      return;
    }
    this.seen = now;
    this.tell('ready');
    const pose = poseOf(p, w, h);
    this.pose = this.pose ? blend(this.pose, pose) : pose;
    const smile = r.faceBlendshapes[0]?.categories.filter((c) => c.categoryName.startsWith('mouthSmile')).reduce((n, c) => n + c.score / 2, 0) ?? 0;
    if (this.sticker === 'flowers' && smile > 0.5 && !this.petals.length && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      this.petals = Array.from({ length: 26 }, (_, i) => ({ x: ((i * 37) % 100) / 100, at: now + ((i * 173) % 1500), spin: i }));
  }

  private draw() {
    const { video, canvas, raw } = this;
    const [w, h] = [video.videoWidth, video.videoHeight];
    if (!w || video.readyState < 2) return;
    for (const c of [canvas, raw])
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
    const out = canvas.getContext('2d')!;
    const g = this.look ? raw.getContext('2d')! : out;
    g.drawImage(video, 0, 0, w, h);
    if (this.sticker && this.face) {
      this.find(w, h);
      if (this.pose) this.place(g, this.sticker, this.pose);
      this.fall(g, w, h);
    }
    if (this.look) {
      out.filter = LOOKS[this.look].css;
      out.drawImage(raw, 0, 0);
      out.filter = 'none';
    }
  }

  private place(g: CanvasRenderingContext2D, id: FaceSticker, pose: Pose) {
    const { on, shapes } = FACE_STICKERS[id] as { on: ['forehead' | 'eyes', number, number]; shapes: Shape[] };
    g.save();
    g.translate(...pose[on[0]]);
    g.rotate(pose.angle);
    // Hats go around the hair, so they need a little extra room.
    const size = pose.size * (on[0] === 'forehead' ? 1.12 : 1);
    g.scale(size, size);
    g.translate(-on[1], -on[2]);
    g.lineCap = g.lineJoin = 'round';
    for (const s of shapes) {
      g.save();
      if (s.at) {
        g.translate(s.at[0], s.at[1]);
        g.rotate((s.at[2] * Math.PI) / 180);
        g.scale(s.at[3], s.at[3]);
      }
      const path = new Path2D(s.d);
      if (s.fill) {
        g.fillStyle = s.fill;
        g.fill(path);
      }
      if (s.stroke) {
        g.strokeStyle = s.stroke;
        g.lineWidth = s.w ?? 2;
        g.stroke(path);
      }
      g.restore();
    }
    g.restore();
  }

  private fall(g: CanvasRenderingContext2D, w: number, h: number) {
    const now = performance.now();
    this.petals = this.petals.filter((p) => now - p.at < 2800);
    const r = w / 80;
    for (const p of this.petals) {
      const t = (now - p.at) / 2600;
      if (t < 0) continue;
      g.save();
      g.translate(p.x * w + Math.sin(t * 6 + p.spin) * r * 2, t * (h + 40) - 20);
      g.rotate(t * 5 + p.spin);
      g.fillStyle = p.spin % 4 ? '#e8a5b5' : '#7cc7a0';
      g.beginPath();
      g.ellipse(0, 0, r * 0.65, r, 0, 0, 7);
      g.fill();
      g.restore();
    }
  }
}
