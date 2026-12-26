// SERVER ONLY. A family's own questions, survey, missed answers and game history.
import { createHash, randomBytes } from 'node:crypto';
import { cleanText, type Game } from './engine';
import { families } from './family-store';
import { matchAnswer, normalize, phrasesOf, sameText } from './match';
import { getQuestion, isQuestionId, questions, type Answer, type Question } from './questions';
import { countVotes, groupAnswers, toPoints } from './survey';
import type { FamilyAction, FamilyPage, FamilyQuestion, GameRecord, SurveyPage, Text } from './types';

const MAX_QUESTIONS = 80;
const MAX_WORDS = 400;
const SURVEY_SIZE = 12;
const MIN_ANSWERS = 3;
const VOTES_NEEDED = 5; // real answers before a built-in question's points start to move

interface Doc {
  name: string;
  questions: FamilyQuestion[];
  words: Game['extra'];
}

export const isFamilyKey = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{16}$/.test(id);
/** The survey link must not lead back to the family's private page. */
const surveyId = (id: string) => createHash('sha256').update(`survey:${id}`).digest('base64url').slice(0, 12);
const missedField = (qid: string, text: string) => `${qid}|${normalize(text).slice(0, 40)}`;

async function load(id: string): Promise<{ doc: Doc; v: number } | null> {
  const row = await families().load(id);
  return row && { v: row.v, doc: JSON.parse(row.json) as Doc };
}

async function change(id: string, edit: (doc: Doc) => string | void): Promise<string | null> {
  for (let i = 0; i < 8; i++) {
    const now = await load(id);
    if (!now) return 'family';
    const error = edit(now.doc);
    if (error) return error;
    if (await families().save(id, JSON.stringify(now.doc), now.v)) return null;
    await new Promise((r) => setTimeout(r, 10 + Math.random() * 40));
  }
  throw new Error('busy');
}

export async function createFamily(name: string): Promise<string> {
  const id = randomBytes(12).toString('base64url');
  const doc: Doc = { name, questions: [], words: {} };
  await families().save(id, JSON.stringify(doc), 0);
  await families().linkSurvey(surveyId(id), id);
  return id;
}

const toQuestion = (q: FamilyQuestion): Question => ({
  id: q.id, kind: q.kind, mx: false, q: q.q,
  answers: q.answers.map((a): Answer => ({ es: a.es, en: a.en, points: a.points, syn: { es: a.syn, en: [] } })),
});
const isReady = (q: FamilyQuestion) => q.answers.length >= MIN_ANSWERS;
const people = async (id: string) => (await families().responses(id)).map((r) => JSON.parse(r) as Record<string, string>);

// ------------------------------------------------------------------ games

export interface Snapshot {
  name: string;
  custom: Question[];
  words: Game['extra'];
  tuned: Game['tuned'];
}

export async function snapshot(id: string): Promise<Snapshot | null> {
  const [now, replies] = await Promise.all([load(id), people(id)]);
  if (!now) return null;
  const said = new Map<string, string[]>();
  for (const r of replies) for (const [qid, text] of Object.entries(r)) if (isQuestionId(qid)) said.set(qid, [...(said.get(qid) ?? []), text]);
  const tuned: Game['tuned'] = {};
  for (const [qid, texts] of said) {
    const votes = countVotes(texts, getQuestion(qid).answers);
    if (Object.values(votes).reduce((s, n) => s + n, 0) >= VOTES_NEEDED) tuned[qid] = votes;
  }
  return { name: now.doc.name, custom: now.doc.questions.filter(isReady).map(toQuestion), words: now.doc.words, tuned };
}

/** Copies what one game needs into the room, unplayed questions first, so the room stays small. */
export function applySnapshot(g: Game, snap: Snapshot | null) {
  if (!snap) {
    g.family = null;
    g.familyName = '';
    if (g.settings.topics === 'family') g.settings = { ...g.settings, topics: 'mix' };
  }
  g.familyName = snap?.name ?? '';
  const pick = (kind: Question['kind'], n: number) =>
    (snap?.custom ?? [])
      .filter((q) => q.kind === kind)
      .map((q) => ({ q, key: Number(g.used.includes(q.id)) + Math.random() }))
      .sort((a, b) => a.key - b.key)
      .slice(0, n)
      .map(({ q }) => q);
  g.custom = [...pick('main', 12), ...pick('fast', 12)];
  g.extra = snap?.words ?? {};
  g.tuned = snap?.tuned ?? {};
}

/** After a save: keeps what the family wants kept. Runs once per transition because only one save wins. */
export async function recordProgress(before: { phase: Game['phase']; extra: Game['extra']; round: Game['round'] }, g: Game) {
  if (!g.family) return;
  const id = g.family;
  const jobs: Promise<unknown>[] = [];
  const r = g.round;
  const done = before.phase === 'reveal' && g.phase === 'roundEnd' ? r : before.phase === 'face' && g.phase === 'intro' ? before.round : null; // finished or skipped
  if (done) {
    const fields = done.rejects.map((x) => missedField(done.qid, x.text));
    if (fields.length) jobs.push(families().addMissed(id, fields));
  }
  if ((g.phase === 'roundEnd' || g.phase === 'fmReview') && g.extra !== before.extra) {
    for (const [qid, now] of Object.entries(g.extra)) {
      const had = Object.hasOwn(before.extra, qid) ? before.extra[qid].length : 0;
      for (const [answer, phrase] of now.slice(had)) jobs.push(acceptWord(id, qid, phrase, answer));
    }
  }
  if (before.phase !== 'over' && g.phase === 'over' && g.fast) {
    const f = g.fast;
    const fields = f.answers.flatMap((side) => side.flatMap((a, i) => (a && a.idx < 0 ? [missedField(f.qids[i], a.text)] : [])));
    if (fields.length) jobs.push(families().addMissed(id, fields));
    const fast = f.answers.flat().reduce((s, a) => s + (a?.points ?? 0), 0);
    const together = g.settings.mode === 'together';
    const record: GameRecord = {
      at: Date.now(), together, scores: g.scores, winner: g.winner!, fast, jackpot: !!f.jackpot,
      teamNames: g.teamNames, fastPlayers: [...new Set(f.players)].map((p) => g.players.find((x) => x.id === p)?.name ?? '').filter(Boolean),
      players: [0, 1].map((t) => g.players.filter((p) => (together ? t === 0 : p.team === t)).map((p) => p.name)) as [string[], string[]],
    };
    jobs.push(families().addGame(id, JSON.stringify(record)));
  }
  await Promise.all(jobs);
}

async function acceptWord(id: string, qid: string, phrase: string, answer: string): Promise<string | null> {
  const error = await change(id, (doc) => {
    const own = doc.questions.find((q) => q.id === qid);
    if (own) {
      const a = own.answers.find((x) => x.en === answer);
      if (!a) return 'bad';
      if (!a.syn.includes(phrase) && a.syn.length < 40) a.syn.push(phrase);
      return;
    }
    if (!isQuestionId(qid) || !getQuestion(qid).answers.some((a) => a.en === answer)) return 'bad';
    if (Object.values(doc.words).reduce((s, w) => s + w.length, 0) >= MAX_WORDS) return 'full';
    const list = Object.hasOwn(doc.words, qid) ? doc.words[qid] : [];
    if (!list.some(([, p]) => sameText(p, phrase))) doc.words[qid] = [...list, [answer, phrase]];
  });
  if (!error) await families().dropMissed(id, missedField(qid, phrase));
  return error;
}

// ------------------------------------------------------------ family page

export async function familyPage(id: string): Promise<FamilyPage | null> {
  const [now, replies, games, missed] = await Promise.all([load(id), people(id), families().games(id), families().missed(id)]);
  if (!now) return null;
  const { doc } = now;
  const find = (qid: string) => {
    const own = doc.questions.find((q) => q.id === qid);
    return own ? toQuestion(own) : isQuestionId(qid) ? getQuestion(qid) : null;
  };
  return {
    name: doc.name, survey: surveyId(id), people: replies.length,
    questions: doc.questions.map((q) => {
      const said = replies.flatMap((r) => (r[q.id] ? [r[q.id]] : []));
      return { ...q, ready: isReady(q), replies: said.length, groups: isReady(q) ? [] : groupAnswers(said).slice(0, 20) };
    }),
    missed: missed
      .flatMap(([field, n]) => {
        const cut = field.indexOf('|');
        const q = find(field.slice(0, cut));
        return q ? [{ qid: q.id, q: q.q, text: field.slice(cut + 1), n: Number(n) }] : [];
      })
      .sort((a, b) => b.n - a.n)
      .slice(0, 100),
    games: games.map((x) => JSON.parse(x) as GameRecord),
  };
}

/** The board of one question from the missed list, so the family can say which answer a word belongs to. */
export async function missedBoard(id: string, qid: string): Promise<Text[] | null> {
  const [now, missed] = await Promise.all([load(id), families().missed(id)]);
  if (!now || !missed.some(([f]) => f.startsWith(`${qid}|`))) return null;
  const own = now.doc.questions.find((q) => q.id === qid);
  const q = own ? toQuestion(own) : isQuestionId(qid) ? getQuestion(qid) : null;
  return q?.answers.map(({ es, en }) => ({ es, en })) ?? null;
}

function cleanQuestion(input: unknown): Omit<FamilyQuestion, 'id'> | string {
  const x = (input ?? {}) as Partial<FamilyQuestion>;
  const es = cleanText(x.q?.es, 140);
  const en = cleanText(x.q?.en, 140);
  if (!es && !en) return 'question';
  const rows = (Array.isArray(x.answers) ? x.answers : []).slice(0, 8).flatMap((a) => {
    const aEs = cleanText(a?.es, 28);
    const aEn = cleanText(a?.en, 28);
    if (!aEs && !aEn) return [];
    const syn = (Array.isArray(a.syn) ? a.syn : []).map((w) => cleanText(w, 40)).filter(Boolean).slice(0, 40);
    return [{ es: aEs || aEn, en: aEn || aEs, points: Math.max(1, Math.min(999, Math.round(Number(a.points)) || 1)), syn }];
  });
  if (rows.length && rows.length < MIN_ANSWERS) return 'few';
  const asMatch = rows.map((a) => ({ es: a.es, en: a.en, syn: { es: a.syn, en: [] } }));
  if (asMatch.some((a, i) => phrasesOf(a).some((p) => matchAnswer(p, asMatch) !== i))) return 'overlap';
  const points = rows.length ? toPoints(rows.map((a) => a.points)) : [];
  return {
    kind: x.kind === 'fast' ? 'fast' : 'main', q: { es: es || en, en: en || es },
    answers: rows.map((a, i) => ({ ...a, points: points[i] })).sort((a, b) => b.points - a.points),
  };
}

export async function familyAction(id: string, a: FamilyAction): Promise<string | null> {
  switch (a.type) {
    case 'rename': {
      const name = cleanText(a.name, 24);
      return name ? change(id, (doc) => void (doc.name = name)) : 'name';
    }
    case 'question': {
      const q = cleanQuestion(a.question);
      if (typeof q === 'string') return q;
      return change(id, (doc) => {
        const at = doc.questions.findIndex((x) => x.id === a.question.id);
        if (at >= 0) doc.questions[at] = { ...q, id: doc.questions[at].id };
        else if (doc.questions.length >= MAX_QUESTIONS) return 'full';
        else doc.questions.push({ ...q, id: `f-${randomBytes(6).toString('base64url')}` });
      });
    }
    case 'removeQuestion':
      return change(id, (doc) => void (doc.questions = doc.questions.filter((q) => q.id !== a.id)));
    case 'accept':
      return acceptWord(id, String(a.qid), cleanText(a.text, 40), String(a.answer));
    case 'dismiss':
      await families().dropMissed(id, `${a.qid}|${a.text}`);
      return null;
    case 'delete':
      await families().remove(id, surveyId(id));
      return null;
    default:
      return 'bad';
  }
}

// ----------------------------------------------------------------- survey

export async function surveyPage(sid: string, person: string): Promise<SurveyPage | null> {
  const id = await families().surveyFamily(sid);
  const [now, replies, mine] = id ? await Promise.all([load(id), people(id), families().response(id, person)]) : [null, [], null];
  if (!id || !now) return null;
  const done = JSON.parse(mine ?? '{}') as Record<string, string>;
  const left = (qid: string) => !Object.hasOwn(done, qid);
  const own = now.doc.questions.filter((q) => !isReady(q) && left(q.id)).map(({ id: qid, q }) => ({ id: qid, q }));
  // Everyone gets the same few built-in questions until those have plenty of answers, then the next few.
  const counts = new Map<string, number>();
  for (const r of replies) for (const qid of Object.keys(r)) counts.set(qid, (counts.get(qid) ?? 0) + 1);
  const order = (qid: string) => createHash('sha256').update(sid + qid).digest('hex');
  const rank = (qid: string) => ((counts.get(qid) ?? 0) >= 25 ? 1 : 0);
  const pack = questions
    .filter((q) => left(q.id))
    .sort((a, b) => rank(a.id) - rank(b.id) || (order(a.id) < order(b.id) ? -1 : 1))
    .map(({ id: qid, q }) => ({ id: qid, q }));
  return { name: now.doc.name, answered: Object.keys(done).length, questions: [...own, ...pack].slice(0, SURVEY_SIZE) };
}

export async function surveyAnswer(sid: string, person: string, answers: unknown): Promise<string | null> {
  const id = await families().surveyFamily(sid);
  const now = id ? await load(id) : null;
  if (!id || !now) return 'family';
  if (!/^[\w-]{8,24}$/.test(person) || !answers || typeof answers !== 'object') return 'bad';
  const mine = JSON.parse((await families().response(id, person)) ?? '{}') as Record<string, string>;
  const missed: string[] = [];
  for (const [qid, raw] of Object.entries(answers).slice(0, 40)) {
    const text = cleanText(raw, 40);
    const known = isQuestionId(qid);
    if (!text || Object.hasOwn(mine, qid) || (!known && !now.doc.questions.some((q) => q.id === qid))) continue;
    mine[qid] = text;
    if (known && matchAnswer(text, getQuestion(qid).answers) < 0) missed.push(missedField(qid, text));
  }
  if (!(await families().respond(id, person, JSON.stringify(mine)))) return 'full';
  if (missed.length) await families().addMissed(id, missed);
  return null;
}

