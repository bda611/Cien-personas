import { describe, expect, it } from 'vitest';
import { isList } from '../lib/list';
import { phrasesOf } from '../lib/match';
import { questions } from '../lib/questions';

describe('several answers at once', () => {
  it.each(['like, subscribe and follow', 'like subscribe follow', 'like and subscribe', 'dale like y suscríbete', 'dog cat fish',
    'perro gato pez', 'perro/gato', 'pizza + tacos', 'pollo o carne', 'aguja e hilo', 'zzqxj, wwkkp', 'swim or eat ice cream'])('%s', (text) => {
    expect(isList(text)).toBe(true);
  });
  it.each(['like', 'mac and cheese', 'mac and chese', 'salt and pepper', 'Tom & Jerry', 'M&Ms', 'AT&T', 'Dr. Pepper', '24/7', 'no, thanks',
    'chocolate ice cream cake', 'new york city', 'christmas tree lights', 'the dog ate my homework', 'lavar los platos sucios', 'zzqxj', 'vitamin e', 'dog, dog'])('not: %s', (text) => {
    expect(isList(text)).toBe(false);
  });
  it('never stops an answer or synonym of the pack', () => {
    expect(questions.flatMap((q) => q.answers.flatMap(phrasesOf)).filter((p) => isList(p))).toEqual([]);
  });
  it('lets through a family answer with its own "and"', () => {
    const board = [{ es: 'Uvas y nueces', en: 'Grapes and nuts', syn: { es: [], en: [] } }];
    expect([isList('grapes and nuts'), isList('grapes and nuts', board), isList('grapes and nutz', board)]).toEqual([true, false, false]);
  });
});
