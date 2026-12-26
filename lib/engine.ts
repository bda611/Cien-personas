// SERVER ONLY. The whole rulebook as a deterministic state machine: no I/O, no timers.
// Hosts call `tick` when a deadline has passed and `act` when a player does something.
import { matchAnswer, normalize, sameText } from './match';
import { isList } from './list';
import { bothLanguages } from './words';
import { getQuestion, isQuestionId, questions, type Question } from './questions';
import { tunedAnswers } from './survey';
import {
  SETTING_OPTIONS, type Action, type ActionResult, type Appeal, type Cheer, type FastCell, type GameEvent, type Phase, type Reject,
  type Settings, type Slot, type Team, type View,
} from './types';

export const TIMES = {
  intro: 4500,
  buzz: 20000,
  read: 5000, // buzzers stay locked this long after a question first appears
  face: 45000,
  choose: 15000,
  turn: 45000,
  steal: 45000,
  revealStep: 1000,
  revealFirst: 2200,
  roundEnd: 30000,
  fmPick: 60000,
  fmReady: 20000,
  fm: [40000, 45000],
  fmRevealStep: 2300,
  fmReview: 30000,
  vote: 25000,
  afterVote: 12000,
};
const PACE = { normal: 1, relaxed: 1.5, slow: 2 };
/** Extra time after the clock hits zero for answers already travelling over the network. */
export const GRACE = 700;
export const TARGET_SCORE = 300;
export const JACKPOT = 200;
export const MAX_PLAYERS = 24;
const MULTIPLIERS = { normal: [1, 1, 2, 3], short: [1, 2] };
export const DEFAULT_SETTINGS: Settings = { mode: 'teams', length: 'normal', pace: 'normal', topics: 'mix' };
const FACE_SILENT = 6; // this many face-off turns in a row without a word, and the buzz winner takes control
const FAST_QUESTIONS = 5;

export interface Player {
  id: string;
  token: string;
  name: string;
  team: Team;
}

interface FaceTry {
  team: Team;
  idx: number; // -1: wrong, -2: said nothing
  pid?: string | null;
}

interface Round {
  n: number;
  sudden: boolean;
  retry?: boolean;
  mult: number;
  qid: string;
  rosters: [string[], string[]];
  reps: [string | null, string | null];
  slots: (0 | 1 | 2)[]; // hidden, guessed, shown at the end
  strikes: number;
  bank: number;
  control: Team | null;
  buzzTeam: Team | null;
  silent: number;
  tries: FaceTry[];
  pos: number;
  award: { team: Team; points: number; stolen: boolean } | null;
  rejects: Reject[];
  paid: number[];
  appeal: Appeal | null;
}

interface FastAnswer {
  text: string;
  idx: number;
  points: number;
  done?: boolean; // already defended once
}

interface Fast {
  qids: string[];
  volunteers: string[];
  players: string[];
  turn: 0 | 1;
  answers: [(FastAnswer | null)[], (FastAnswer | null)[]];
  step: number;
  jackpot: boolean | null;
  appeal?: Appeal | null; // missing in rooms saved before Fast Money had votes
}

export interface Game {
  code: string;
  v: number;
  creator: string;
  teamNames: [string, string];
  players: Player[];
  used: string[];
  phase: Phase;
  turnId: number;
  turn: string | null;
  startedAt: number;
  deadline: number | null;
  paused: { by: string; at: number } | null;
  scores: [number, number];
  faced: Record<string, number>; // face-offs each player has had this game (rounds opened, when everyone plays together)
  openers: string[]; // who started the latest game, so the next one starts with others
  round: Round | null;
  fast: Fast | null;
  winner: Team | null;
  events: GameEvent[];
  seq: number;
  settings: Settings;
  family: string | null; // secret id of the linked family; never sent to phones
  familyName: string;
  custom: Question[]; // the family's own questions, copied in when a game starts
  tuned: Record<string, Record<string, number>>; // survey votes per question, by English answer
  extra: Record<string, [answer: string, phrase: string][]>; // words this family decided should count
}

/** Fills in anything a room saved by an older version of the app doesn't have. */
export function hydrate(json: string): Game {
  const g = {
    settings: { ...DEFAULT_SETTINGS }, family: null, familyName: '', custom: [], tuned: {}, extra: {}, paused: null, faced: {}, openers: [], ...JSON.parse(json),
  } as Game;
  if (g.round) g.round = { ...g.round, rejects: g.round.rejects ?? [], paid: g.round.paid ?? [], appeal: g.round.appeal ?? null };
  return g;
}

export interface Ctx {
  now: number;
  rng: () => number;
  people?: () => number; // chance used to put players in order; tests pin it
  online: Set<string>;
}

const other = (t: Team): Team => (t === 0 ? 1 : 0);
const together = (g: Game) => g.settings.mode === 'together';
/** Playing together, everyone is on side 0; the teams they picked are kept for later. */
const sideOf = (g: Game, p: Player): Team => (together(g) ? 0 : p.team);
const teamOf = (g: Game, pid: string | null) => {
  const p = g.players.find((x) => x.id === pid);
  return p ? sideOf(g, p) : null;
};
const teamIds = (g: Game, t: Team) => g.players.filter((p) => sideOf(g, p) === t).map((p) => p.id);
const paced = (g: Game, ms: number) => ms * PACE[g.settings.pace];
export const cleanText = (s: unknown, max: number) =>
  String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const cleanName = (s: unknown) => cleanText(s, 16);
const isFamilyId = (id: unknown): id is string => typeof id === 'string' && /^f-[\w-]{4,20}$/.test(id);

/** A question as this room plays it: with the family's extra words and survey votes. */
export function questionOf(g: Game, id: string): Question {
  const base = g.custom.find((q) => q.id === id) ?? getQuestion(id);
  const extra = Object.hasOwn(g.extra, id) ? g.extra[id] : null;
  const votes = Object.hasOwn(g.tuned, id) ? g.tuned[id] : null;
  if (!extra && !votes) return base;
  const answers = base.answers.map((a) => {
    const more = extra?.filter(([key]) => key === a.en).map(([, phrase]) => phrase) ?? [];
    return more.length ? { ...a, syn: { es: [...a.syn.es, ...more], en: a.syn.en } } : a;
  });
  return { ...base, answers: votes ? tunedAnswers(answers, votes) : answers };
}

export function createGame(code: string, avoid: unknown[], now: number): Game {
  return {
    code, v: 0, creator: '', teamNames: ['', ''], players: [],
    used: avoid.filter((id) => isQuestionId(id) || isFamilyId(id)).slice(-250) as string[],
    phase: 'lobby', turnId: 0, turn: null, startedAt: now, deadline: null, paused: null,
    scores: [0, 0], faced: {}, openers: [], round: null, fast: null, winner: null, events: [], seq: 0,
    settings: { ...DEFAULT_SETTINGS }, family: null, familyName: '', custom: [], tuned: {}, extra: {},
  };
}

function emit(g: Game, e: Omit<GameEvent, 'n'>) {
  g.events = [...g.events, { n: ++g.seq, ...e }].slice(-8);
}

function enter(g: Game, ctx: Ctx, phase: Phase, ms: number | null, turn: string | null = null) {
  g.phase = phase;
  g.turn = turn;
  g.turnId++;
  g.paused = null;
  g.startedAt = ctx.now;
  g.deadline = ms === null ? null : ctx.now + ms;
}

const groupOf = (q: Question) => (q.mx ? 'mx' : q.us ? 'us' : 'general');

/** `had`: how many questions of this kind the current game has already drawn. */
function pickQuestion(g: Game, ctx: Ctx, kind: 'main' | 'fast', had: number): string {
  const take = (id: string) => {
    g.used = [...g.used.filter((x) => x !== id), id];
    return id;
  };
  const { topics } = g.settings;
  const own = topics === 'mix' || topics === 'family' ? g.custom.filter((q) => q.kind === kind && !g.used.includes(q.id)) : [];
  if (own.length && (topics === 'family' || ctx.rng() < 0.5)) return take(own[Math.floor(ctx.rng() * own.length)].id);
  const pool = questions.filter((q) => q.kind === kind && (topics === 'mx' ? q.mx : topics === 'universal' ? !q.mx : true));
  let fresh = pool.filter((q) => !g.used.includes(q.id));
  if (!fresh.length) {
    // Everything has been played here: forget the older half, keep the recent ones blocked.
    const played = g.used.filter((id) => pool.some((q) => q.id === id));
    const forget = new Set(played.slice(0, Math.ceil(played.length / 2)));
    g.used = g.used.filter((id) => !forget.has(id));
    fresh = pool.filter((q) => forget.has(q.id));
  }
  // Every game mixes Mexican, American and general questions: draw first from a group it hasn't had yet.
  const drawn = g.used.flatMap((id) => questions.filter((q) => q.id === id && q.kind === kind)).slice(had ? -had : Infinity).map(groupOf);
  const missing = [...new Set(fresh.map(groupOf))].filter((x) => !drawn.includes(x));
  if (missing.length) {
    const next = missing[Math.floor(ctx.rng() * missing.length)];
    fresh = fresh.filter((q) => groupOf(q) === next);
  }
  return take(fresh[Math.floor(ctx.rng() * fresh.length)].id);
}

// ------------------------------------------------------------------ rounds

const multipliers = (g: Game) => MULTIPLIERS[g.settings.length];

function newGame(g: Game, ctx: Ctx) {
  g.scores = [0, 0];
  g.round = null;
  g.fast = null;
  g.winner = null;
  // Family questions come around again once there aren't enough new ones for a whole game.
  for (const [kind, need] of [['main', multipliers(g).length], ['fast', FAST_QUESTIONS]] as const) {
    const ids = g.custom.filter((q) => q.kind === kind).map((q) => q.id);
    if (ids.filter((id) => !g.used.includes(id)).length < need) g.used = g.used.filter((id) => !ids.includes(id));
  }
  emit(g, { t: 'start' });
  g.faced = {};
  startRound(g, ctx, 1, false);
}

const chance = (ctx: Ctx) => (ctx.people ?? ctx.rng)();
function shuffled<X>(ctx: Ctx, list: X[]): X[] {
  const left = [...list];
  return list.map(() => left.splice(Math.floor(chance(ctx) * left.length), 1)[0]);
}

/** Deals everyone into two teams of equal size (or one apart), with the connected players split evenly too. */
function shuffleTeams(g: Game, ctx: Ctx) {
  const mates = (team: (p: Player) => Team) => g.players.map((p) => team(p) === team(g.players[0])).join();
  const before = mates((p) => p.team);
  // Chance may deal the teams they already had, so try again a few times.
  for (let i = 0; i < 30; i++) {
    const online = (p: Player) => ctx.online.has(p.id);
    const dealt = [...shuffled(ctx, g.players.filter(online)), ...shuffled(ctx, g.players.filter((p) => !online(p)))];
    const first = chance(ctx) < 0.5 ? 0 : 1;
    const team = new Map(dealt.map((p, n) => [p.id, ((n + first) % 2) as Team]));
    if (i < 29 && mates((p) => team.get(p.id)!) === before) continue;
    g.players = g.players.map((p) => ({ ...p, team: team.get(p.id)! }));
    return;
  }
}

/**
 * Who opens a round's face-off: at random among those who have had the fewest, so everyone gets one before anyone repeats.
 * Passes over `not` and anyone offline unless there is nobody else.
 */
function nextRep(g: Game, ctx: Ctx, roster: string[], not: (string | null)[]): string {
  // A newcomer is next in line, but doesn't have to make up for the rounds they missed.
  const least = Math.min(...roster.map((id) => g.faced[id] ?? Infinity));
  for (const id of roster) g.faced[id] ??= Number.isFinite(least) ? Math.max(0, least - 1) : 0;
  const narrow = (ids: string[], test: (id: string) => boolean) => (ids.some(test) ? ids.filter(test) : ids);
  let ids = narrow(roster, (id) => ctx.online.has(id));
  ids = narrow(ids, (id) => !not.includes(id));
  const fewest = Math.min(...ids.map((id) => g.faced[id]));
  ids = ids.filter((id) => g.faced[id] === fewest);
  const id = ids[Math.floor(chance(ctx) * ids.length)];
  g.faced[id]++;
  return id;
}

/** During the face-off: every connected player has had a turn at this question and none of them found an answer. */
function canSkip(g: Game, online: Set<string>): boolean {
  const r = g.round;
  if (g.phase !== 'face' || !r || r.tries.some((x) => x.idx >= 0)) return false;
  const tried = new Set(r.tries.map((x) => x.pid));
  return r.rosters.every((roster) => roster.some((id) => tried.has(id)) && roster.every((id) => tried.has(id) || !online.has(id)));
}

/** `retry`: the same round again after a skipped board, with a new question and a new pair. */
function startRound(g: Game, ctx: Ctx, n: number, sudden: boolean, retry = false) {
  const rosters: [string[], string[]] = [teamIds(g, 0), teamIds(g, 1)];
  const solo = together(g);
  if (!rosters[0].length || (!solo && !rosters[1].length)) return enter(g, ctx, 'lobby', null);
  // A new game opens with other players than the last one. After that nobody goes twice in a row, except that in teams
  // of two it is left to chance: strict turns would pair the same rivals every time.
  const first = n === 1 && !sudden && !retry;
  const before = g.round?.reps ?? [];
  const pick = (t: Team) => nextRep(g, ctx, rosters[t], first ? g.openers : rosters[t].length > 2 || retry ? before : []);
  const reps: [string | null, string | null] = solo ? [null, null] : [pick(0), pick(1)];
  const starter = solo ? nextRep(g, ctx, rosters[0], first ? g.openers : []) : null;
  if (first) g.openers = starter ? [starter] : (reps as string[]);
  const qid = pickQuestion(g, ctx, 'main', n - 1);
  g.round = {
    n, sudden, retry, qid, rosters, reps,
    mult: sudden ? 1 : multipliers(g)[n - 1],
    slots: questionOf(g, qid).answers.map(() => 0),
    strikes: 0, bank: 0, control: null, buzzTeam: null, silent: 0, tries: [], pos: starter ? rosters[0].indexOf(starter) : 0, award: null,
    rejects: [], paid: [], appeal: null,
  };
  emit(g, { t: 'intro' });
  enter(g, ctx, 'intro', TIMES.intro);
}

type Judged = { hit: true; idx: number } | { hit: false; why: 'wrong' | 'dup' };

function judge(g: Game, text: string, pid: string | null, how: Reject['how']): Judged {
  const r = g.round!;
  const q = questionOf(g, r.qid);
  const idx = matchAnswer(text, q.answers);
  if (idx < 0) {
    const team = teamOf(g, pid);
    if (pid && team !== null) r.rejects.push({ pid, team, text, how, done: false });
    return { hit: false, why: 'wrong' };
  }
  if (r.slots[idx]) return { hit: false, why: 'dup' };
  r.slots[idx] = 1;
  r.bank += q.answers[idx].points;
  emit(g, { t: 'correct', pid: pid ?? undefined, text, points: q.answers[idx].points });
  return { hit: true, idx };
}

function faceTurn(g: Game, ctx: Ctx, team: Team) {
  enter(g, ctx, 'face', paced(g, TIMES.face), g.round!.reps[team]);
}

function faceAnswer(g: Game, ctx: Ctx, team: Team, text: string | null) {
  const r = g.round!;
  const pid = r.reps[team] ?? undefined;
  const res = text === null ? null : judge(g, text, r.reps[team], 'face');
  if (!res?.hit) emit(g, { t: 'miss', pid, text: text ?? undefined, why: res ? res.why : 'time' });
  const idx = res?.hit ? res.idx : text === null ? -2 : -1;
  // Turns come in pairs, one per team, so both always get a go at the same question.
  const first = r.tries.length % 2 ? r.tries[r.tries.length - 1] : null;
  r.tries.push({ team, idx, pid: r.reps[team] });

  if (idx === 0) return takeControl(g, ctx, team);
  if (!first) return faceTurn(g, ctx, other(team)); // the opponent gets a chance to beat it
  if (first.idx >= 0) return takeControl(g, ctx, idx >= 0 && idx < first.idx ? team : first.team);
  if (idx >= 0) return takeControl(g, ctx, team);
  if (r.tries.length >= FACE_SILENT && r.tries.slice(-FACE_SILENT).every((x) => x.idx === -2)) return takeControl(g, ctx, first.team);
  // Both missed: the next player of each team, in the team's order, tries the same question. Offline players are passed
  // over. Only the start of a round is left to chance.
  for (const t of [0, 1] as Team[]) {
    const roster = r.rosters[t];
    const at = roster.indexOf(r.reps[t]!);
    const line = [...roster.slice(at + 1), ...roster.slice(0, at + 1)];
    r.reps[t] = line.find((id) => ctx.online.has(id)) ?? line[0];
    g.faced[r.reps[t]!] = (g.faced[r.reps[t]!] ?? 0) + 1;
  }
  faceTurn(g, ctx, first.team);
}

function takeControl(g: Game, ctx: Ctx, team: Team) {
  const r = g.round!;
  r.control = team;
  emit(g, { t: 'control', team });
  if (r.sudden) return awardRound(g, ctx, team, false);
  enter(g, ctx, 'choose', paced(g, TIMES.choose), r.reps[team]);
}

function choose(g: Game, ctx: Ctx, choice: 'play' | 'pass') {
  const r = g.round!;
  const team = choice === 'play' ? r.control! : other(r.control!);
  emit(g, { t: 'choice', choice, team: r.control!, pid: r.reps[r.control!] ?? undefined });
  r.control = team;
  r.pos = Math.max(0, r.rosters[team].indexOf(r.reps[team] ?? ''));
  nextTurn(g, ctx);
}

function nextTurn(g: Game, ctx: Ctx) {
  const r = g.round!;
  if (r.slots.every(Boolean)) return awardRound(g, ctx, r.control!, false);
  if (r.strikes >= 3) {
    if (together(g)) return awardRound(g, ctx, 0, false); // nobody to steal: keep what you found
    const thief = other(r.control!);
    emit(g, { t: 'steal', team: thief, pid: r.reps[thief] ?? undefined });
    return enter(g, ctx, 'steal', paced(g, TIMES.steal), r.reps[thief]);
  }
  const roster = r.rosters[r.control!];
  r.pos = (r.pos + 1) % roster.length;
  enter(g, ctx, 'play', paced(g, TIMES.turn), roster[r.pos]);
}

function playAnswer(g: Game, ctx: Ctx, text: string | null) {
  const r = g.round!;
  const res = text === null ? null : judge(g, text, g.turn, 'play');
  if (!res?.hit) {
    r.strikes++;
    emit(g, { t: 'strike', pid: g.turn ?? undefined, text: text ?? undefined, why: res ? res.why : 'time', strikes: r.strikes });
  }
  nextTurn(g, ctx);
}

function stealAnswer(g: Game, ctx: Ctx, text: string | null) {
  const r = g.round!;
  const thief = other(r.control!);
  const res = text === null ? null : judge(g, text, g.turn, 'steal');
  if (res?.hit) emit(g, { t: 'stolen', team: thief, pid: g.turn ?? undefined });
  else {
    const why = res ? res.why : 'time';
    emit(g, { t: 'defended', team: r.control!, pid: g.turn ?? undefined, text: text ?? undefined, why });
  }
  awardRound(g, ctx, res?.hit ? thief : r.control!, !!res?.hit);
}

function awardRound(g: Game, ctx: Ctx, team: Team, stolen: boolean) {
  const r = g.round!;
  // A sudden-death round only decides the winner; it doesn't pad the score.
  const points = r.sudden ? 0 : r.bank * r.mult;
  r.award = { team, points, stolen };
  g.scores[team] += points;
  enter(g, ctx, 'reveal', TIMES.revealFirst);
}

function revealStep(g: Game, ctx: Ctx) {
  const r = g.round!;
  const idx = r.slots.lastIndexOf(0);
  if (idx >= 0) {
    r.slots[idx] = 2;
    emit(g, { t: 'reveal' });
  }
  if (r.slots.includes(0)) return enter(g, ctx, 'reveal', TIMES.revealStep);
  emit(g, { t: 'roundEnd', team: r.award!.team, points: r.award!.points });
  enter(g, ctx, 'roundEnd', TIMES.roundEnd);
}

function afterRound(g: Game, ctx: Ctx) {
  const r = g.round!;
  const [a, b] = g.scores;
  if (together(g)) return r.n < multipliers(g).length ? startRound(g, ctx, r.n + 1, false) : wonGame(g, ctx, 0);
  if (r.sudden) return wonGame(g, ctx, r.award!.team);
  if (r.n < multipliers(g).length && Math.max(a, b) < TARGET_SCORE) return startRound(g, ctx, r.n + 1, false);
  if (a === b) return startRound(g, ctx, r.n + 1, true);
  wonGame(g, ctx, a > b ? 0 : 1);
}

// ----------------------------------------------------- "that should count" votes

/** Who decides: the other team, or everyone else when playing together. */
function voters(g: Game, ctx: Ctx, rej: { pid: string; team: Team }): string[] {
  return g.players.filter((p) => ctx.online.has(p.id) && (together(g) ? p.id !== rej.pid : sideOf(g, p) !== rej.team)).map((p) => p.id);
}

/** A tile can't be claimed twice, nor by a team that already banked it. */
const claimable = (r: Round, rej: Reject, slot: number) =>
  !r.paid.includes(slot) && !(r.slots[slot] === 1 && r.award!.team === rej.team);

/** True or false once it is decided, null while votes are still needed. */
function verdict(g: Game, ctx: Ctx, rej: { pid: string; team: Team }, { yes, no }: Appeal, force: boolean): boolean | null {
  if (force) return false;
  const seats = new Set([...voters(g, ctx, rej), ...yes, ...no]).size;
  if (yes.length * 2 > seats - (seats ? 0 : 1)) return true;
  return no.length * 2 < seats ? null : false;
}

/** Remembers a word this family decided should count. */
function learn(g: Game, qid: string, answer: string, text: string) {
  // A new object, not a change in place: that is how the hub notices there is a word to remember.
  g.extra = { ...g.extra, [qid]: [...(Object.hasOwn(g.extra, qid) ? g.extra[qid] : []), [answer, text]] };
}

function settleAppeal(g: Game, ctx: Ctx, force = false) {
  const r = g.round!;
  const { i, slot } = r.appeal!;
  const rej = r.rejects[i];
  const granted = verdict(g, ctx, rej, r.appeal!, force);
  if (granted === null) return; // still voting
  r.appeal = null;
  if (granted) {
    const answer = questionOf(g, r.qid).answers[slot];
    const points = answer.points * r.mult;
    const award = r.award!;
    let gain = points;
    if (rej.how === 'steal' && award.team !== rej.team) {
      // The steal was good after all, so the whole round changes hands.
      gain = award.points + (r.slots[slot] === 1 ? 0 : points);
      g.scores[award.team] -= award.points;
      r.award = { team: rej.team, points: gain, stolen: true };
    } else if (award.team === rej.team) award.points += points;
    g.scores[rej.team] += gain;
    r.slots[slot] = 1;
    r.paid.push(slot);
    learn(g, r.qid, answer.en, rej.text);
    emit(g, { t: 'appealYes', pid: rej.pid, team: rej.team, text: rej.text, points: gain });
  } else emit(g, { t: 'appealNo', pid: rej.pid, team: rej.team, text: rej.text });
  enter(g, ctx, 'roundEnd', TIMES.afterVote);
}

// -------------------------------------------------------------- fast money

function wonGame(g: Game, ctx: Ctx, team: Team) {
  g.winner = team;
  const blank = () => Array<FastAnswer | null>(FAST_QUESTIONS).fill(null);
  g.fast = {
    qids: Array.from({ length: FAST_QUESTIONS }, (_, i) => pickQuestion(g, ctx, 'fast', i)),
    volunteers: [], players: [], turn: 0, answers: [blank(), blank()], step: 0, jackpot: null,
  };
  emit(g, { t: 'win', team });
  enter(g, ctx, 'fmPick', TIMES.fmPick);
}

function confirmFast(g: Game, ctx: Ctx) {
  const f = g.fast!;
  const team = teamIds(g, g.winner!);
  if (!team.length) return enter(g, ctx, 'lobby', null);
  const volunteers = f.volunteers.filter((id) => team.includes(id));
  const rest = team.filter((id) => !volunteers.includes(id));
  rest.sort((x, y) => Number(ctx.online.has(y)) - Number(ctx.online.has(x)));
  const chosen = [...volunteers, ...rest];
  f.players = [chosen[0], chosen[1] ?? chosen[0]];
  enter(g, ctx, 'fmReady', TIMES.fmReady, f.players[0]);
}

function startFastTurn(g: Game, ctx: Ctx) {
  emit(g, { t: 'fmStart', pid: g.turn ?? undefined });
  enter(g, ctx, 'fmPlay', paced(g, TIMES.fm[g.fast!.turn]), g.turn);
}

function endFastTurn(g: Game, ctx: Ctx) {
  const f = g.fast!;
  if (f.turn === 0) {
    f.turn = 1;
    return enter(g, ctx, 'fmReady', TIMES.fmReady, f.players[1]);
  }
  enter(g, ctx, 'fmReveal', TIMES.fmRevealStep);
}

function fastAnswer(g: Game, ctx: Ctx, index: number, text: string): ActionResult {
  const f = g.fast!;
  if (!Number.isInteger(index) || index < 0 || index >= FAST_QUESTIONS) return { ok: false, error: 'bad' };
  const mine = f.answers[f.turn];
  if (mine[index]) return { ok: false, error: 'stale' };
  const q = questionOf(g, f.qids[index]);
  if (isList(text, q.answers)) return { ok: false, error: 'many' };
  const idx = matchAnswer(text, q.answers);
  if (f.turn === 1) {
    const first = f.answers[0][index];
    if (first && (idx >= 0 ? idx === first.idx : first.idx < 0 && sameText(text, first.text))) {
      return { ok: false, error: 'dup', duplicate: true };
    }
  }
  mine[index] = { text, idx, points: idx < 0 ? 0 : q.answers[idx].points };
  if (mine.every(Boolean)) endFastTurn(g, ctx);
  return { ok: true };
}

const fastTotal = (f: Fast, upTo = FAST_QUESTIONS * 2) =>
  [...f.answers[0], ...f.answers[1]].slice(0, upTo).reduce((s, a) => s + (a?.points ?? 0), 0);

function fastRevealStep(g: Game, ctx: Ctx) {
  const f = g.fast!;
  if (f.step < FAST_QUESTIONS * 2) {
    const cell = f.answers[f.step < FAST_QUESTIONS ? 0 : 1][f.step % FAST_QUESTIONS];
    f.step++;
    emit(g, { t: 'fmReveal', points: cell?.points ?? 0 });
    return enter(g, ctx, 'fmReveal', TIMES.fmRevealStep);
  }
  if (fastTotal(f) < JACKPOT && fastRejects(f).length) return enter(g, ctx, 'fmReview', TIMES.fmReview);
  finishFast(g, ctx);
}

function finishFast(g: Game, ctx: Ctx) {
  const f = g.fast!;
  f.jackpot = fastTotal(f) >= JACKPOT;
  emit(g, { t: f.jackpot ? 'jackpot' : 'fmLost', team: g.winner! });
  enter(g, ctx, 'over', null);
}

const fastCell = (f: Fast, cell: number) => f.answers[cell < FAST_QUESTIONS ? 0 : 1][cell % FAST_QUESTIONS];
/** Answers that were typed but scored nothing. */
const fastRejects = (f: Fast) => Array.from({ length: FAST_QUESTIONS * 2 }, (_, i) => i).filter((i) => (fastCell(f, i)?.idx ?? 0) < 0);
/** The two players can't both be paid for the same answer. */
const fastTaken = (f: Fast, cell: number, slot: number) => fastCell(f, (cell + FAST_QUESTIONS) % (FAST_QUESTIONS * 2))?.idx === slot;
const fastOwner = (g: Game, cell: number) => ({ pid: g.fast!.players[cell < FAST_QUESTIONS ? 0 : 1], team: g.winner! });

function settleFast(g: Game, ctx: Ctx, force = false) {
  const f = g.fast!;
  const { i, slot } = f.appeal!;
  const who = fastOwner(g, i);
  const granted = verdict(g, ctx, who, f.appeal!, force);
  if (granted === null) return;
  f.appeal = null;
  const cell = fastCell(f, i)!;
  if (granted) {
    const qid = f.qids[i % FAST_QUESTIONS];
    const answer = questionOf(g, qid).answers[slot];
    cell.idx = slot;
    cell.points = answer.points;
    learn(g, qid, answer.en, cell.text);
    emit(g, { t: 'appealYes', ...who, text: cell.text, points: answer.points });
  } else emit(g, { t: 'appealNo', ...who, text: cell.text });
  const more = fastTotal(f) < JACKPOT && fastRejects(f).some((c) => !fastCell(f, c)!.done);
  enter(g, ctx, 'fmReview', more ? TIMES.afterVote * 1.5 : TIMES.fmRevealStep * 1.5);
}

// -------------------------------------------------------------- public API

/** When the buzzers unlock. The second offer of a question has no wait: everyone has read it. */
const buzzAt = (g: Game) => (g.phase !== 'buzz' ? null : g.startedAt + (g.round!.silent ? 0 : TIMES.read));

const ANSWER_PHASES: Phase[] = ['face', 'play', 'steal', 'fmPlay', 'buzz', 'choose'];

export function isDue(g: Game, now: number): boolean {
  if (g.deadline === null || g.paused) return false;
  return now >= g.deadline + (ANSWER_PHASES.includes(g.phase) ? GRACE : 0);
}

/** Moves the game on if its clock ran out. One step per call; the next step gets a fresh clock. */
export function tick(g: Game, ctx: Ctx): boolean {
  if (!isDue(g, ctx.now)) return false;
  const r = g.round!;
  switch (g.phase) {
    case 'intro':
      if (together(g)) {
        r.control = 0;
        nextTurn(g, ctx);
      } else enter(g, ctx, 'buzz', TIMES.read + TIMES.buzz);
      break;
    case 'buzz':
      // Nobody buzzed. Offer it once more, then let chance pick who answers.
      if (++r.silent < 2) enter(g, ctx, 'buzz', TIMES.buzz);
      else {
        r.buzzTeam = ctx.rng() < 0.5 ? 0 : 1;
        faceTurn(g, ctx, r.buzzTeam);
      }
      break;
    case 'face':
      faceAnswer(g, ctx, r.tries.length % 2 ? other(r.buzzTeam!) : r.buzzTeam!, null);
      break;
    case 'choose':
      choose(g, ctx, 'play');
      break;
    case 'play':
      playAnswer(g, ctx, null);
      break;
    case 'steal':
      stealAnswer(g, ctx, null);
      break;
    case 'reveal':
      revealStep(g, ctx);
      break;
    case 'roundEnd':
      if (r.appeal) settleAppeal(g, ctx, true);
      else afterRound(g, ctx);
      break;
    case 'fmPick':
      confirmFast(g, ctx);
      break;
    case 'fmReady':
      startFastTurn(g, ctx);
      break;
    case 'fmPlay':
      endFastTurn(g, ctx);
      break;
    case 'fmReveal':
      fastRevealStep(g, ctx);
      break;
    case 'fmReview':
      if (g.fast!.appeal) settleFast(g, ctx, true);
      else finishFast(g, ctx);
      break;
  }
  return true;
}

export function join(g: Game, p: { id: string; token: string; name: string; team: Team }, ctx: Ctx): string | null {
  const key = p.name.toLowerCase();
  // Same name on a seat whose phone is gone: hand the seat back (e.g. link reopened in another browser).
  const seat = g.players.find((x) => x.name.toLowerCase() === key && !ctx.online.has(x.id));
  if (seat && g.phase !== 'lobby') {
    seat.token = p.token;
    return seat.id;
  }
  if (g.players.length >= MAX_PLAYERS) return null;
  let name = p.name;
  for (let i = 2; g.players.some((x) => x.name.toLowerCase() === name.toLowerCase()); i++) name = `${p.name} ${i}`;
  g.players.push({ ...p, name });
  if (!g.creator) g.creator = p.id;
  return p.id;
}

const BETWEEN: Phase[] = ['lobby', 'roundEnd', 'over'];

function removePlayer(g: Game, pid: string) {
  g.players = g.players.filter((p) => p.id !== pid);
  if (g.creator === pid) g.creator = g.players[0]?.id ?? '';
}

/** The creator, or the longest-seated connected player while the creator's phone is offline. */
export function hostId(g: Game, online: Set<string>): string {
  if (!g.creator || online.has(g.creator)) return g.creator;
  return g.players.find((p) => online.has(p.id))?.id ?? g.creator;
}

export function act(g: Game, pid: string, a: Action, ctx: Ctx): ActionResult {
  const me = g.players.find((p) => p.id === pid);
  if (!me) return { ok: false, error: 'seat' };
  const ok: ActionResult = { ok: true };
  const no = (error: string): ActionResult => ({ ok: false, error });
  const isHost = hostId(g, ctx.online) === pid || g.creator === pid;
  const r = g.round;
  if (g.paused && !['resume', 'toLobby', 'teamName'].includes(a.type)) return no('paused');

  switch (a.type) {
    case 'pause':
      if (g.phase === 'lobby' || g.phase === 'over') return no('stale');
      if (g.deadline !== null && ctx.now >= g.deadline) return no('late'); // too late to save this turn
      g.paused = { by: me.name, at: ctx.now };
      return ok;
    case 'resume': {
      if (!g.paused) return no('stale');
      const lost = ctx.now - g.paused.at;
      g.startedAt += lost;
      if (g.deadline !== null) g.deadline += lost;
      g.paused = null;
      return ok;
    }
    case 'start':
      if (!isHost || g.phase !== 'lobby') return no('stale');
      if (!teamIds(g, 0).length || (!together(g) && !teamIds(g, 1).length)) return no('teams');
      newGame(g, ctx);
      return ok;
    case 'next':
      if (isHost && g.phase === 'fmReview' && !g.fast!.appeal) {
        finishFast(g, ctx);
        return ok;
      }
      if (!isHost || g.phase !== 'roundEnd' || r!.appeal) return no('stale');
      afterRound(g, ctx);
      return ok;
    case 'rematch':
      if (!isHost || g.phase !== 'over') return no('stale');
      newGame(g, ctx);
      return ok;
    case 'toLobby':
      if (!isHost || g.phase === 'lobby') return no('stale');
      g.scores = [0, 0];
      g.round = null;
      g.fast = null;
      g.winner = null;
      enter(g, ctx, 'lobby', null);
      return ok;
    case 'buzz': {
      if (g.phase !== 'buzz' || a.turnId !== g.turnId) return no('late');
      const team = r!.reps[0] === pid ? 0 : r!.reps[1] === pid ? 1 : null;
      if (team === null) return no('stale');
      if (ctx.now < buzzAt(g)!) return no('early');
      r!.buzzTeam = team;
      emit(g, { t: 'buzz', pid, team });
      faceTurn(g, ctx, team);
      return ok;
    }
    case 'choose':
      if (g.phase !== 'choose' || g.turn !== pid || a.turnId !== g.turnId) return no('stale');
      if (a.choice !== 'play' && a.choice !== 'pass') return no('bad');
      choose(g, ctx, a.choice);
      return ok;
    case 'answer': {
      if (g.turn !== pid || a.turnId !== g.turnId) return no('stale');
      const text = cleanText(a.text, 40);
      if (!text) return no('empty');
      if (!['face', 'play', 'steal'].includes(g.phase)) return no('stale');
      if (isList(text, questionOf(g, r!.qid).answers)) return no('many'); // same turn, same clock
      if (g.phase === 'face') faceAnswer(g, ctx, r!.reps[0] === pid ? 0 : 1, text);
      else if (g.phase === 'play') playAnswer(g, ctx, text);
      else if (g.phase === 'steal') stealAnswer(g, ctx, text);
      else return no('stale');
      return ok;
    }
    case 'skip':
      if (a.turnId !== g.turnId || !canSkip(g, ctx.online)) return no('stale');
      emit(g, { t: 'skip', pid });
      startRound(g, ctx, r!.n, r!.sudden, true);
      return ok;
    case 'volunteer': {
      const f = g.fast;
      if (g.phase !== 'fmPick' || !f || sideOf(g, me) !== g.winner) return no('stale');
      f.volunteers = f.volunteers.filter((id) => id !== pid);
      if (a.on) {
        if (f.volunteers.length >= 2) return no('full');
        f.volunteers.push(pid);
      }
      return ok;
    }
    case 'fmConfirm':
      if (!isHost || g.phase !== 'fmPick') return no('stale');
      confirmFast(g, ctx);
      return ok;
    case 'fmGo':
      if (g.phase !== 'fmReady' || g.turn !== pid) return no('stale');
      startFastTurn(g, ctx);
      return ok;
    case 'fmAnswer': {
      if (g.phase !== 'fmPlay' || g.turn !== pid || a.turnId !== g.turnId) return no('stale');
      const text = cleanText(a.text, 40);
      return text ? fastAnswer(g, ctx, a.index, text) : no('empty');
    }
    case 'settings': {
      if (!isHost || g.phase !== 'lobby' || !a.patch || typeof a.patch !== 'object') return no('stale');
      for (const key of Object.keys(SETTING_OPTIONS) as (keyof Settings)[]) {
        const value = a.patch[key];
        if (value === undefined) continue;
        if (!(SETTING_OPTIONS[key] as string[]).includes(value)) return no('bad');
        if (value === 'family' && !g.family) return no('bad');
        g.settings = { ...g.settings, [key]: value };
      }
      return ok;
    }
    case 'appeal': {
      if (g.phase === 'fmReview') {
        const f = g.fast!;
        if (f.appeal || sideOf(g, me) !== g.winner || fastTotal(f) >= JACKPOT) return no('stale');
        if (!fastRejects(f).includes(a.i) || fastCell(f, a.i)!.done) return no('stale');
        const { answers } = questionOf(g, f.qids[a.i % FAST_QUESTIONS]);
        if (!Number.isInteger(a.slot) || a.slot < 0 || a.slot >= answers.length || fastTaken(f, a.i, a.slot)) return no('counted');
        fastCell(f, a.i)!.done = true;
        f.appeal = { i: a.i, slot: a.slot, by: pid, yes: [], no: [] };
        emit(g, { t: 'appeal', ...fastOwner(g, a.i), text: fastCell(f, a.i)!.text });
        enter(g, ctx, 'fmReview', TIMES.vote);
        settleFast(g, ctx);
        return ok;
      }
      if (g.phase !== 'roundEnd' || r!.sudden || r!.appeal) return no('stale');
      const rej = Number.isInteger(a.i) ? r!.rejects[a.i] : undefined;
      if (!rej || rej.done || sideOf(g, me) !== rej.team) return no('stale');
      if (!Number.isInteger(a.slot) || a.slot < 0 || a.slot >= r!.slots.length || !claimable(r!, rej, a.slot)) return no('counted');
      rej.done = true;
      r!.appeal = { i: a.i, slot: a.slot, by: pid, yes: [], no: [] };
      emit(g, { t: 'appeal', pid: rej.pid, team: rej.team, text: rej.text });
      enter(g, ctx, 'roundEnd', TIMES.vote);
      settleAppeal(g, ctx);
      return ok;
    }
    case 'vote': {
      const fast = g.phase === 'fmReview';
      const ap = g.phase === 'roundEnd' ? r!.appeal : fast ? g.fast!.appeal : null;
      if (!ap || !voters(g, ctx, fast ? fastOwner(g, ap.i) : r!.rejects[ap.i]).includes(pid) || ap.yes.includes(pid) || ap.no.includes(pid)) return no('stale');
      (a.yes === true ? ap.yes : ap.no).push(pid);
      if (fast) settleFast(g, ctx);
      else settleAppeal(g, ctx);
      return ok;
    }
    case 'teamName':
      if (g.creator !== pid || (a.team !== 0 && a.team !== 1)) return no('stale');
      g.teamNames[a.team] = cleanText(a.name, 18);
      return ok;
    case 'setTeam':
      if (!BETWEEN.includes(g.phase) || (a.team !== 0 && a.team !== 1)) return no('stale');
      // Move to the end of the list so the new team's batting order stays put.
      g.players = [...g.players.filter((p) => p.id !== pid), { ...me, team: a.team }];
      return ok;
    case 'shuffleTeams':
      if (!isHost || g.phase !== 'lobby' || together(g) || g.players.length < 3) return no('stale');
      shuffleTeams(g, ctx);
      return ok;
    case 'leave':
      if (!BETWEEN.includes(g.phase)) return no('stale');
      removePlayer(g, pid);
      return ok;
    case 'remove':
      if (g.creator !== pid || a.pid === pid || !BETWEEN.includes(g.phase)) return no('stale');
      removePlayer(g, a.pid);
      return ok;
    default:
      return no('bad');
  }
}

// ------------------------------------------------------- what a phone may see

/** Stands in for a player id when a TV is watching: it never has a turn, so it never gets a secret. */
export const TV = 'tv';

function wrongGuesses(r: Round) {
  const seen = new Map<string, { es: string; en: string }>();
  for (const x of [...r.rejects].reverse()) {
    const both = bothLanguages(x.text);
    const key = normalize(both.es); // "dog" and "perro" are one guess
    if (!seen.has(key)) seen.set(key, both);
  }
  return [...seen.values()];
}

export function viewFor(g: Game, pid: string, online: Set<string>, now: number, cheers: Cheer[] = []): View {
  const r = g.round;
  const q = r ? questionOf(g, r.qid) : null;
  const board: Slot[] = r
    ? r.slots.map((s, i) => {
        const a = q!.answers[i];
        return s ? { es: a.es, en: a.en, points: a.points, guessed: s === 1 } : null;
      })
    : [];
  return {
    v: g.v, now, code: g.code, you: pid, creator: g.creator,
    isHost: hostId(g, online) === pid || g.creator === pid,
    phase: g.phase, turnId: g.turnId, turn: g.turn, turnTeam: teamOf(g, g.turn),
    startedAt: g.startedAt, deadline: g.deadline, buzzAt: buzzAt(g), paused: g.paused,
    teamNames: g.teamNames, scores: g.scores,
    players: g.players.map((p) => ({ id: p.id, name: p.name, team: sideOf(g, p), online: online.has(p.id) })),
    round: r && {
      n: r.n, sudden: r.sudden, mult: r.mult, retry: !!r.retry, canSkip: canSkip(g, online), board,
      question: g.phase === 'intro' ? null : q!.q,
      strikes: r.strikes, bank: r.bank, control: r.control, reps: r.reps, rosters: r.rosters, award: r.award,
      last: r.sudden || r.n >= multipliers(g).length || (!together(g) && Math.max(...g.scores) >= TARGET_SCORE),
      wrong: wrongGuesses(r),
      rejects: g.phase === 'roundEnd' && !r.sudden ? r.rejects : [], paid: r.paid, appeal: r.appeal,
    },
    fast: g.fast && fastView(g, g.fast, pid),
    winner: g.winner,
    events: g.events,
    settings: g.settings, family: g.family ? g.familyName : null, tv: online.has(TV), cheers,
    // The question on screen (or coming up) is left out until its round is over.
    seen: g.phase === 'over' || g.phase === 'lobby' ? g.used : [],
  };
}

function fastView(g: Game, f: Fast, pid: string): NonNullable<View['fast']> {
  const active = g.phase === 'fmPlay' && g.turn === pid;
  const review = g.phase === 'fmReview';
  const revealing = g.phase === 'fmReveal' || review || g.phase === 'over';
  // Until Player 1 is done, only Player 1 may read the questions.
  const showQuestions = active || revealing || (g.phase === 'fmPlay' && f.turn === 1);
  const cells = ([0, 1] as const).map((t) =>
    f.answers[t].map((a, i): FastCell | null => {
      if (!revealing || t * FAST_QUESTIONS + i >= f.step) return null;
      const m = a && a.idx >= 0 ? questionOf(g, f.qids[i]).answers[a.idx] : null;
      return { text: a?.text ?? '', points: a?.points ?? 0, match: m && { es: m.es, en: m.en } };
    }),
  ) as [(FastCell | null)[], (FastCell | null)[]];
  return {
    volunteers: f.volunteers, players: f.players, turn: f.turn, seconds: Math.round(paced(g, TIMES.fm[f.turn]) / 1000), step: f.step, jackpot: f.jackpot, cells,
    questions: showQuestions ? f.qids.map((id) => questionOf(g, id).q) : null,
    mine: active ? f.answers[f.turn].map((a) => a?.text ?? null) : null,
    answered: f.answers[f.turn].filter(Boolean).length,
    total: revealing ? fastTotal(f, f.step) : 0,
    review: review
      ? {
          rejects: fastRejects(f).map((cell) => ({ cell, pid: fastOwner(g, cell).pid, text: fastCell(f, cell)!.text, done: !!fastCell(f, cell)!.done })),
          boards: f.qids.map((id, i) =>
            // Only what is needed to choose from; a tile the other player already has counts as taken.
            fastRejects(f).some((c) => c % FAST_QUESTIONS === i)
              ? questionOf(g, id).answers.map((a, slot) => ({ es: a.es, en: a.en, points: a.points, guessed: f.answers.some((side) => side[i]?.idx === slot) }))
              : null,
          ),
          appeal: f.appeal ?? null,
        }
      : null,
    top:
      g.phase === 'over'
        ? f.qids.map((id) => {
            const { es, en, points } = questionOf(g, id).answers[0];
            return { es, en, points };
          })
        : null,
  };
}
