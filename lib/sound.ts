// Every sound is synthesized here; there are no audio files.
let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let muted = false;

type Wave = OscillatorType;

/** Must run inside a tap: iOS keeps audio locked until then. */
export function unlockAudio() {
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx = new Ctor();
    out = ctx.createGain();
    out.gain.value = 0.5;
    const limiter = ctx.createDynamicsCompressor();
    out.connect(limiter).connect(ctx.destination);
  }
  if (ctx.state !== 'running') void ctx.resume();
}

export function setMuted(m: boolean) {
  muted = m;
}

function tone(freq: number, at: number, length: number, wave: Wave = 'triangle', volume = 0.5, slideTo?: number) {
  if (!ctx || !out) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + length);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(out);
  osc.start(t);
  osc.stop(t + length + 0.03);
}

const SOUNDS = {
  correct: () => [1047, 1319, 1568].forEach((f, i) => tone(f, i * 0.07, 0.7, 'sine', 0.5)),
  strike: () => {
    tone(150, 0, 0.75, 'sawtooth', 0.5, 118);
    tone(159, 0, 0.75, 'square', 0.28, 122);
  },
  buzz: () => {
    tone(620, 0, 0.1, 'square', 0.35);
    tone(930, 0.09, 0.32, 'square', 0.35);
  },
  flip: () => tone(420, 0, 0.16, 'triangle', 0.4, 640),
  whoosh: () => [392, 523, 659].forEach((f, i) => tone(f, i * 0.09, 0.28, 'triangle', 0.4)),
  steal: () => [330, 311, 294, 277].forEach((f, i) => tone(f, i * 0.16, 0.24, 'sawtooth', 0.24)),
  fastReveal: () => {
    for (let i = 0; i < 9; i++) tone(260 + i * 34, i * 0.075, 0.07, 'square', 0.14);
    [1175, 1568].forEach((f, i) => tone(f, 0.78 + i * 0.08, 0.6, 'sine', 0.5));
  },
  fastZero: () => {
    for (let i = 0; i < 9; i++) tone(260 + i * 34, i * 0.075, 0.07, 'square', 0.14);
    tone(190, 0.78, 0.5, 'sawtooth', 0.35, 130);
  },
  tick: () => tone(1250, 0, 0.05, 'square', 0.16),
  yourTurn: () => [784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.3, 'triangle', 0.5)),
  roundWin: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.42, 'triangle', 0.45)),
  fanfare: () => {
    const notes: [number, number, number][] = [
      [523, 0, 0.16], [523, 0.17, 0.16], [523, 0.34, 0.16], [784, 0.51, 0.5], [698, 1.02, 0.16], [784, 1.19, 0.16], [1047, 1.36, 1.1],
    ];
    for (const [f, at, len] of notes) {
      tone(f, at, len, 'sawtooth', 0.22);
      tone(f * 1.5, at, len, 'triangle', 0.24);
      tone(f / 2, at, len, 'triangle', 0.3);
    }
  },
};
export type Sound = keyof typeof SOUNDS;

export function play(name: Sound) {
  if (!muted && ctx?.state === 'running') SOUNDS[name]();
}

export function vibrate(pattern: number | number[]) {
  if (!muted && typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern);
}
