import { describe, expect, it } from 'vitest';
import { act, createGame, GRACE, hydrate, join, questionOf, tick, TV, viewFor, type Ctx, type Game } from '../lib/engine';
import { matchAnswer } from '../lib/match';
import { questions, type Question } from '../lib/questions';
import { countVotes, groupAnswers, toPoints, tunedAnswers } from '../lib/survey';
import { bothLanguages } from '../lib/words';
import type { Action, Settings } from '../lib/types';

const own = (id: string, kind: 'main' | 'fast' = 'main'): Question => ({
  id, kind, mx: false, q: { es: id, en: id },
  answers: [50, 30, 20].map((points, i) => ({ es: `uno${i}`, en: `one${i}`, points, syn: { es: [], en: [] } })),
});

class Room {
  now = 1e6;
  g: Game;
  online: Set<string>;
  seed = 7;
  constructor(teams: [number, number], settings: Partial<Settings> = {}, custom: Question[] = []) {
    this.g = createGame('TEST', [], this.now);
    this.online = new Set();
    this.g.custom = custom;
    this.g.family = 'secret-family-id';
    for (const t of [0, 1] as const) for (let i = 1; i <= teams[t]; i++) this.join('ab'[t] + i, t);
    expect(this.act('a1', { type: 'settings', patch: settings }).ok).toBe(true);
  }
  get ctx(): Ctx {
    return { now: this.now, rng: () => (this.seed = (this.seed * 16807) % 2147483647) / 2147483647, online: this.online, people: () => 0 };
  }
  join(id: string, team: 0 | 1) {
    join(this.g, { id, token: id, name: id, team }, this.ctx);
    this.online.add(id);
  }
  act(pid: string, a: Action) { return act(this.g, pid, a, this.ctx); }
  expire() {
    this.now = this.g.deadline! + GRACE;
    tick(this.g, this.ctx);
  }
  until(phase: string) {
    for (let i = 0; this.g.phase !== phase; i++) {
      if (i > 400) throw new Error(`never reached ${phase} (${this.g.phase})`);
      this.expire();
    }
  }
  say(text: string) { return this.act(this.g.turn!, { type: 'answer', turnId: this.g.turnId, text }); }
  get answers() { return questionOf(this.g, this.g.round!.qid).answers; }
  /** Team A takes the top answer and plays; returns at round end after three strikes and a missed steal. */
  playRound() {
    this.until('buzz');
    this.now += 5000;
    this.act(this.g.round!.reps[0]!, { type: 'buzz', turnId: this.g.turnId });
    this.say(this.answers[0].en);
    this.act(this.g.turn!, { type: 'choose', turnId: this.g.turnId, choice: 'play' });
    for (const w of ['zzqa', 'zzqb', 'zzqc']) this.say(w);
    expect(this.g.phase).toBe('steal');
    this.say('zzqd');
    this.until('roundEnd');
  }
}

describe('settings', () => {
  it('are for the creator, in the lobby, and only known values', () => {
    const r = new Room([1, 1]);
    expect(r.act('b1', { type: 'settings', patch: { pace: 'slow' } }).ok).toBe(false);
    expect(r.act('a1', { type: 'settings', patch: { pace: 'warp' as never } }).ok).toBe(false);
    r.act('a1', { type: 'start' });
    expect(r.act('a1', { type: 'settings', patch: { pace: 'slow' } }).ok).toBe(false);
  });
  it('short games have two rounds and slower paces stretch every answer clock', () => {
    const r = new Room([1, 1], { length: 'short', pace: 'relaxed' });
    r.act('a1', { type: 'start' });
    r.playRound();
    expect(r.g.round!.mult).toBe(1);
    r.expire();
    r.until('buzz');
    r.now += 5000;
    r.act('a1', { type: 'buzz', turnId: r.g.turnId });
    expect(r.g.deadline! - r.g.startedAt).toBe(67500);
    expect(r.g.round!.mult).toBe(2);
    expect(viewFor(r.g, 'a1', r.online, r.now).round!.last).toBe(true);
  });
  it.each(['mx', 'universal'] as const)('topic %s only picks matching questions', (topics) => {
    const r = new Room([1, 1], { topics });
    for (let i = 0; i < 12; i++) {
      r.act('a1', { type: 'start' });
      expect(questions.find((q) => q.id === r.g.round!.qid)!.mx).toBe(topics === 'mx');
      r.act('a1', { type: 'toLobby' });
    }
  });
  it('every game mixes Mexican, American and general questions, in the rounds and in Fast Money', () => {
    const r = new Room([1, 1]);
    for (let game = 0; game < 10; game++) {
      r.act('a1', { type: game ? 'rematch' : 'start' });
      const ids: string[] = [];
      while (r.g.phase !== 'fmPick') {
        if (r.g.phase === 'intro') ids.push(r.g.round!.qid);
        r.expire();
      }
      for (const set of [ids.slice(0, 4), r.g.fast!.qids]) {
        const groups = set.map((id) => questions.find((q) => q.id === id)!).map((q) => (q.mx ? 'mx' : q.us ? 'us' : 'general'));
        expect(new Set(groups).size).toBe(3);
      }
      r.until('over');
    }
  });
  it('family questions come first, never repeat within a game, and return in later games', () => {
    const r = new Room([1, 1], { topics: 'family' }, [own('f-aaaa1'), own('f-aaaa2')]);
    for (let game = 0; game < 3; game++) {
      r.act('a1', { type: 'start' });
      const seen: string[] = [];
      while (r.g.phase !== 'fmPick') {
        r.until('roundEnd');
        if (!r.g.round!.sudden) seen.push(r.g.round!.qid);
        r.expire();
        if (r.g.phase === 'intro') continue;
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen.slice(0, 2).sort()).toEqual(['f-aaaa1', 'f-aaaa2']);
      r.act('a1', { type: 'toLobby' });
    }
  });
});

describe('playing together', () => {
  it.each([1, 2, 3])('%i people get through a whole game with no face-off or steal', (n) => {
    const r = new Room([n, 0], { mode: 'together' });
    expect(r.act('a1', { type: 'start' }).ok).toBe(true);
    const phases = new Set<string>();
    for (let i = 0; r.g.phase !== 'over'; i++) {
      expect(i).toBeLessThan(200);
      phases.add(r.g.phase);
      if (r.g.phase === 'play' && r.g.round!.strikes === 0) r.say(r.answers[r.g.round!.slots.indexOf(0)].es);
      else r.expire();
    }
    expect(['buzz', 'face', 'choose', 'steal'].filter((p) => phases.has(p))).toEqual([]);
    expect(r.g.winner).toBe(0);
    expect(r.g.scores[0]).toBeGreaterThan(0);
    expect(r.g.fast!.players).toHaveLength(2);
  });
  it('people on different teams share one side and get their teams back afterwards', () => {
    const r = new Room([1, 2], { mode: 'together' });
    r.act('a1', { type: 'start' });
    expect(r.g.round!.rosters).toEqual([['a1', 'b1', 'b2'], []]);
    r.act('a1', { type: 'toLobby' });
    r.act('a1', { type: 'settings', patch: { mode: 'teams' } });
    expect(viewFor(r.g, 'a1', r.online, r.now).players.map((p) => p.team)).toEqual([0, 1, 1]);
  });
});

describe('"that should count"', () => {
  const at = (r: Room, how: string) => r.g.round!.rejects.findIndex((x) => x.how === how);
  it('a granted steal moves the whole round, once', () => {
    const r = new Room([1, 1]);
    r.act('a1', { type: 'start' });
    r.playRound();
    const [top, second] = r.answers;
    expect(r.g.scores).toEqual([top.points, 0]);
    expect(r.act('a1', { type: 'appeal', i: at(r, 'steal'), slot: 1 }).ok).toBe(false); // not their answer
    expect(r.act('b1', { type: 'appeal', i: at(r, 'steal'), slot: 1 }).ok).toBe(true);
    expect(r.act('b1', { type: 'vote', yes: true }).ok).toBe(false);
    expect(r.act('a1', { type: 'next' }).ok).toBe(false); // no skipping past an open vote
    expect(r.act('a1', { type: 'vote', yes: true }).ok).toBe(true);
    expect(r.g.scores).toEqual([0, top.points + second.points]);
    expect(r.act('b1', { type: 'appeal', i: at(r, 'steal'), slot: 2 }).ok).toBe(false);
    expect(questionOf(r.g, r.g.round!.qid).answers[1].syn.es).toContain('zzqd');
    expect(matchAnswer('zzqd', r.answers)).toBe(1);
  });
  it('a granted miss adds that answer; the same tile cannot pay twice', () => {
    const r = new Room([1, 1]);
    r.act('a1', { type: 'start' });
    r.playRound();
    const before = r.g.scores[0];
    const [i, j] = r.g.round!.rejects.flatMap((x, k) => (x.how === 'play' ? [k] : []));
    expect(r.act('a1', { type: 'appeal', i, slot: 0 }).error).toBe('counted'); // already banked
    r.act('a1', { type: 'appeal', i, slot: 2 });
    r.act('b1', { type: 'vote', yes: true });
    expect(r.g.scores).toEqual([before + r.answers[2].points, 0]);
    expect(r.act('a1', { type: 'appeal', i: j, slot: 2 }).error).toBe('counted');
  });
  it('needs more than half; a no, or silence, leaves the score alone', () => {
    const r = new Room([1, 3]);
    r.act('a1', { type: 'start' });
    r.playRound();
    const before = [...r.g.scores];
    const [i, j] = r.g.round!.rejects.flatMap((x, k) => (x.how === 'play' ? [k] : []));
    r.act('a1', { type: 'appeal', i, slot: 1 });
    r.act('b1', { type: 'vote', yes: true });
    expect(r.g.round!.appeal).not.toBeNull();
    r.act('b2', { type: 'vote', yes: false });
    r.act('b3', { type: 'vote', yes: false });
    expect(r.g.round!.appeal).toBeNull();
    r.act('a1', { type: 'appeal', i: j, slot: 1 });
    r.expire();
    expect(r.g.round!.appeal).toBeNull();
    expect(r.g.phase).toBe('roundEnd');
    expect(r.g.scores).toEqual(before);
    r.expire();
    expect(r.g.phase).toBe('intro');
  });
});

describe('that should count, in Fast Money', () => {
  /** Player 1 misses questions 0 and 1; everything else is left blank. */
  const review = (settings: Partial<Settings> = {}, size: [number, number] = [2, 1]) => {
    const r = new Room(size, settings);
    r.act('a1', { type: 'start' });
    r.until('fmPick');
    r.g.winner = 0;
    r.act('a1', { type: 'fmConfirm' });
    r.act('a1', { type: 'fmGo' });
    for (const index of [0, 1]) r.act('a1', { type: 'fmAnswer', turnId: r.g.turnId, index, text: `zzq${'ab'[index]}` });
    r.expire();
    r.act('a2', { type: 'fmGo' });
    const second = questionOf(r.g, r.g.fast!.qids[0]).answers[0].en;
    r.act(r.g.turn!, { type: 'fmAnswer', turnId: r.g.turnId, index: 0, text: second });
    expect(viewFor(r.g, 'a1', r.online, r.now).fast!.review).toBeNull();
    r.until('fmReview');
    return r;
  };
  it('the other team decides, the points count, and the word is remembered', () => {
    const r = review();
    const before = viewFor(r.g, 'a1', r.online, r.now).fast!;
    expect(before.review!.rejects.map((x) => x.cell)).toEqual([0, 1]);
    expect(before.review!.boards.map(Boolean)).toEqual([true, true, false, false, false]);
    expect(r.act('b1', { type: 'appeal', i: 0, slot: 1 }).ok).toBe(false);
    expect(r.act('a1', { type: 'appeal', i: 2, slot: 0 }).ok).toBe(false); // left blank
    expect(r.act('a1', { type: 'appeal', i: 0, slot: 0 }).error).toBe('counted'); // Player 2 has it
    expect(r.act('a2', { type: 'appeal', i: 0, slot: 1 }).ok).toBe(true);
    expect(r.act('a2', { type: 'vote', yes: true }).ok).toBe(false);
    expect(r.act('a1', { type: 'next' }).ok).toBe(false);
    expect(r.act('b1', { type: 'vote', yes: true }).ok).toBe(true);
    const [qid] = r.g.fast!.qids;
    const answers = questionOf(r.g, qid).answers;
    expect(viewFor(r.g, 'b1', r.online, r.now).fast!.total).toBe(before.total + answers[1].points);
    expect(matchAnswer('zzqa', answers)).toBe(1);
    r.act('a1', { type: 'appeal', i: 1, slot: 0 });
    r.act('b1', { type: 'vote', yes: false });
    expect(r.act('a1', { type: 'appeal', i: 1, slot: 1 }).ok).toBe(false); // one try each
    r.expire();
    expect(r.g.phase).toBe('over');
    expect(r.g.fast!.jackpot).toBe(false);
  });
  it('can win the jackpot, and silence means no', () => {
    const r = review();
    const { total } = viewFor(r.g, 'a1', r.online, r.now).fast!;
    r.act('a1', { type: 'appeal', i: 0, slot: 1 });
    r.expire();
    expect(r.g.fast!.appeal).toBeNull();
    expect(viewFor(r.g, 'a1', r.online, r.now).fast!.total).toBe(total);
    const s = review();
    s.g.fast!.answers[1][4] = { text: 'x', idx: 0, points: 199 - viewFor(s.g, 'a1', s.online, s.now).fast!.total };
    s.act('a1', { type: 'appeal', i: 0, slot: 1 });
    s.act('b1', { type: 'vote', yes: true });
    s.expire();
    expect(s.g.fast!.jackpot).toBe(true);
  });
  it('playing together, everyone else votes', () => {
    const r = review({ mode: 'together' }, [2, 0]);
    r.act('a1', { type: 'appeal', i: 0, slot: 1 });
    expect(r.act('a1', { type: 'vote', yes: true }).ok).toBe(false);
    expect(r.act('a2', { type: 'vote', yes: true }).ok).toBe(true);
    expect(r.g.fast!.answers[0][0]!.idx).toBe(1);
  });
});

describe('pause', () => {
  it('stops every clock for as long as it lasts, and anyone can resume', () => {
    const r = new Room([2, 1]);
    r.act('a1', { type: 'start' });
    r.until('buzz');
    r.now += 1000;
    const { deadline, startedAt } = r.g;
    expect(r.act('b1', { type: 'pause' }).ok).toBe(true);
    expect(r.act('a2', { type: 'pause' }).error).toBe('paused');
    r.now += 10 * 60_000;
    expect(tick(r.g, r.ctx)).toBe(false);
    expect(r.act('a1', { type: 'buzz', turnId: r.g.turnId }).error).toBe('paused');
    expect(r.act('a2', { type: 'resume' }).ok).toBe(true);
    expect([r.g.deadline, r.g.startedAt]).toEqual([deadline! + 600_000, startedAt + 600_000]);
    expect(r.act('a1', { type: 'buzz', turnId: r.g.turnId }).error).toBe('early'); // 4 s of reading time are still left
    r.now += 4000;
    expect(r.act('a1', { type: 'buzz', turnId: r.g.turnId }).ok).toBe(true);
  });
  it('works in every phase, cannot rescue a turn that ran out, and ending the game clears it', () => {
    const r = new Room([1, 1]);
    expect(r.act('a1', { type: 'pause' }).ok).toBe(false);
    r.act('a1', { type: 'start' });
    const seen = new Set<string>();
    for (let i = 0; r.g.phase !== 'over' && i < 400; i++) {
      seen.add(r.g.phase);
      if (r.g.deadline !== null) {
        expect(r.act('b1', { type: 'pause' }).ok).toBe(true);
        expect(r.act('b1', { type: 'resume' }).ok).toBe(true);
      }
      r.now = r.g.deadline!;
      expect(r.act('b1', { type: 'pause' }).error).toBe('late');
      r.expire();
    }
    expect(seen.has('fmPlay')).toBe(true);
    r.act('a1', { type: 'rematch' });
    r.act('b1', { type: 'pause' });
    expect(r.act('a1', { type: 'toLobby' }).ok).toBe(true);
    expect(r.g.paused).toBeNull();
  });
});

describe('wrong guesses', () => {
  it('are listed for everyone, newest first and once each', () => {
    const r = new Room([1, 1], { mode: 'together' });
    r.act('a1', { type: 'start' });
    r.until('play');
    r.say(r.answers[0].en);
    r.say('zzqa');
    r.say('Zzqb');
    expect(viewFor(r.g, 'b1', r.online, r.now).round!.wrong.map((w) => w.en)).toEqual(['Zzqb', 'zzqa']);
    r.g.round!.strikes = 0;
    r.say('ZZQA');
    expect(viewFor(r.g, 'b1', r.online, r.now).round!.wrong.map((w) => w.en)).toEqual(['ZZQA', 'Zzqb']);
    r.until('intro');
    expect(viewFor(r.g, 'b1', r.online, r.now).round!.wrong.map((w) => w.en)).toEqual([]);
  });
});

describe('guesses in both languages', () => {
  it.each([
    ['perros', 'perros', 'dog'], ['Dog', 'perro', 'Dog'], ['el lapiz', 'el lapiz', 'pencil'], ['my grandma', 'abuela', 'my grandma'],
    ['ver la tele', 'ver la tele', 'watch tv'], ['go to the beach', 'ir a la playa', 'go to the beach'],
    ['perros y gatos', 'perros y gatos', 'dog and cat'], ['soap, towels', 'jabón y toalla', 'soap, towels'],
    ['pizza', 'pizza', 'pizza'], ['zzqxj', 'zzqxj', 'zzqxj'], ['perro zzqxj', 'perro zzqxj', 'perro zzqxj'],
    ['papá', 'papá', 'dad'], ['papa', 'papa', 'papa'], ['jamon', 'jamon', 'ham'],
    ['pie', 'pie', 'pie'], // a foot in Spanish, a dessert in English: left alone
  ])('%s', (typed, es, en) => expect(bothLanguages(typed)).toEqual({ es, en }));
  it('the same guess in two languages is listed once', () => {
    const r = new Room([1, 1], { mode: 'together' });
    r.act('a1', { type: 'start' });
    r.until('play');
    r.g.round!.rejects = ['Perro', 'zzqa', 'dogs'].map((text) => ({ pid: 'a1', team: 0, text, how: 'play', done: false }));
    expect(viewFor(r.g, 'b1', r.online, r.now).round!.wrong).toEqual([{ es: 'perro', en: 'dogs' }, { es: 'zzqa', en: 'zzqa' }]);
  });
});

describe('survey maths', () => {
  it('points always add up to 100 and nothing drops below 1', () => {
    for (const w of [[1], [5, 3, 2], [0, 0, 0], [999, 1, 1, 1, 1, 1, 1, 1], [7, 7, 7]]) {
      const p = toPoints(w);
      expect(p.reduce((a, b) => a + b, 0)).toBe(100);
      expect(Math.min(...p)).toBeGreaterThanOrEqual(1);
    }
  });
  it('real answers reorder a built-in board', () => {
    const q = questions.find((x) => x.id === 'cocina')!;
    const last = q.answers.at(-1)!;
    const votes = countVotes(Array(20).fill(last.es), q.answers);
    expect(votes).toEqual({ [last.en]: 20 });
    const tuned = tunedAnswers(q.answers, votes);
    expect(tuned[0].en).toBe(last.en);
    expect(tuned.reduce((s, a) => s + a.points, 0)).toBe(100);
    expect(q.answers.at(-1)).toBe(last); // the pack itself is untouched
  });
  it('groups spellings of the same answer', () => {
    expect(groupAnswers(['Ya comiste', '¿Ya comiste?', 'ponte un suéter', 'ya comiste', 'Ponte sueter'])[0]).toMatchObject({ n: 3 });
  });
});

describe('what leaves the server', () => {
  it('a TV gets no secrets and no family key', () => {
    const r = new Room([2, 1]);
    r.act('a1', { type: 'start' });
    r.until('buzz');
    const view = JSON.stringify(viewFor(r.g, TV, new Set([...r.online, TV]), r.now));
    expect(view).not.toContain('secret-family-id');
    expect(view).not.toContain('"syn"');
    for (const a of r.answers) expect(view).not.toContain(JSON.stringify(a.en));
    r.until('fmReady');
    r.act(r.g.turn!, { type: 'fmGo' });
    expect(viewFor(r.g, TV, r.online, r.now).fast!.questions).toBeNull();
  });
  it('rooms saved by the previous version still open', () => {
    const r = new Room([1, 1]);
    r.act('a1', { type: 'start' });
    r.until('buzz');
    const old = JSON.parse(JSON.stringify(r.g));
    for (const k of ['settings', 'family', 'familyName', 'custom', 'tuned', 'extra']) delete old[k];
    for (const k of ['rejects', 'paid', 'appeal']) delete old.round[k];
    r.g = hydrate(JSON.stringify(old));
    r.playRound();
    expect(r.g.round!.rejects.length).toBe(4);
  });
});
