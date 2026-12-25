// The browser bundle must contain no questions, answers or synonyms.
import { readdirSync, readFileSync } from 'node:fs';
import { check } from './harness.mjs';

export async function secrets() {
  const root = new URL('../../', import.meta.url);
  const pack = JSON.parse(readFileSync(new URL('lib/questions.generated.json', root), 'utf8'));
  const dir = new URL('.next/static/', root).pathname;
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js'));
  const code = files.map((f) => readFileSync(dir + f, 'utf8')).join('\n');
  const found = pack.filter((q) => code.includes(q.q.es) || code.includes(q.q.en) || code.includes(q.answers[0].syn.en.join('","')));
  check(files.length > 0 && !found.length, `no question data in the ${files.length} browser files`);
}
