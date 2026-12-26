// Acceptance tests 3 and 4: dropping out mid-turn, the turn clock, and joining late.
import { answersFor, check, Phone, sleep } from './harness.mjs';

export async function reconnect() {
  const eva = new Phone('Eva', 0, 'es', 0), fer = new Phone('Fer', 0, 'es', 0), gus = new Phone('Gus', 1, 'en', 1);
  const code = await eva.create();
  await fer.join(code);
  await gus.join(code);
  await Promise.all([eva, fer, gus].map((p) => p.connect()));
  await eva.act({ type: 'start' });
  if (eva.view.round.reps[0] !== eva.seat.pid) { // chance picked Fer: start over, and the other one opens
    await eva.act({ type: 'toLobby' });
    await eva.act({ type: 'start' });
  }
  await eva.until((v) => v.phase === 'buzz', 'buzz');
  await eva.buzz();
  await eva.answer(answersFor(eva.view.round.question)[0].es);
  await eva.act({ type: 'choose', turnId: eva.view.turnId, choice: 'play' });
  await fer.until((v) => v.phase === 'play' && v.turn === fer.seat.pid, "Fer's turn");

  const { deadline, turnId } = fer.view;
  fer.vanish();
  await sleep(2500);
  fer.view = null;
  fer.server = 1; // comes back through a different server
  await fer.connect();
  const me = fer.view.players.find((p) => p.id === fer.seat.pid);
  check(me.name === 'Fer' && me.team === 0 && fer.view.turn === fer.seat.pid, 'refresh mid-turn restores seat, name, team and turn');
  check(fer.view.deadline === deadline && fer.view.turnId === turnId, 'the same clock is still running');
  check(fer.view.round.board.filter(Boolean).length === 1, 'the board is restored');

  // A pause reaches phones on both servers; the clock picks up where it stopped.
  await gus.act({ type: 'pause' });
  await Promise.all([eva, fer].map((p) => p.until((v) => v.paused?.by === 'Gus', 'the pause')));
  const left = deadline - fer.view.paused.at;
  await sleep(2000);
  check((await fer.act({ type: 'answer', turnId, text: 'zzqxj' })).error === 'paused', 'nobody can play during a pause');
  const resumed = Date.now();
  await eva.act({ type: 'resume' });
  await Promise.all([fer, gus].map((p) => p.until((v) => !v.paused, 'the game to resume')));
  check(Math.abs(fer.view.deadline - resumed - left) < 500 && fer.view.turnId === turnId, 'someone else resumes and the same time is left');
  const newDeadline = fer.view.deadline;

  // Joining during a round: watch now, play next round.
  const hugo = new Phone('Hugo', 1, 'en', 0);
  await hugo.join(code);
  await hugo.connect();
  check(!hugo.view.round.rosters.flat().includes(hugo.seat.pid), 'late joiner spectates the current round');

  fer.vanish(); // and this time stays away
  await eva.until((v) => v.players.find((p) => p.id === fer.seat.pid).online === false, 'Fer to show as offline', 27000);
  check(eva.view.turn === fer.seat.pid, 'the others see Fer offline while the clock runs');
  await eva.until((v) => v.turnId !== turnId, 'the turn to expire', 47000);
  const late = Date.now() - newDeadline;
  check(eva.view.round.strikes === 1 && eva.view.events.at(-1).why === 'time', 'timeout counts as a strike');
  check(late >= 700 && late < 1800, `play moved on ${late} ms after zero (700 ms is network grace)`);
  check(eva.view.turn === eva.seat.pid, 'the next teammate is up');

  await eva.answer('zzqxj');
  // Fer is away, so finish the round by bringing Fer back for the last strike.
  await fer.connect();
  await fer.until((v) => v.turnId > turnId && v.turn === fer.seat.pid, "Fer's turn again");
  await fer.answer('zzqxj');
  await gus.until((v) => v.phase === 'steal', 'steal');
  await gus.answer('zzqxj');
  await eva.until((v) => v.phase === 'roundEnd', 'round end');
  await eva.act({ type: 'next' });
  await hugo.until((v) => v.phase === 'buzz' && v.round.n === 2, 'round 2');
  check(hugo.view.round.rosters[1].includes(hugo.seat.pid) && hugo.view.round.reps[1] === hugo.seat.pid, 'late joiner plays the next round (and is in the face-off)');
  const buzz = await hugo.buzz();
  check(buzz.ok, 'late joiner can buzz in');

  const thief = await fetch(`${eva.base}/api/rooms/${code}/act`, {
    method: 'POST', body: JSON.stringify({ pid: hugo.seat.pid, token: 'guess', action: { type: 'answer', turnId: hugo.view.turnId, text: 'x' } }),
  });
  check(thief.status === 401, "nobody can act from someone else's seat");
  [eva, fer, gus, hugo].forEach((p) => p.vanish());
}
