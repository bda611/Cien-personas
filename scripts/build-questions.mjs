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
const count = (k) => questions.filter((q) => q.kind === k).length;
console.log(`Question pack OK: ${count('main')} main, ${count('fast')} Fast Money`);
