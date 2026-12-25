import { readFileSync, writeFileSync } from 'node:fs';
import { collisionKey } from '../lib/match.ts';
import { parseQuestions } from './parse-questions.mjs';

const root = new URL('..', import.meta.url);
const { questions, errors } = parseQuestions(readFileSync(new URL('data/questions.txt', root), 'utf8'), collisionKey);
if (errors.length) {
  console.error(`data/questions.txt has ${errors.length} problem(s):\n  ` + errors.join('\n  '));
  process.exit(1);
}
writeFileSync(new URL('lib/questions.generated.json', root), JSON.stringify(questions));

// data/words.txt: "español, otra forma = english, other form"
const forms = (side) => side.split(',').map((x) => x.trim()).filter(Boolean);
const words = readFileSync(new URL('data/words.txt', root), 'utf8').split('\n').flatMap((line, i) => {
  if (!line.trim() || line.startsWith('#')) return [];
  const pair = line.split('=').map(forms);
  if (pair.length !== 2 || !pair[0].length || !pair[1].length) {
    console.error(`data/words.txt line ${i + 1}: expected "español = english"`);
    process.exit(1);
  }
  return [pair];
});
writeFileSync(new URL('lib/words.generated.json', root), JSON.stringify(words));

// data/common-words.txt: real words, which are never corrected into an answer
const common = readFileSync(new URL('data/common-words.txt', root), 'utf8').split('\n').filter((l) => !l.startsWith('#')).join(' ');
writeFileSync(new URL('lib/common-words.generated.json', root), JSON.stringify(common.trim()));

const count = (k) => questions.filter((q) => q.kind === k).length;
console.log(`Question pack OK: ${count('main')} main, ${count('fast')} Fast Money`);
