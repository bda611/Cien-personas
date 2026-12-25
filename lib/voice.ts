// The spoken host, using the voices built into the phone, TV or computer.
import type { Lang } from './types';

const synth = () => (typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null);
export const canSpeak = () => synth() !== null;

const WANTED: Record<Lang, string[]> = { es: ['es-MX', 'es-US', 'es-419', 'es'], en: ['en-US', 'en'] };

function pickVoice(lang: Lang): SpeechSynthesisVoice | undefined {
  const voices = synth()?.getVoices() ?? [];
  for (const want of WANTED[lang]) {
    const found = voices.filter((v) => v.lang.replace('_', '-').startsWith(want));
    if (found.length) return found.find((v) => v.localService) ?? found[0];
  }
  return undefined;
}

/** `lively`: a shout rather than reading. `then`: wait for what is being said instead of cutting it off. */
export function speak(text: string, lang: Lang, { lively = false, then = false } = {}) {
  const s = synth();
  if (!s || !text) return;
  if (!then) s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang === 'es' ? 'es-MX' : 'en-US';
  const voice = pickVoice(lang);
  if (voice) u.voice = voice;
  u.rate = lively ? 0.95 : 1.02;
  u.pitch = lively ? 1.25 : 1;
  s.speak(u);
}

export const speaking = () => synth()?.speaking ?? false;
export const hush = () => synth()?.cancel();

/** iPhones only let a page speak after something was spoken from inside a tap. */
export function unlockVoice() {
  const s = synth();
  if (!s) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  s.speak(u);
}
