// Every sound is synthesized here, except the voice that opens the game (public/vamos.mp3).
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
    // iPhones (iOS 16.4+): count as media, so the silent switch doesn't swallow the game. The game has its own mute.
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    out = ctx.createGain();
    out.gain.value = 0.5;
    const limiter = ctx.createDynamicsCompressor();
    out.connect(limiter).connect(ctx.destination);
  }
  if (ctx.state !== 'running') void ctx.resume();
}

/** The shared output, once a tap has unlocked it. */
export const audioOut = () => (ctx?.state === 'running' && out ? { ctx, out } : null);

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

/** A steady note that stops dead, like a buzzer. */
function hold(freq: number, length: number, wave: Wave, volume: number, at = 0) {
  if (!ctx || !out) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.01);
  gain.gain.setValueAtTime(volume, t + length - 0.04);
  gain.gain.linearRampToValueAtTime(0, t + length);
  osc.connect(gain).connect(out);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

const SOUNDS = {
  correct: () => [1047, 1319, 1568].forEach((f, i) => tone(f, i * 0.07, 0.7, 'sine', 0.5)),
  strike: () => {
    // Two clashing notes, high enough for a phone speaker to carry across a room.
    hold(233, 0.8, 'sawtooth', 0.115);
    hold(247, 0.8, 'square', 0.083);
    hold(117, 0.8, 'sawtooth', 0.09);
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
    hold(233, 0.6, 'sawtooth', 0.12, 0.78);
    hold(247, 0.6, 'square', 0.09, 0.78);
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
  if (muted || ctx?.state !== 'running') return;
  lastSound = Date.now();
  SOUNDS[name]();
}
let lastSound = 0;
/** True while a game sound is ringing, so the music can step back. */
export const sounding = () => Date.now() - lastSound < 1000;

let clip: Promise<ArrayBuffer | null> | null = null;
/** Downloads "¡Vamos a jugar!" ahead of time, so it is ready when the game starts. */
export function preloadVamos() {
  clip ??= fetch('/vamos.mp3').then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
  return clip;
}

let announcingUntil = 0;
export const announcing = () => Date.now() < announcingUntil;

/** Says "¡Vamos a jugar!" and resolves when it is over; false if this device couldn't play it. */
export async function sayVamos(): Promise<boolean> {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const bytes = await Promise.race([preloadVamos(), wait(2500).then(() => null)]);
  // The tap that starts the game may be the one that unlocks the sound, which takes a moment.
  for (let i = 0; i < 20 && ctx?.state !== 'running'; i++) await wait(100);
  if (muted) return true;
  if (!bytes) clip = null; // try again next game
  if (!bytes || !ctx || !out || ctx.state !== 'running') return false;
  try {
    const source = ctx.createBufferSource();
    source.buffer = await ctx.decodeAudioData(bytes.slice(0)); // decoding empties what it is given
    source.connect(ctx.destination); // past the volume and limiter of the other sounds, which would hold it down
    source.start();
    const length = source.buffer.duration * 1000;
    announcingUntil = Date.now() + length;
    await wait(length + 150);
    return true;
  } catch {
    return false;
  }
}

export function vibrate(pattern: number | number[]) {
  if (!muted && typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern);
}
