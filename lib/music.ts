// Background music, composed for this game and synthesized live: no recordings, nothing borrowed.
import type { Phase } from './types';

/** show: upbeat, between rounds. think: calm, while people read and answer. tense: against the clock. */
export type Mood = 'show' | 'think' | 'tense';

export function moodFor(phase: Phase): Mood {
  if (phase === 'steal' || phase === 'face' || phase === 'fmPlay') return 'tense';
  if (['lobby', 'intro', 'roundEnd', 'fmPick', 'fmReady', 'over'].includes(phase)) return 'show';
  return 'think';
}

// One entry per bar: bass note, then the chord, as MIDI notes.
const C = [36, 64, 67, 69, 72], Am = [45, 60, 64, 67, 69], Dm = [38, 62, 65, 69, 72], G7 = [43, 59, 62, 65, 67];
const Em = [40, 59, 62, 64, 67], A7 = [45, 61, 64, 67, 69], F = [41, 60, 65, 69, 72], D7 = [38, 60, 62, 66, 69], E7 = [40, 59, 62, 64, 68];

const SONGS: Record<Mood, { bpm: number; bars: number[][] }> = {
  show: { bpm: 122, bars: [C, Am, Dm, G7, Em, A7, Dm, G7, F, F, C, A7, D7, D7, G7, G7] },
  think: { bpm: 96, bars: [Am, F, Dm, E7, Am, F, G7, E7] },
  tense: { bpm: 132, bars: [Am, Am, F, F, Dm, Dm, E7, E7] },
};

// The tune over "show": eight eighth-notes per bar, 0 is a rest.
const TUNE = [
  79, 0, 76, 79, 0, 81, 0, 79, 0, 76, 0, 72, 76, 0, 0, 0, 77, 0, 74, 77, 0, 81, 0, 77, 0, 74, 0, 71, 74, 0, 0, 0,
  76, 0, 79, 83, 0, 81, 79, 0, 0, 76, 0, 73, 76, 0, 79, 0, 77, 0, 81, 0, 77, 74, 0, 72, 71, 0, 74, 0, 79, 0, 0, 0,
  81, 0, 0, 77, 0, 0, 84, 0, 0, 81, 0, 77, 0, 0, 0, 0, 79, 0, 0, 76, 0, 0, 84, 0, 0, 79, 0, 76, 73, 0, 0, 0,
  78, 0, 81, 0, 78, 74, 0, 0, 0, 78, 0, 81, 0, 84, 0, 0, 83, 0, 79, 0, 77, 0, 74, 0, 71, 74, 77, 79, 83, 0, 0, 0,
];

const hiss = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ac: BaseAudioContext): AudioBuffer {
  let b = hiss.get(ac);
  if (!b) {
    b = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.1), ac.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    hiss.set(ac, b);
  }
  return b;
}

function note(ac: BaseAudioContext, out: AudioNode, midi: number, t: number, length: number, wave: OscillatorType, volume: number) {
  const osc = ac.createOscillator(), gain = ac.createGain();
  osc.type = wave;
  osc.frequency.value = 440 * 2 ** ((midi - 69) / 12);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(out);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

function shake(ac: BaseAudioContext, out: AudioNode, t: number, volume: number) {
  const src = ac.createBufferSource(), high = ac.createBiquadFilter(), gain = ac.createGain();
  src.buffer = noise(ac);
  high.type = 'highpass';
  high.frequency.value = 6500;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  src.connect(high).connect(gain).connect(out);
  src.start(t);
  src.stop(t + 0.06);
}

const stepLength = (mood: Mood) => 60 / SONGS[mood].bpm / 4;

/** Schedules one sixteenth-note. */
export function playStep(ac: BaseAudioContext, out: AudioNode, mood: Mood, step: number, t: number) {
  const { bars } = SONGS[mood];
  const at = step % 16;
  const [bass, ...chord] = bars[Math.floor(step / 16) % bars.length];
  const beat = stepLength(mood) * 4;
  // Phone speakers barely play low notes, so the bass is doubled an octave up.
  const low = (midi: number, length: number, volume: number) => {
    note(ac, out, midi, t, length, 'triangle', volume);
    note(ac, out, midi + 12, t, length, 'triangle', volume * 0.6);
  };
  if (mood === 'show') {
    if (at === 0) low(bass, beat * 0.9, 0.5);
    if (at === 6) low(bass + 7, beat * 0.5, 0.42);
    if (at === 12) low(bass + 12, beat * 0.7, 0.42);
    if (at === 4 || at === 10 || at === 14) chord.forEach((n) => note(ac, out, n, t, 0.16, 'square', 0.045));
    if (at % 2 === 0) shake(ac, out, t, at % 4 === 2 ? 0.16 : 0.08);
    if ([0, 6, 12, 20, 24].includes(step % 32)) note(ac, out, 91, t, 0.07, 'square', 0.05); // clave
    const tune = at % 2 === 0 ? TUNE[(step / 2) % TUNE.length] : 0;
    if (tune) {
      note(ac, out, tune, t, 0.3, 'triangle', 0.3);
      note(ac, out, tune - 12, t, 0.22, 'square', 0.05);
    }
  } else if (mood === 'think') {
    if (at === 0) low(bass, beat * 1.6, 0.4);
    if (at === 10) low(bass + 7, beat * 0.7, 0.3);
    if (at % 4 === 2) note(ac, out, chord[[0, 2, 1, 3][(at - 2) / 4]] + 12, t, 0.4, 'triangle', 0.16);
    if (at % 4 === 0) shake(ac, out, t, 0.06);
  } else {
    if (at % 2 === 0) low(bass, beat * 0.4, at % 8 === 0 ? 0.42 : 0.28);
    if (at === 6 || at === 14) chord.forEach((n) => note(ac, out, n, t, 0.12, 'square', 0.04));
    shake(ac, out, t, at % 4 === 0 ? 0.12 : 0.05);
    if (at % 8 === 4) note(ac, out, chord[3] + 12, t, 0.2, 'triangle', 0.16);
  }
}

const LEVEL = 0.8;
let wanted: Mood | null = null;
let playing: Mood = 'show';
let bus: GainNode | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let step = 0;
let next = 0;

/** What should be playing now (null is silence). `audio` gives the context once a tap has unlocked it. */
export function setMusic(mood: Mood | null, audio: () => { ctx: AudioContext; out: AudioNode } | null, quieter: () => boolean) {
  wanted = mood;
  if (!mood) {
    clearInterval(timer);
    timer = undefined;
    if (bus) {
      const old = bus;
      old.gain.setTargetAtTime(0, old.context.currentTime, 0.05); // also silences what is already scheduled
      setTimeout(() => old.disconnect(), 500);
      bus = null;
    }
    return;
  }
  timer ??= setInterval(() => {
    const a = audio();
    if (!a || !wanted) return;
    const { ctx } = a;
    if (!bus) {
      bus = ctx.createGain();
      bus.gain.value = 0;
      bus.connect(a.out);
      step = 0;
      playing = wanted;
      next = 0;
    }
    bus.gain.setTargetAtTime(quieter() ? LEVEL * 0.25 : LEVEL, ctx.currentTime, 0.15);
    if (next < ctx.currentTime) next = ctx.currentTime + 0.05; // first note, or the phone was asleep
    while (next < ctx.currentTime + 0.3) {
      if (wanted !== playing && step % 4 === 0) { // change on the beat
        playing = wanted;
        step = 0;
      }
      playStep(ctx, bus, playing, step, next);
      next += stepLength(playing);
      step++;
    }
  }, 100);
}
