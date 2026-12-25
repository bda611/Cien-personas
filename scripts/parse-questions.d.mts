import type { Question } from '../lib/questions';
export function parseQuestions(text: string, collisionKey: (s: string) => string): { questions: Question[]; errors: string[] };
