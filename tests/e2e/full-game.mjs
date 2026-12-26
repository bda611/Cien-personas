// Acceptance test 1: four phones, mixed languages, one complete game and a rematch, in real time.
import { agree, answersFor, check, Phone } from './harness.mjs';

export async function fullGame() {
  const ana = new Phone('Ana', 0, 'es', 0), bob = new Phone('Bob', 0, 'en', 1);
  const caro = new Phone('Caro', 1, 'es', 1), dan = new Phone('Dan', 1, 'en', 0);
  const phones = [ana, bob, caro, dan];
  const stats = {};
  const WRONG = 'zzqxj';
  const code = await ana.create();
  check(/^[34679CDFGHJKMNPQRTWXY]{4}$/.test(code), `room code ${code} is short and unambiguous`);
  for (const p of [bob, caro, dan]) await p.join(code);
  await Promise.all(phones.map((p) => p.connect()));
  await ana.act({ type: 'teamName', team: 0, name: 'Los Primos' });
  await agree(phones, stats);
  check(dan.view.teamNames[0] === 'Los Primos', 'team name edit reaches every phone');
  check((await bob.act({ type: 'start' })).ok === false, 'only the creator can start');
  await ana.act({ type: 'start' });

  const openers = ana.view.round.reps;
  const by = (id) => phones.find((p) => p.seat.pid === id);
  const all = (test, what) => Promise.all(phones.map((p) => p.until(test, what)));
  const say = async (text) => {
    await all((v) => v.v >= Math.max(...phones.map((p) => p.view.v)), 'same version');
    const p = by(ana.view.turn);
    const r = await p.answer(text);
    if (!r.ok) throw new Error(`answer refused: ${r.error}`);
    await agree(phones, stats);
  };
  const board = () => answersFor(ana.view.round.question);
  const word = (i, who = by(ana.view.turn)) => (who.lang === 'es' ? board()[i].en : board()[i].es); // the *other* language
  const faceoff = async (winner, missFirst = false) => {
    await all((v) => v.phase === 'buzz', 'buzz');
    const [r0, r1] = ana.view.round.reps.map(by);
    const turnId = ana.view.turnId;
    if (r0.view.buzzAt > Date.now() + 500 && (await r0.act({ type: 'buzz', turnId })).ok) throw new Error('buzzed before the question could be read');
    const [x, y] = await Promise.all([r0, r1].map((p) => p.buzz()));
    if (Number(x.ok) + Number(y.ok) !== 1) throw new Error('simultaneous buzz must have exactly one winner');
    await agree(phones, stats);
    if (missFirst) {
      const before = ana.view.round;
      await say(WRONG);
      await say(WRONG);
      const now = ana.view.round;
      check(ana.view.phase === 'face' && [0, 1].every((t) => now.reps[t] !== before.reps[t]) && now.question.es === before.question.es,
        'both miss: the next two players get the same question');
      await agree(phones, stats);
    }
    // Make the wanted team win control whichever phone was faster.
    if (by(ana.view.turn).team === winner) await say(word(0));
    else {
      await say(WRONG);
      await say(word(1));
    }
    if (ana.view.phase !== 'choose' || ana.view.round.control !== winner) throw new Error('wrong team in control');
  };
  const choose = async (choice) => {
    await by(ana.view.turn).act({ type: 'choose', turnId: ana.view.turnId, choice });
    await agree(phones, stats);
  };
  const strikes = async (n) => { for (let i = 0; i < n; i++) await say(WRONG); };
  const endRound = async () => {
    await all((v) => v.phase === 'roundEnd', 'round end');
    await agree(phones, stats);
    if (!ana.view.round.board.every(Boolean)) throw new Error('answers left hidden');
    await ana.act({ type: 'next' });
  };
  const hits = () => ana.view.round.board.flatMap((s, i) => (s ? [] : [i]));

  // Round 1: play, three strikes, successful steal.
  await faceoff(0);
  await choose('play');
  const leaked = phones.some((p) => p.view.round.board.filter(Boolean).length !== 1);
  check(!leaked, 'hidden answers are absent from every phone');
  await strikes(3);
  check(ana.view.phase === 'steal' && by(ana.view.turn).team === 1, 'three strikes hand the steal to the other team');
  await say(word(hits()[0]));
  check(ana.view.scores[0] === 0 && ana.view.scores[1] > 0, `steal succeeds, score ${ana.view.scores.join('–')}`);
  await endRound();

  // Round 2: pass, duplicate strike, failed steal.
  await faceoff(1, true);
  await choose('pass');
  check(ana.view.round.control === 0, 'pass gives control to the other team');
  const got = ana.view.round.board.findIndex(Boolean);
  await say(word(got));
  check(ana.view.round.strikes === 1 && ana.view.events.at(-1).why === 'dup', 'repeated answer is a strike');
  await strikes(2);
  await say(WRONG);
  check(ana.view.scores[0] > 0, `failed steal pays the controlling team, score ${ana.view.scores.join('–')}`);
  await endRound();

  // Round 3 (×2): a few correct answers in the other language.
  await faceoff(0);
  check(ana.view.round.mult === 2, 'round 3 is worth double');
  await choose('play');
  await strikes(3);
  await say(WRONG);
  await endRound();

  // Round 4 (×3): clear the whole board.
  await faceoff(0);
  check(ana.view.round.mult === 3, 'round 4 is worth triple');
  await choose('play');
  while (ana.view.phase === 'play') await say(word(hits()[0]));
  await endRound();
  await all((v) => v.phase === 'fmPick', 'Fast Money');
  check(ana.view.winner === 0 && ana.view.scores[0] >= 300, `winner after four rounds, score ${ana.view.scores.join('–')}`);

  // Fast Money: Bob first, Ana second.
  await bob.act({ type: 'volunteer', on: true });
  await ana.act({ type: 'volunteer', on: true });
  await ana.act({ type: 'fmConfirm' });
  await bob.until((v) => v.phase === 'fmReady', 'ready');
  await bob.act({ type: 'fmGo' });
  await agree(phones, stats);
  check(bob.view.fast.questions?.length === 5 && [ana, caro, dan].every((p) => p.view.fast.questions === null), 'only player 1 sees the questions');
  const qs = bob.view.fast.questions;
  const turn1 = bob.view.turnId;
  await Promise.all(qs.map((q, index) => bob.act({ type: 'fmAnswer', turnId: turn1, index, text: answersFor(q)[0].es })));
  await ana.until((v) => v.phase === 'fmReady' && v.fast.turn === 1, 'player 2');
  check(ana.view.fast.cells.flat().every((c) => c === null), "player 1's answers stay hidden");
  await ana.act({ type: 'fmGo' });
  const turnId = ana.view.turnId;
  const dup = await ana.act({ type: 'fmAnswer', turnId, index: 0, text: answersFor(qs[0])[0].en });
  check(dup.duplicate === true && ana.view.phase === 'fmPlay', 'player 2 repeating an answer (in English) gets "try again"');
  for (let i = 0; i < 5; i++) await ana.act({ type: 'fmAnswer', turnId, index: i, text: answersFor(qs[i])[1].en });
  await all((v) => v.phase === 'over', 'the reveal to finish');
  await agree(phones, stats);
  const expected = qs.reduce((n, q) => n + answersFor(q)[0].points + answersFor(q)[1].points, 0);
  check(ana.view.fast.total === expected && ana.view.fast.jackpot === expected >= 200, `Fast Money total ${expected}, jackpot ${ana.view.fast.jackpot}`);

  const used = new Set(ana.view.seen);
  await ana.act({ type: 'rematch' });
  await all((v) => v.phase === 'buzz' && v.scores.every((s) => s === 0), 'rematch');
  await agree(phones, stats);
  const id = ana.view.round.question.es;
  check(ana.view.round.reps.every((r) => !openers.includes(r)), 'the rematch opens with the other two players');
  check(used.size === 9, 'nine different questions were used in game one');
  check(![...ana.history.values()].slice(0, -3).some((h) => h.includes(id)), 'rematch opens with a new question');
  phones.forEach((p) => p.vanish());
  const versions = new Set(phones.flatMap((p) => [...p.history.keys()])).size;
  console.log(`  ok  no desync: ${versions} game states compared across 4 phones on 2 servers, ${stats.checks} sync points`);
}
