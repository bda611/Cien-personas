// The browser bundle must contain no questions, answers or synonyms.
import { readdirSync, readFileSync } from 'node:fs';
import { check } from './harness.mjs';

export async function secrets() {
  const root = new URL('../../', import.meta.url);
  const pack = JSON.parse(readFileSync(new URL('lib/questions.generated.json', root), 'utf8'));
  const words = JSON.parse(readFileSync(new URL('lib/words.generated.json', root), 'utf8')).flat(2);
  const dir = new URL('.next/static/', root).pathname;
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js'));
  const code = files.map((f) => readFileSync(dir + f, 'utf8')).join('\n');
  // Short words like "phone" turn up in any code, so look for every question and every phrase of 12 letters or more.
  const texts = pack.flatMap((q) => [q.q.es, q.q.en, ...q.answers.flatMap((a) => [a.es, a.en, ...a.syn.es, ...a.syn.en])]);
  const found = [...texts, ...words].filter((s) => s.length >= 12 && code.includes(s));
  if (found.length) console.log(found);
  check(files.length > 0 && texts.length > 1000 && !found.length, `no question data in the ${files.length} browser files`);
}
