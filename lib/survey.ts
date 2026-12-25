// Pure helpers that turn real people's answers into points and boards.
import { matchAnswer, sameText, type MatchAnswer } from './match.ts';

/** Shares 100 points out in proportion, at least 1 each, adding up exactly. */
export function toPoints(weights: number[]): number[] {
  const total = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (!total) return toPoints(weights.map(() => 1));
  const spare = 100 - weights.length;
  const exact = weights.map((w) => (Math.max(0, w) / total) * spare);
  const points = exact.map((x) => 1 + Math.floor(x));
  let left = 100 - points.reduce((s, p) => s + p, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) if (left-- > 0) points[i]++;
  return points;
}

/** How many real answers the built-in points are worth: a few relatives nudge a board, many reshape it. */
const PRIOR = 12;

export function tunedAnswers<A extends MatchAnswer & { points: number }>(answers: A[], votes: Record<string, number>): A[] {
  const weights = answers.map((a) => (a.points / 100) * PRIOR + (Object.hasOwn(votes, a.en) ? votes[a.en] : 0));
  const points = toPoints(weights);
  return answers.map((a, i) => ({ ...a, points: points[i] })).sort((a, b) => b.points - a.points);
}

export function countVotes(texts: string[], answers: MatchAnswer[]): Record<string, number> {
  const votes: Record<string, number> = {};
  for (const text of texts) {
    const i = matchAnswer(text, answers);
    if (i >= 0) votes[answers[i].en] = (votes[answers[i].en] ?? 0) + 1;
  }
  return votes;
}

export interface Group {
  label: string;
  n: number;
  also: string[];
}
/** Puts answers that mean the same word together, most common first. */
export function groupAnswers(texts: string[]): Group[] {
  const groups: { n: number; forms: Map<string, number> }[] = [];
  for (const text of texts) {
    const key = text.trim();
    const home = groups.find((g) => [...g.forms.keys()].some((f) => sameText(f, key)));
    if (home) {
      home.n++;
      home.forms.set(key, (home.forms.get(key) ?? 0) + 1);
    } else groups.push({ n: 1, forms: new Map([[key, 1]]) });
  }
  return groups
    .sort((a, b) => b.n - a.n)
    .map((g) => {
      const forms = [...g.forms].sort((a, b) => b[1] - a[1]).map(([f]) => f);
      return { label: forms[0], n: g.n, also: forms.slice(1).filter((f) => f.toLowerCase() !== forms[0].toLowerCase()) };
    });
}
