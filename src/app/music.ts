/** The mock's growth tune, made with simple tones. No audio files. */
const KEY = 'growth-music';
let song: AudioContext | null = null;

export const musicOn = () => localStorage.getItem(KEY) !== 'off';
export function setMusic(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
  if (!on) quiet();
}

export function quiet() {
  const old = song;
  song = null;
  if (old && old.state !== 'closed') void old.close().catch(() => {});
}

export const growthMs = (big: boolean) => (big ? 4800 : 3000);

export function playGrowth(big: boolean) {
  quiet();
  if (!musicOn()) return;
  try {
    const ctx = (song = new AudioContext());
    const from = ctx.currentTime + 0.03;
    const note = (hz: number, at: number, volume: number, decay: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      osc.connect(gain).connect(ctx.destination);
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume, at + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
      osc.start(at);
      osc.stop(at + decay + 0.02);
    };
    const melody = big ? [0, 4, 7, 14, 12, 9, 7, 4, 5, 9, 12, 16, 14, 19, 16, 12] : [0, 4, 7, 9, 14, 12];
    melody.forEach((step, i) => {
      const at = from + (i * growthMs(big)) / 1000 / melody.length;
      const hz = 261.626 * 2 ** (step / 12);
      note(hz, at, 0.075, 1.45);
      note(hz * 2, at, 0.013, 0.48);
      if (i % 4 === 0) note(hz / 2, at, 0.034, 2.1);
    });
    setTimeout(() => song === ctx && quiet(), growthMs(big) + 2300);
  } catch {
    // Sound is only decoration.
  }
}
