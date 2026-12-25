import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collisionKey, matchAnswer, phrasesOf } from '../lib/match';
import { questions } from '../lib/questions';
import { parseQuestions } from '../scripts/parse-questions.mjs';

const main = questions.filter((q) => q.kind === 'main');
const fast = questions.filter((q) => q.kind === 'fast');

describe('question pack', () => {
  it('has enough questions and about a third Mexican culture', () => {
    expect(main.length).toBeGreaterThanOrEqual(60);
    expect(fast.length).toBeGreaterThanOrEqual(30);
    for (const set of [main, fast]) {
      const share = set.filter((q) => q.mx).length / set.length;
      expect(share).toBeGreaterThan(0.28);
      expect(share).toBeLessThan(0.42);
      expect(set.filter((q) => q.us).length).toBeGreaterThanOrEqual(20);
    }
  });

  it.each(questions.map((q) => [q.id, q] as const))('%s is complete', (_id, q) => {
    expect(q.q.es).toBeTruthy();
    expect(q.q.en).toBeTruthy();
    expect(q.q.es).not.toBe(q.q.en);
    expect(q.answers.length).toBeGreaterThanOrEqual(5);
    expect(q.answers.length).toBeLessThanOrEqual(8);
    expect(q.answers.reduce((s, a) => s + a.points, 0)).toBe(100);
    q.answers.forEach((a, i) => {
      expect(a.es && a.en).toBeTruthy();
      expect(a.syn.es.length).toBeGreaterThan(0);
      expect(a.syn.en.length).toBeGreaterThan(0);
      if (i) expect(a.points).toBeLessThanOrEqual(q.answers[i - 1].points);
      // Every listed word must be judged as the answer it is listed under.
      for (const phrase of phrasesOf(a)) expect([phrase, matchAnswer(phrase, q.answers)]).toEqual([phrase, i]);
    });
  });

  it('reports mistakes with line numbers', () => {
    const bad = '## main test\nES: Hola\n50 | Uno | One | x | y\n40 | Dos | Two | x | z';
    const { errors } = parseQuestions(bad, collisionKey);
    expect(errors.join('\n')).toMatch(/line 1: \[test\] missing English question/);
    expect(errors.join('\n')).toMatch(/points add up to 90/);
    expect(errors.join('\n')).toMatch(/line 4: \[test\] "x" is listed under two different answers/);
  });

  it('built file matches the source file', () => {
    const src = readFileSync(new URL('../data/questions.txt', import.meta.url), 'utf8');
    expect(parseQuestions(src, collisionKey).questions).toEqual(questions);
  });
});
