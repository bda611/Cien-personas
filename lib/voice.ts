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

export function speak(text: string, lang: Lang) {
  const s = synth();
  if (!s || !text) return;
  s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang === 'es' ? 'es-MX' : 'en-US';
  const voice = pickVoice(lang);
  if (voice) u.voice = voice;
  u.rate = 1.02;
  s.speak(u);
}

export const hush = () => synth()?.cancel();

/** iPhones only let a page speak after something was spoken from inside a tap. */
export function unlockVoice() {
  const s = synth();
  if (!s) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  s.speak(u);
}
