import { describe, expect, it } from 'vitest';
import { act, createGame, GRACE, join, tick, viewFor, type Ctx, type Game } from '../lib/engine';
import { getQuestion, questions } from '../lib/questions';
import type { Action, Team } from '../lib/types';

function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Sim {
  now = 1_000_000;
  rng: () => number;
  g: Game;
  online: Set<string>;
  constructor(teams: [number, number], seed = 1, avoid: string[] = []) {
    this.rng = mulberry(seed);
    this.g = createGame('TEST', avoid, this.now);
    this.online = new Set();
    for (const t of [0, 1] as Team[]) for (let i = 0; i < teams[t]; i++) this.join(`${'ab'[t]}${i + 1}`, t);
  }
  people?: () => number = () => 0; // players go in the order they joined, unless a test wants chance
  get ctx(): Ctx {
    return { now: this.now, rng: this.rng, online: this.online, people: this.people };
  }
  join(id: string, team: Team) {
    join(this.g, { id, token: id, name: id, team }, this.ctx);
    this.online.add(id);
  }
  act(pid: string, a: Action) {
    return act(this.g, pid, a, this.ctx);
  }
  expire() {
    this.now = this.g.deadline! + GRACE;
    expect(tick(this.g, this.ctx)).toBe(true);
  }
  skipTo(phase: string) {
    for (let i = 0; this.g.phase !== phase; i++) {
      if (i > 60) throw new Error(`never reached ${phase}, stuck in ${this.g.phase}`);
      this.expire();
    }
  }
  say(text: string) {
    return this.act(this.g.turn!, { type: 'answer', turnId: this.g.turnId, text });
  }
  answer(i: number) {
    return this.say(getQuestion(this.g.round!.qid).answers[i].en);
  }
  buzz(team: Team) {
    this.now += 5000;
    return this.act(this.g.round!.reps[team]!, { type: 'buzz', turnId: this.g.turnId });
  }
  start() {
    expect(this.act('a1', { type: 'start' }).ok).toBe(true);
    this.skipTo('buzz');
  }
  /** Play (not pass) with team A in control after hitting #1. */
  control() {
    this.start();
    this.buzz(0);
    this.answer(0);
    this.act('a1', { type: 'choose', turnId: this.g.turnId, choice: 'play' });
  }
}
const WRONG = 'zzqxj';

describe('face-off', () => {
  it('first buzz wins; the second is told it was late', () => {
    const s = new Sim([2, 2]);
    s.start();
    const turnId = s.g.turnId;
    s.now += 4999;
    expect(s.act('a1', { type: 'buzz', turnId })).toEqual({ ok: false, error: 'early' }); // time to read first
    s.now += 1;
    expect(s.act('b1', { type: 'buzz', turnId }).ok).toBe(true);
    expect(s.act('a1', { type: 'buzz', turnId })).toEqual({ ok: false, error: 'late' });
    expect(s.g.turn).toBe('b1');
    expect(s.act('a2', { type: 'buzz', turnId }).ok).toBe(false);
  });
  it('#1 answer takes control at once', () => {
    const s = new Sim([2, 2]);
    s.start();
    s.buzz(1);
    s.answer(0);
    expect(s.g.phase).toBe('choose');
    expect(s.g.round!.control).toBe(1);
    expect(s.g.turn).toBe('b1');
  });
  it('higher-ranked answer wins', () => {
    for (const [first, second, winner] of [[3, 1, 1], [1, 3, 0], [2, -1, 0], [-1, 2, 1]]) {
      const s = new Sim([2, 2]);
      s.start();
      s.buzz(0);
      first < 0 ? s.say(WRONG) : s.answer(first);
      expect(s.g.turn).toBe('b1');
      second < 0 ? s.say(WRONG) : s.answer(second);
      expect(s.g.phase).toBe('choose');
      expect(s.g.round!.control).toBe(winner);
    }
  });
  it('when both miss, the next player of each team tries the same question', () => {
    const s = new Sim([3, 2]);
    s.start();
    const { qid } = s.g.round!;
    s.buzz(1);
    const order = [];
    for (let i = 0; i < 8; i++) {
      order.push(s.g.turn);
      s.say(WRONG);
    }
    expect(order).toEqual(['b1', 'a1', 'b2', 'a2', 'b1', 'a3', 'b2', 'a1']);
    expect(s.g.round!.qid).toBe(qid);
    s.say(WRONG); // b1
    s.answer(4); // a2: both teams have had their turn
    expect(s.g.round!.control).toBe(0);
    expect(s.g.phase).toBe('choose');
    expect(s.g.turn).toBe('a2');
    s.act('a2', { type: 'choose', turnId: s.g.turnId, choice: 'play' });
    expect(s.g.turn).toBe('a3');
  });
  it('a later pair still lets the other team beat the answer', () => {
    for (const [reply, control] of [[1, 1], [4, 0], [-1, 0]]) {
      const s = new Sim([2, 2]);
      s.start();
      s.buzz(0);
      s.say(WRONG);
      s.say(WRONG);
      s.answer(3);
      expect(s.g.turn).toBe('b2');
      if (reply < 0) s.say(WRONG);
      else s.answer(reply);
      expect(s.g.round!.control).toBe(control);
    }
  });
  it('passes over offline players, and the next round goes on from there', () => {
    const s = new Sim([3, 1]);
    s.start();
    s.buzz(0);
    s.online.delete('a2');
    s.say(WRONG);
    s.say(WRONG);
    expect(s.g.round!.reps).toEqual(['a3', 'b1']);
    s.answer(0);
    s.skipTo('roundEnd');
    s.g.scores = [0, 0];
    s.act('a1', { type: 'next' });
    expect(s.g.round!.reps).toEqual(['a1', 'b1']);
  });
  it('asks for just one answer when several are typed: no strike, same clock, right or wrong', () => {
    const s = new Sim([2, 2]);
    s.start();
    s.buzz(0);
    const { answers } = getQuestion(s.g.round!.qid);
    const before = JSON.stringify(s.g);
    for (const text of [`${answers[1].en}, ${answers[2].en}, zzqxj`, 'zzqxj, wwkkp']) {
      expect(s.say(text)).toEqual({ ok: false, error: 'many' });
      expect(JSON.stringify(s.g)).toBe(before);
    }
    s.answer(0);
    expect(s.g.phase).toBe('choose');
  });
  it('offers to skip a question nobody can answer, once everyone has tried', () => {
    const s = new Sim([3, 2]);
    s.start();
    const { qid } = s.g.round!;
    const offered = () => viewFor(s.g, 'b2', s.online, s.now).round!.canSkip;
    s.buzz(0);
    for (let i = 0; i < 6; i++) { // three pairs, so that a3 has had a turn too
      expect(offered()).toBe(i === 5 ? true : false);
      expect(s.act('b2', { type: 'skip', turnId: s.g.turnId }).ok).toBe(i === 5);
      if (i === 5) break;
      s.say(WRONG);
    }
    expect(s.g.phase).toBe('intro');
    expect(s.g.round).toMatchObject({ n: 1, mult: 1, retry: true, tries: [], strikes: 0 });
    expect(s.g.round!.qid).not.toBe(qid);
    expect(s.g.scores).toEqual([0, 0]);
    expect(offered()).toBe(false);
    s.skipTo('buzz');
    s.buzz(1);
    s.answer(0);
    expect(s.g.phase).toBe('choose');
  });
  it('a skipped question brings another pair, and offline players are not waited for', () => {
    const s = new Sim([2, 3]);
    s.start();
    s.online.delete('b3');
    s.buzz(1);
    for (let i = 0; i < 4; i++) s.say(WRONG);
    const before = [...s.g.round!.reps];
    expect(s.act('a1', { type: 'skip', turnId: s.g.turnId }).ok).toBe(true);
    for (const t of [0, 1]) expect(s.g.round!.reps[t]).not.toBe(before[t]);
  });
  it('never waits forever for silent players', () => {
    const s = new Sim([2, 2]);
    s.start();
    s.buzz(1);
    s.say(WRONG);
    for (let i = 0; i < 6; i++) {
      expect(s.g.phase).toBe('face');
      s.expire();
    }
    s.skipTo('choose');
    expect(s.g.round!.control).toBe(1);
  });
  it('rotates face-off players each round', () => {
    const s = new Sim([3, 2]);
    s.start();
    const seen = [[...s.g.round!.reps]];
    for (let i = 0; i < 2; i++) {
      s.skipTo('buzz');
      s.buzz(0);
      s.answer(0);
      s.skipTo('roundEnd');
      s.g.scores = [0, 0];
      s.act('a1', { type: 'next' });
      seen.push([...s.g.round!.reps]);
    }
    expect(seen).toEqual([['a1', 'b1'], ['a2', 'b2'], ['a3', 'b1']]);
  });
});

describe('main round', () => {
  it('passes control to the other team', () => {
    const s = new Sim([2, 2]);
    s.start();
    s.buzz(0);
    s.answer(0);
    s.act('a1', { type: 'choose', turnId: s.g.turnId, choice: 'pass' });
    expect(s.g.round!.control).toBe(1);
    expect(s.g.turn).toBe('b2');
  });
  it('goes around the roster; wrong, duplicate and timeout are strikes; steal succeeds', () => {
    const s = new Sim([3, 2]);
    s.control();
    expect(s.g.turn).toBe('a2');
    s.say(WRONG);
    expect(s.g.events.at(-1)).toMatchObject({ t: 'strike', why: 'wrong', strikes: 1 });
    expect(s.g.turn).toBe('a3');
    s.answer(0);
    expect(s.g.events.at(-1)).toMatchObject({ t: 'strike', why: 'dup', strikes: 2 });
    expect(s.g.turn).toBe('a1');
    s.expire();
    expect(s.g.events.at(-2)).toMatchObject({ t: 'strike', why: 'time', strikes: 3 });
    expect(s.g.phase).toBe('steal');
    expect(s.g.turn).toBe('b1');
    s.answer(1);
    const [x, y] = getQuestion(s.g.round!.qid).answers;
    expect(s.g.scores).toEqual([0, x.points + y.points]);
    s.skipTo('roundEnd');
    expect(s.g.round!.slots.every(Boolean)).toBe(true);
  });
  it('failed steal keeps the points with the controlling team', () => {
    const s = new Sim([2, 2]);
    s.control();
    for (let i = 0; i < 4; i++) s.say(WRONG);
    expect(s.g.scores).toEqual([getQuestion(s.g.round!.qid).answers[0].points, 0]);
  });
  it('clearing the board wins the round', () => {
    const s = new Sim([2, 2]);
    s.control();
    for (let i = 1; i < s.g.round!.slots.length; i++) s.answer(i);
    expect(s.g.phase).toBe('reveal');
    expect(s.g.scores).toEqual([100, 0]);
  });
  it('ignores a double-tapped answer meant for the previous turn', () => {
    const s = new Sim([1, 1]);
    s.control();
    const a: Action = { type: 'answer', turnId: s.g.turnId, text: WRONG };
    expect(s.act('a1', a).ok).toBe(true);
    expect(s.act('a1', a).ok).toBe(false);
    expect(s.g.round!.strikes).toBe(1);
  });
  it('accepts an answer during the grace period, not after', () => {
    const s = new Sim([2, 2]);
    s.control();
    s.now = s.g.deadline! + GRACE - 1;
    expect(tick(s.g, s.ctx)).toBe(false);
    s.now += 1;
    expect(tick(s.g, s.ctx)).toBe(true);
    expect(s.g.round!.strikes).toBe(1);
  });
});

describe('scoring', () => {
  it('uses ×1 ×1 ×2 ×3 and ends early at 300', () => {
    const s = new Sim([2, 2]);
    const mults: number[] = [];
    s.start();
    while (s.g.phase !== 'fmPick') {
      mults.push(s.g.round!.mult);
      s.buzz(0);
      s.answer(0);
      s.act(s.g.turn!, { type: 'choose', turnId: s.g.turnId, choice: 'play' });
      for (let i = 1; s.g.phase === 'play'; i++) s.answer(i);
      s.skipTo('roundEnd');
      s.act('a1', { type: 'next' });
      if (s.g.phase === 'intro') s.skipTo('buzz');
    }
    expect(mults).toEqual([1, 1, 2]);
    expect(s.g.scores).toEqual([400, 0]);
    expect(s.g.winner).toBe(0);
  });
  it('breaks a tie with a sudden-death face-off', () => {
    const s = new Sim([2, 2]);
    s.start();
    for (let n = 1; n <= 4; n++) {
      expect(s.g.round!.mult).toBe([1, 1, 2, 3][n - 1]);
      s.skipTo('roundEnd');
      s.g.scores = [50, 50];
      s.act('a1', { type: 'next' });
    }
    expect(s.g.round!.sudden).toBe(true);
    s.skipTo('buzz');
    s.buzz(1);
    s.answer(0);
    s.skipTo('fmPick');
    expect(s.g.winner).toBe(1);
    expect(s.g.scores).toEqual([50, 50]);
  });
});

describe('Fast Money', () => {
  function toFast(teams: [number, number] = [2, 2]) {
    const s = new Sim(teams);
    s.start();
    s.skipTo('roundEnd');
    s.g.scores = [300, 0];
    s.act('a1', { type: 'next' });
    expect(s.g.phase).toBe('fmPick');
    return s;
  }
  const top = (s: Sim, i: number, rank = 0) => getQuestion(s.g.fast!.qids[i]).answers[rank].es;
  const fm = (s: Sim, index: number, text: string) =>
    s.act(s.g.turn!, { type: 'fmAnswer', turnId: s.g.turnId, index, text });

  it('volunteers, hidden answers, duplicate prompt, reveal and jackpot', () => {
    const s = toFast([3, 2]);
    expect(s.act('b1', { type: 'volunteer', on: true }).ok).toBe(false);
    s.act('a3', { type: 'volunteer', on: true });
    s.act('a2', { type: 'volunteer', on: true });
    expect(s.act('a1', { type: 'volunteer', on: true }).error).toBe('full');
    s.act('a1', { type: 'fmConfirm' });
    expect(s.g.fast!.players).toEqual(['a3', 'a2']);
    s.act('a3', { type: 'fmGo' });
    expect(s.g.deadline! - s.g.startedAt).toBe(40000);
    const peek = viewFor(s.g, 'a2', s.online, s.now).fast!;
    expect(peek.questions).toBeNull();
    for (let i = 0; i < 5; i++) fm(s, i, top(s, i));
    expect(s.g.phase).toBe('fmReady');
    expect(viewFor(s.g, 'a2', s.online, s.now).fast!.cells.flat().every((c) => c === null)).toBe(true);
    s.act('a2', { type: 'fmGo' });
    expect(s.g.deadline! - s.g.startedAt).toBe(45000);
    expect(fm(s, 0, top(s, 0))).toMatchObject({ ok: false, duplicate: true });
    expect(s.g.phase).toBe('fmPlay');
    for (let i = 0; i < 5; i++) fm(s, i, top(s, i, 1));
    s.skipTo('over');
    const v = viewFor(s.g, 'b1', s.online, s.now);
    const expected = s.g.fast!.qids.reduce((n, id) => n + getQuestion(id).answers[0].points + getQuestion(id).answers[1].points, 0);
    expect(v.fast!.total).toBe(expected);
    expect(v.fast!.jackpot).toBe(expected >= 200);
  });
  it('one-person team plays both turns; nobody acting still finishes', () => {
    const s = toFast([1, 3]);
    s.skipTo('over');
    expect(s.g.fast!.players).toEqual(['a1', 'a1']);
    expect(s.g.fast!.jackpot).toBe(false);
  });
});

describe('match-ups', () => {
  /** Plays games without a break; returns the two players of every round's face-off, game by game. */
  const games = (sizes: [number, number], count: number, seed: number) => {
    const s = new Sim(sizes, seed);
    s.people = undefined;
    const all: string[][][] = [];
    for (let n = 0; n < count; n++) {
      s.act('a1', { type: n ? 'rematch' : 'start' });
      const game: string[][] = [];
      for (let i = 0; i < 4; i++) {
        game.push([...s.g.round!.reps] as string[]);
        s.skipTo('buzz');
        s.buzz(0);
        s.answer(0);
        s.skipTo('roundEnd');
        s.g.scores = [0, 0];
        if (i < 3) s.act('a1', { type: 'next' });
      }
      s.g.scores = [10, 0];
      s.act('a1', { type: 'next' });
      s.skipTo('over');
      all.push(game);
    }
    return all;
  };
  it.each([[2, 2], [3, 3], [2, 5], [6, 6]] as [number, number][])('a rematch opens with other players (%i against %i)', (a, b) => {
    for (let seed = 1; seed < 6; seed++) {
      const all = games([a, b], 6, seed);
      for (let n = 1; n < all.length; n++) for (const t of [0, 1]) expect(all[n][0][t]).not.toBe(all[n - 1][0][t]);
      // everyone gets a face-off before anyone gets a second one
      for (const game of all) for (const [t, size] of [[0, a], [1, b]]) expect(new Set(game.slice(0, size).map((r) => r[t])).size).toBe(Math.min(4, size));
    }
  });
  it('rivals change from game to game, but never the order of turns within a round', () => {
    for (const [size, least] of [[2, 4], [3, 7]]) {
      const pairs = new Set(games([size, size], 12, 3).flat().map((r) => r.join()));
      expect(pairs.size).toBeGreaterThanOrEqual(least);
    }
    for (let seed = 1; seed < 9; seed++) {
      const s = new Sim([4, 4], seed);
      s.people = undefined;
      s.start();
      const list = ['a1', 'a2', 'a3', 'a4'];
      expect(s.g.round!.rosters[0]).toEqual(list);
      const after = (id: string, n: number) => list[(list.indexOf(id) + n) % 4];
      const first = s.g.round!.reps[0]!;
      s.buzz(0);
      s.say(WRONG);
      s.say(WRONG);
      expect(s.g.turn).toBe(after(first, 1)); // both missed: next in line
      s.answer(0);
      s.act(s.g.turn!, { type: 'choose', turnId: s.g.turnId, choice: 'play' });
      for (const n of [2, 3, 4]) {
        expect(s.g.turn).toBe(after(first, n));
        s.answer(n - 1);
      }
    }
  });
  it.each([[2, 1], [2, 2], [5, 1], [4, 3], [6, 6]] as [number, number][])('shuffling the teams (%i and %i) deals new, even ones', (a, b) => {
    const s = new Sim([a, b], 7);
    s.people = undefined;
    const mates = () => s.g.players.map((p) => p.team === s.g.players[0].team).join();
    const ids = s.g.players.map((p) => p.id);
    for (let i = 0; i < 25; i++) {
      const before = mates();
      expect(s.act('a1', { type: 'shuffleTeams' }).ok).toBe(true);
      expect(mates()).not.toBe(before);
      expect(s.g.players.map((p) => p.id)).toEqual(ids);
      expect(Math.abs(s.g.players.filter((p) => p.team === 0).length * 2 - (a + b))).toBeLessThanOrEqual(1);
    }
  });
  it('shuffling splits connected players evenly, and only the creator can do it, in the lobby', () => {
    const s = new Sim([4, 4], 3);
    s.people = undefined;
    for (const id of ['a2', 'b1', 'b3', 'b4']) s.online.delete(id);
    for (let i = 0; i < 10; i++) {
      s.act('a1', { type: 'shuffleTeams' });
      expect(s.g.players.filter((p) => s.online.has(p.id) && p.team === 0).length).toBe(2);
    }
    expect(s.act('b2', { type: 'shuffleTeams' }).ok).toBe(false);
    s.start();
    expect(s.act('a1', { type: 'shuffleTeams' }).ok).toBe(false);
    const two = new Sim([1, 1]);
    expect(two.act('a1', { type: 'shuffleTeams' }).ok).toBe(false);
  });
  it('a one-person team always sends that person', () => {
    expect(games([1, 3], 2, 1).flat().every((r) => r[0] === 'a1')).toBe(true);
  });
});

describe('people coming and going', () => {
  it('late joiner waits for the next round', () => {
    const s = new Sim([1, 2]);
    s.control();
    s.join('a2', 0);
    expect(s.g.round!.rosters[0]).toEqual(['a1']);
    s.skipTo('roundEnd');
    s.g.scores = [0, 0];
    s.act('a1', { type: 'next' });
    expect(s.g.round!.rosters[0]).toEqual(['a1', 'a2']);
    expect(s.g.round!.reps[0]).toBe('a2');
  });
  it('someone else can press next while the creator is offline', () => {
    const s = new Sim([2, 2]);
    s.start();
    s.skipTo('roundEnd');
    expect(s.act('a2', { type: 'next' }).ok).toBe(false);
    s.online.delete('a1');
    expect(s.act('a2', { type: 'next' }).ok).toBe(true);
  });
  it('same name takes back an offline seat, but not an online one', () => {
    const s = new Sim([2, 2]);
    s.start();
    expect(join(s.g, { id: 'x', token: 'new', name: 'A2', team: 1 }, s.ctx)).toBe('x');
    s.online.delete('a2');
    expect(join(s.g, { id: 'y', token: 'new', name: 'A2', team: 1 }, s.ctx)).toBe('a2');
  });
});

describe('questions', () => {
  it('never repeats within a game and stays fresh across rematches', () => {
    const s = new Sim([2, 2], 7);
    const played: string[] = [];
    for (let game = 0; game < 6; game++) {
      s.act('a1', { type: game ? 'rematch' : 'start' });
      while (s.g.phase !== 'over') {
        if (s.g.phase === 'intro') played.push(s.g.round!.qid);
        s.expire();
      }
      played.push(...s.g.fast!.qids);
    }
    expect(new Set(played).size).toBe(played.length);
  });
  it('keeps going after the whole pack is used', () => {
    const s = new Sim([1, 1], 3, questions.map((q) => q.id));
    s.start();
    s.skipTo('over' === s.g.phase ? 'over' : 'roundEnd');
    expect(s.g.round!.slots.every(Boolean)).toBe(true);
  });
});

describe('random play (400 games)', () => {
  it('always finishes, never leaks a hidden answer, and all phones agree', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const rng = mulberry(seed * 977);
      const s = new Sim([1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)], seed);
      s.act('a1', { type: 'start' });
      let steps = 0;
      while (s.g.phase !== 'over') {
        if (++steps > 600) throw new Error(`seed ${seed} never finished`);
        const g = s.g;
        const q = g.round && getQuestion(g.round.qid);
        const pick = () => (rng() < 0.55 ? q!.answers[Math.floor(rng() * q!.answers.length)].es : WRONG);
        if (rng() < 0.12) s.expire();
        else if (g.phase === 'buzz') s.buzz(rng() < 0.5 ? 0 : 1);
        else if (g.phase === 'choose') s.act(g.turn!, { type: 'choose', turnId: g.turnId, choice: rng() < 0.7 ? 'play' : 'pass' });
        else if (['face', 'play', 'steal'].includes(g.phase)) s.say(pick());
        else if (g.phase === 'fmPlay') {
          const i = g.fast!.answers[g.fast!.turn].indexOf(null);
          const a = getQuestion(g.fast!.qids[i]).answers;
          s.act(g.turn!, { type: 'fmAnswer', turnId: g.turnId, index: i, text: a[Math.floor(rng() * a.length)].en });
        } else s.expire();

        const views = g.players.map((p) => viewFor(g, p.id, s.online, s.now));
        const shared = views.map((v) => JSON.stringify([v.round, v.scores, v.phase, v.turn, v.deadline, v.events]));
        expect(new Set(shared).size).toBe(1);
        if (g.round) {
          const r = g.round;
          views[0].round!.board.forEach((slot, i) => expect(slot === null).toBe(r.slots[i] === 0));
          expect(r.strikes).toBeLessThanOrEqual(3);
        }
      }
      expect(s.g.winner).not.toBeNull();
    }
  });
});
