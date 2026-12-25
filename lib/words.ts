// SERVER ONLY: shows a guess in both languages. Uses data/words.txt and the question pack, so nothing players type
// leaves the server. A word it doesn't know, or that exists in both languages ("pan"), is shown as it was typed.
import { normalize } from './match';
import { questions } from './questions';
import pairs from './words.generated.json';

type Words = Map<string, string | null>; // null: two words look the same without their accents (papá, papa)
const toEn: Words = new Map();
const toEs: Words = new Map();
const ARTICLE = /^(el|la|los|las|un|una|unos|unas|mi|mis|tu|tus|su|sus|the|a|an|my|your|his|her|their|some) (?=.)/;

const key = (text: string) => normalize(text).replace(ARTICLE, '');
const accented = (text: string) => `=${text.trim().toLowerCase().normalize('NFC')}`;
const add = (map: Words, from: string, to: string) => {
  if (!map.has(accented(from))) map.set(accented(from), to);
  if (!map.has(key(from))) map.set(key(from), to);
};

for (const [es, en] of pairs as [string[], string[]][]) {
  for (const x of es) {
    const same = toEn.get(key(x));
    add(toEn, x, en[0]);
    if (same && same !== en[0]) toEn.set(key(x), null);
  }
  for (const x of en) add(toEs, x, es[0]);
}
for (const q of questions) for (const a of q.answers) {
  add(toEn, a.es, a.en);
  add(toEs, a.en, a.es);
}

const JOIN = /\s+(?:y|e|and|&)\s+|\s*,\s*/i;

function lookUp(map: Words, text: string): string | undefined {
  const plain = map.get(key(text));
  if (plain !== null) return plain;
  return /[^\x00-\x7f]/.test(text) ? map.get(accented(text)) ?? undefined : undefined;
}

const known = new Map<string, { es: string; en: string }>();

export function bothLanguages(text: string): { es: string; en: string } {
  let both = known.get(text);
  if (!both) {
    if (known.size > 2000) known.clear();
    known.set(text, (both = translate(text)));
  }
  return both;
}

function translate(text: string): { es: string; en: string } {
  const parts = lookUp(toEn, text) || lookUp(toEs, text) ? [text] : text.split(JOIN).filter(Boolean);
  const all = (map: Words, and: string) => {
    const found = parts.map((p) => lookUp(map, p));
    return found.length && found.every(Boolean) ? found.join(` ${and} `) : undefined;
  };
  const en = all(toEn, 'and');
  const es = all(toEs, 'y');
  // Known in both languages: no way to tell which one was meant, so leave it alone.
  if (en && es) return { es: text, en: text };
  return { es: es ?? text, en: en ?? text };
}
