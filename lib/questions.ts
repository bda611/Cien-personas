// SERVER ONLY: never import this from a component. It holds the hidden boards.
import pack from './questions.generated.json';
import common from './common-words.generated.json';
import words from './words.generated.json';
import { learnVocabulary, phrasesOf, type MatchAnswer } from './match';

export interface Answer extends MatchAnswer {
  points: number;
}
export interface Question {
  id: string;
  kind: 'main' | 'fast';
  mx: boolean;
  us?: boolean;
  q: { es: string; en: string };
  answers: Answer[];
}

export const questions = pack as Question[];
const byId = new Map(questions.map((q) => [q.id, q]));

for (const q of questions) for (const a of q.answers) learnVocabulary(phrasesOf(a));
learnVocabulary((words as string[][][]).flat(2));
learnVocabulary([common]);

export function getQuestion(id: string): Question {
  const q = byId.get(id);
  if (!q) throw new Error(`Unknown question: ${id}`);
  return q;
}

export function isQuestionId(id: unknown): id is string {
  return typeof id === 'string' && byId.has(id);
}
