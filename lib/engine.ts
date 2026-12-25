// SERVER ONLY. The whole rulebook as a deterministic state machine: no I/O, no timers.
// Hosts call `tick` when a deadline has passed and `act` when a player does something.
import { matchAnswer, sameText } from './match';
import { getQuestion, isQuestionId, questions } from './questions';
import type { Action, ActionResult, FastCell, GameEvent, Phase, Slot, Team, View } from './types';

export const TIMES = {
  intro: 4500,
  buzz: 20000,
  face: 15000,
  choose: 15000,
  turn: 30000,
  steal: 30000,
  revealStep: 1000,
  revealFirst: 2200,
  roundEnd: 30000,
  fmPick: 60000,
  fmReady: 20000,
  fm: [20000, 25000],
  fmRevealStep: 2300,
};
/** Extra time after the clock hits zero for answers already travelling over the network. */
export const GRACE = 700;
export const TARGET_SCORE = 300;
export const JACKPOT = 200;
export const MAX_PLAYERS = 24;
const MULTIPLIERS = [1, 1, 2, 3];
const FACE_TRIES = 3; // attempts per face-off player before the buzz winner takes control
const FAST_QUESTIONS = 5;

export interface Player {
  id: string;
  token: string;
  name: string;
  team: Team;
}

interface FaceTry {
  team: Team;
  idx: number;
}

interface Round {
  n: number;
  sudden: boolean;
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
}

interface FastAnswer {
  text: string;
  idx: number;
  points: number;
}

interface Fast {
  qids: string[];
  volunteers: string[];
  players: string[];
  turn: 0 | 1;
  answers: [(FastAnswer | null)[], (FastAnswer | null)[]];
  step: number;
  jackpot: boolean | null;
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
  scores: [number, number];
  repIdx: [number, number];
  round: Round | null;
  fast: Fast | null;
  winner: Team | null;
  events: GameEvent[];
  seq: number;
}

export interface Ctx {
  now: number;
  rng: () => number;
  online: Set<string>;
}

const other = (t: Team): Team => (t === 0 ? 1 : 0);
const teamOf = (g: Game, pid: string | null) => g.players.find((p) => p.id === pid)?.team ?? null;
const teamIds = (g: Game, t: Team) => g.players.filter((p) => p.team === t).map((p) => p.id);
const cleanText = (s: unknown, max: number) =>
  String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const cleanName = (s: unknown) => cleanText(s, 16);

export function createGame(code: string, avoid: unknown[], now: number): Game {
  return {
    code, v: 0, creator: '', teamNames: ['', ''], players: [],
    used: avoid.filter(isQuestionId).slice(-200),
    phase: 'lobby', turnId: 0, turn: null, startedAt: now, deadline: null,
    scores: [0, 0], repIdx: [0, 0], round: null, fast: null, winner: null, events: [], seq: 0,
  };
}

function emit(g: Game, e: Omit<GameEvent, 'n'>) {
  g.events = [...g.events, { n: ++g.seq, ...e }].slice(-8);
}

function enter(g: Game, ctx: Ctx, phase: Phase, ms: number | null, turn: string | null = null) {
  g.phase = phase;
  g.turn = turn;
  g.turnId++;
  g.startedAt = ctx.now;
  g.deadline = ms === null ? null : ctx.now + ms;
}

function pickQuestion(g: Game, ctx: Ctx, kind: 'main' | 'fast'): string {
  const pool = questions.filter((q) => q.kind === kind);
  let fresh = pool.filter((q) => !g.used.includes(q.id));
  if (!fresh.length) {
    // Everything has been played here: forget the older half, keep the recent ones blocked.
    const played = g.used.filter((id) => pool.some((q) => q.id === id));
    const forget = new Set(played.slice(0, Math.ceil(played.length / 2)));
    g.used = g.used.filter((id) => !forget.has(id));
    fresh = pool.filter((q) => forget.has(q.id));
  }
  const id = fresh[Math.floor(ctx.rng() * fresh.length)].id;
  g.used = [...g.used.filter((x) => x !== id), id];
  return id;
}

// ------------------------------------------------------------------ rounds

function newGame(g: Game, ctx: Ctx) {
  g.scores = [0, 0];
  g.round = null;
  g.fast = null;
  g.winner = null;
  emit(g, { t: 'start' });
  startRound(g, ctx, 1, false);
}

function startRound(g: Game, ctx: Ctx, n: number, sudden: boolean) {
  const rosters: [string[], string[]] = [teamIds(g, 0), teamIds(g, 1)];
  if (!rosters[0].length || !rosters[1].length) return enter(g, ctx, 'lobby', null);
  const reps = ([0, 1] as Team[]).map((t) => rosters[t][g.repIdx[t]++ % rosters[t].length]) as [string, string];
  const qid = pickQuestion(g, ctx, 'main');
  g.round = {
    n, sudden, qid, rosters, reps,
    mult: sudden ? 1 : MULTIPLIERS[n - 1],
    slots: getQuestion(qid).answers.map(() => 0),
    strikes: 0, bank: 0, control: null, buzzTeam: null, silent: 0, tries: [], pos: 0, award: null,
  };
  emit(g, { t: 'intro' });
  enter(g, ctx, 'intro', TIMES.intro);
}

type Judged = { hit: true; idx: number } | { hit: false; why: 'wrong' | 'dup' };

function judge(g: Game, text: string, pid: string | null): Judged {
  const r = g.round!;
  const q = getQuestion(r.qid);
  const idx = matchAnswer(text, q.answers);
  if (idx < 0) return { hit: false, why: 'wrong' };
  if (r.slots[idx]) return { hit: false, why: 'dup' };
  r.slots[idx] = 1;
  r.bank += q.answers[idx].points;
  emit(g, { t: 'correct', pid: pid ?? undefined, text, points: q.answers[idx].points });
  return { hit: true, idx };
}

function faceTurn(g: Game, ctx: Ctx, team: Team) {
  enter(g, ctx, 'face', TIMES.face, g.round!.reps[team]);
}

function faceAnswer(g: Game, ctx: Ctx, team: Team, text: string | null) {
  const r = g.round!;
  const pid = r.reps[team] ?? undefined;
  const res = text === null ? null : judge(g, text, r.reps[team]);
  if (!res?.hit) emit(g, { t: 'miss', pid, text: text ?? undefined, why: res ? res.why : 'time' });
  const idx = res?.hit ? res.idx : -1;
  const first = r.tries[0];
  r.tries.push({ team, idx });

  if (idx === 0) return takeControl(g, ctx, team);
  if (!first) return faceTurn(g, ctx, other(team)); // the opponent gets a chance to beat it
  if (r.tries.length === 2 && first.idx >= 0) {
    return takeControl(g, ctx, idx >= 0 && idx < first.idx ? team : first.team);
  }
  if (idx >= 0) return takeControl(g, ctx, team);
  if (r.tries.length >= FACE_TRIES * 2) return takeControl(g, ctx, first.team);
  faceTurn(g, ctx, other(team));
}

function takeControl(g: Game, ctx: Ctx, team: Team) {
  const r = g.round!;
  r.control = team;
  emit(g, { t: 'control', team });
  if (r.sudden) return awardRound(g, ctx, team, false);
  enter(g, ctx, 'choose', TIMES.choose, r.reps[team]);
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
    const thief = other(r.control!);
    emit(g, { t: 'steal', team: thief, pid: r.reps[thief] ?? undefined });
    return enter(g, ctx, 'steal', TIMES.steal, r.reps[thief]);
  }
  const roster = r.rosters[r.control!];
  r.pos = (r.pos + 1) % roster.length;
  enter(g, ctx, 'play', TIMES.turn, roster[r.pos]);
}

function playAnswer(g: Game, ctx: Ctx, text: string | null) {
  const r = g.round!;
  const res = text === null ? null : judge(g, text, g.turn);
  if (!res?.hit) {
    r.strikes++;
    emit(g, { t: 'strike', pid: g.turn ?? undefined, text: text ?? undefined, why: res ? res.why : 'time', strikes: r.strikes });
  }
  nextTurn(g, ctx);
}

function stealAnswer(g: Game, ctx: Ctx, text: string | null) {
  const r = g.round!;
  const thief = other(r.control!);
  const res = text === null ? null : judge(g, text, g.turn);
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
  if (r.sudden) return wonGame(g, ctx, r.award!.team);
  if (r.n < MULTIPLIERS.length && Math.max(a, b) < TARGET_SCORE) return startRound(g, ctx, r.n + 1, false);
  if (a === b) return startRound(g, ctx, r.n + 1, true);
  wonGame(g, ctx, a > b ? 0 : 1);
}

// -------------------------------------------------------------- fast money

function wonGame(g: Game, ctx: Ctx, team: Team) {
  g.winner = team;
  const blank = () => Array<FastAnswer | null>(FAST_QUESTIONS).fill(null);
  g.fast = {
    qids: Array.from({ length: FAST_QUESTIONS }, () => pickQuestion(g, ctx, 'fast')),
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
  enter(g, ctx, 'fmPlay', TIMES.fm[g.fast!.turn], g.turn);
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
  const q = getQuestion(f.qids[index]);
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
  f.jackpot = fastTotal(f) >= JACKPOT;
  emit(g, { t: f.jackpot ? 'jackpot' : 'fmLost', team: g.winner! });
  enter(g, ctx, 'over', null);
}

// -------------------------------------------------------------- public API

const ANSWER_PHASES: Phase[] = ['face', 'play', 'steal', 'fmPlay', 'buzz', 'choose'];

export function isDue(g: Game, now: number): boolean {
  if (g.deadline === null) return false;
  return now >= g.deadline + (ANSWER_PHASES.includes(g.phase) ? GRACE : 0);
}

/** Moves the game on if its clock ran out. One step per call; the next step gets a fresh clock. */
export function tick(g: Game, ctx: Ctx): boolean {
  if (!isDue(g, ctx.now)) return false;
  const r = g.round!;
  switch (g.phase) {
    case 'intro':
      enter(g, ctx, 'buzz', TIMES.buzz);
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
      afterRound(g, ctx);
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

  switch (a.type) {
    case 'start':
      if (!isHost || g.phase !== 'lobby') return no('stale');
      if (!teamIds(g, 0).length || !teamIds(g, 1).length) return no('teams');
      newGame(g, ctx);
      return ok;
    case 'next':
      if (!isHost || g.phase !== 'roundEnd') return no('stale');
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
      if (g.phase === 'face') faceAnswer(g, ctx, r!.reps[0] === pid ? 0 : 1, text);
      else if (g.phase === 'play') playAnswer(g, ctx, text);
      else if (g.phase === 'steal') stealAnswer(g, ctx, text);
      else return no('stale');
      return ok;
    }
    case 'volunteer': {
      const f = g.fast;
      if (g.phase !== 'fmPick' || !f || me.team !== g.winner) return no('stale');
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
    case 'teamName':
      if (g.creator !== pid || (a.team !== 0 && a.team !== 1)) return no('stale');
      g.teamNames[a.team] = cleanText(a.name, 18);
      return ok;
    case 'setTeam':
      if (!BETWEEN.includes(g.phase) || (a.team !== 0 && a.team !== 1)) return no('stale');
      // Move to the end of the list so the new team's batting order stays put.
      g.players = [...g.players.filter((p) => p.id !== pid), { ...me, team: a.team }];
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

export function viewFor(g: Game, pid: string, online: Set<string>, now: number): View {
  const r = g.round;
  const q = r ? getQuestion(r.qid) : null;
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
    startedAt: g.startedAt, deadline: g.deadline,
    teamNames: g.teamNames, scores: g.scores,
    players: g.players.map(({ id, name, team }) => ({ id, name, team, online: online.has(id) })),
    round: r && {
      n: r.n, sudden: r.sudden, mult: r.mult, board,
      question: g.phase === 'intro' ? null : q!.q,
      strikes: r.strikes, bank: r.bank, control: r.control, reps: r.reps, rosters: r.rosters, award: r.award,
    },
    fast: g.fast && fastView(g, g.fast, pid),
    winner: g.winner,
    events: g.events,
    // The question on screen (or coming up) is left out until its round is over.
    seen: g.phase === 'over' || g.phase === 'lobby' ? g.used : [],
  };
}

function fastView(g: Game, f: Fast, pid: string): NonNullable<View['fast']> {
  const active = g.phase === 'fmPlay' && g.turn === pid;
  const revealing = g.phase === 'fmReveal' || g.phase === 'over';
  // Until Player 1 is done, only Player 1 may read the questions.
  const showQuestions = active || revealing || (g.phase === 'fmPlay' && f.turn === 1);
  const cells = ([0, 1] as const).map((t) =>
    f.answers[t].map((a, i): FastCell | null => {
      if (!revealing || t * FAST_QUESTIONS + i >= f.step) return null;
      const m = a && a.idx >= 0 ? getQuestion(f.qids[i]).answers[a.idx] : null;
      return { text: a?.text ?? '', points: a?.points ?? 0, match: m && { es: m.es, en: m.en } };
    }),
  ) as [(FastCell | null)[], (FastCell | null)[]];
  return {
    volunteers: f.volunteers, players: f.players, turn: f.turn, step: f.step, jackpot: f.jackpot, cells,
    questions: showQuestions ? f.qids.map((id) => getQuestion(id).q) : null,
    mine: active ? f.answers[f.turn].map((a) => a?.text ?? null) : null,
    answered: f.answers[f.turn].filter(Boolean).length,
    total: revealing ? fastTotal(f, f.step) : 0,
    top:
      g.phase === 'over'
        ? f.qids.map((id) => {
            const { es, en, points } = getQuestion(id).answers[0];
            return { es, en, points };
          })
        : null,
  };
}
