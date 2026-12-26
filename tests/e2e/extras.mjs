// Version 2 features through the real screens: family, survey, TV, "that should count", playing together, history.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { answersFor, BASES, check, Phone, sleep } from './harness.mjs';

const shots = new URL('../../test-results/', import.meta.url).pathname;

export async function extras() {
  mkdirSync(shots, { recursive: true });
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const errors = [];
  const pages = [];
  const open = async (path, server = 0, lang = 'es', viewport = { width: 390, height: 664 }) => {
    const phone = viewport.width < 600;
    const ctx = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1, locale: lang === 'es' ? 'es-MX' : 'en-US' });
    // Records what the spoken host is asked to say; the test browser has no voices.
    await ctx.addInitScript(() => {
      window.spoken = [];
      window.notes = 0;
      window.buzzers = 0; // the wrong-answer buzzer is the only sound at 233 Hz
      const startClip = AudioBufferSourceNode.prototype.start;
      window.shouts = 0; // the voice clip is the only recording longer than a second
      AudioBufferSourceNode.prototype.start = function (...a) {
        if (this.buffer?.duration > 0.9) window.shouts++;
        return startClip.apply(this, a);
      };
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...a) {
        window.notes++;
        if (this.frequency.value === 233) window.buzzers++;
        return start.apply(this, a);
      };
      const real = window.speechSynthesis?.speak?.bind(window.speechSynthesis);
      if (real) window.speechSynthesis.speak = (u) => void window.spoken.push([u.lang, u.text]);
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !m.text().includes('Failed to load') && errors.push(m.text()));
    pages.push(page);
    await page.goto(BASES[server] + path);
    return page;
  };
  const snap = async (page, name) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) throw new Error(`${name}: ${wide}px of horizontal scroll`);
    await page.screenshot({ path: `${shots}extra-${name}.png`, fullPage: /familia|encuesta|lobby/.test(name) });
  };
  const get = async (path) => (await fetch(BASES[1] + path)).json();
  try {
    // ---- a family with one written question and one for the survey
    const fam = await open('/familia');
    await fam.getByLabel('Nombre de la familia').fill('Los Hernández');
    await fam.getByRole('button', { name: 'Crear mi familia' }).click();
    await fam.getByRole('button', { name: 'Nueva pregunta' }).click();
    const id = new URL(fam.url()).pathname.split('/').pop();
    await fam.getByLabel('Pregunta en español').fill('Menciona algo que siempre pierde el tío Beto.');
    await fam.getByLabel('Pregunta en inglés').fill('Name something Uncle Beto always loses.');
    for (const [i, [es, en, n]] of [['Las llaves', 'His keys', '5'], ['Los lentes', 'His glasses', '3'], ['La paciencia', 'His patience', '2']].entries()) {
      await fam.getByRole('button', { name: 'Otra respuesta' }).click();
      await fam.getByLabel(`Español ${i + 1}`, { exact: true }).fill(es);
      await fam.getByLabel(`Inglés ${i + 1}`, { exact: true }).fill(en);
      await fam.getByLabel(`Votos ${i + 1}`).fill(n);
    }
    await snap(fam, 'familia-editor');
    await fam.getByRole('button', { name: 'Guardar' }).click();
    await fam.getByText('Lista, 3 respuestas').waitFor();
    await fam.getByRole('button', { name: 'Nueva pregunta' }).click();
    await fam.getByLabel('Pregunta en español').fill('Menciona algo que siempre dice la abuela.');
    await fam.getByRole('button', { name: 'Guardar' }).click();
    await fam.getByText('En la encuesta, han contestado 0').waitFor();
    const page1 = await get(`/api/families/${id}`);
    check(page1.questions[0].answers.reduce((s, a) => s + a.points, 0) === 100, 'votes become points that add up to 100');

    // ---- relatives answer the survey, the first one through the real page
    const survey = `/api/survey/${page1.survey}`;
    const rel = await open(`/encuesta/${page1.survey}`, 1);
    await rel.getByLabel('Menciona algo que siempre dice la abuela.').fill('Ponte un suéter');
    await snap(rel, 'encuesta');
    await rel.getByRole('button', { name: 'Enviar respuestas' }).click();
    await rel.getByText('¡Gracias!').waitFor();
    const { questions: asked } = await get(`${survey}?me=relative0000`);
    check(!JSON.stringify(asked).includes('answers'), 'the survey page never receives the answers');
    const own = asked[0].id;
    const pack = asked.find((q) => !q.id.startsWith('f-'));
    const least = answersFor(pack.q).at(-1);
    const says = ['ponte un sueter', 'Ya comiste', '¿Ya comiste?', 'Ay mijo', 'ay, mijo', 'ya comiste'];
    await Promise.all(says.map(async (text, i) => {
      const r = await fetch(BASES[i % 2] + survey, { method: 'POST', body: JSON.stringify({ me: `relative000${i}`, answers: { [own]: text, [pack.id]: least.es } }) });
      if (!r.ok) throw new Error(`survey ${r.status}`);
    }));
    await fam.reload();
    await fam.getByText('Han contestado: 7').waitFor();
    await fam.getByRole('button', { name: 'Usar las respuestas de la encuesta' }).click();
    check((await fam.getByLabel('Español 1', { exact: true }).inputValue()).toLowerCase().includes('ya comiste') && (await fam.getByLabel('Votos 1').inputValue()) === '3', 'survey answers are grouped and counted');
    await fam.getByRole('button', { name: 'Guardar' }).click();
    await fam.getByText('Lista, 3 respuestas').nth(1).waitFor();

    // ---- a room linked to the family, with a TV watching
    const ana = new Phone('Ana', 0, 'es', 0), bob = new Phone('Bob', 1, 'en', 1);
    const made = await ana.post('/api/rooms', { name: 'Ana', team: 0, family: id });
    Object.assign(ana, { code: made.code, seat: { pid: made.pid, token: made.token } });
    await bob.join(made.code);
    await Promise.all([ana.connect(), bob.connect()]);
    check(ana.view.family === 'Los Hernández' && !JSON.stringify(ana.view).includes(id), "phones see the family's name but never its private key");
    const tv = await open(`/tv/${made.code}`, 1, 'es', { width: 1280, height: 720 });
    await tv.getByText('Escanea para jugar').waitFor();
    await tv.locator('.tv-sound').click();
    // A second, small TV that nobody has clicked: its bottom part may be cut off.
    const small = await open(`/tv/${made.code}`, 0, 'en', { width: 960, height: 500 });
    await small.locator('.tv-sound').waitFor();
    const totalShows = (page) => page.evaluate(() => {
      const el = document.querySelector('.fast-total'), r = el?.getBoundingClientRect();
      return !!r && r.top > 0 && r.bottom < innerHeight / 2 && /of 200|de 200/.test(el.textContent)
        && el.contains(document.elementFromPoint(r.left + 20, r.top + r.height / 2));
    });
    const notes = async (page) => {
      await sleep(700); // let what was already scheduled run out
      const before = await page.evaluate(() => window.notes);
      await sleep(1000);
      return (await page.evaluate(() => window.notes)) - before;
    };
    check((await notes(tv)) > 5, 'music plays on the TV');
    await tv.getByRole('button', { name: 'Música: sí' }).click();
    check((await notes(tv)) === 0, 'the music button silences it');
    await tv.getByRole('button', { name: 'Música: no' }).click();
    check((await notes(tv)) > 5, 'and brings it back');
    await snap(tv, 'tv-1-lobby');
    await ana.until((v) => v.tv, 'the TV to be noticed');
    check((await bob.act({ type: 'settings', patch: { topics: 'family' } })).ok === false, 'only the creator changes the settings');
    await ana.act({ type: 'settings', patch: { topics: 'family', length: 'short', pace: 'slow' } });
    await ana.act({ type: 'start' });
    await tv.getByText('¡Vamos a jugar!').waitFor();
    await sleep(700);
    await snap(tv, 'tv-1b-vamos');
    const buzz = await ana.until((v) => v.phase === 'buzz', 'buzz');
    const mine = (await get(`/api/families/${id}`)).questions;
    const board = () => mine.find((q) => q.q.es === ana.view.round.question.es).answers;
    check(!!board(), `the family's own question comes up: ${buzz.round.question.es}`);
    await tv.waitForFunction((q) => window.spoken.some(([l, s]) => l === 'es-MX' && s === q), buzz.round.question.es);
    check(true, 'the TV reads the question out loud');
    check((await tv.evaluate(() => window.shouts)) === 1 && (await small.evaluate(() => window.shouts)) === 0, 'the TV says "¡Vamos a jugar!" once; one nobody has clicked cannot');

    // Ana scores the top answer, then misses three times; Bob's steal misses too.
    await ana.buzz();
    check(ana.view.deadline - ana.view.startedAt === 90000, 'double time doubles the clock');
    await ana.answer(board()[0].es);
    await ana.act({ type: 'choose', turnId: ana.view.turnId, choice: 'play' });
    await tv.waitForFunction(() => document.querySelectorAll('.tile.open').length === 1);
    await sleep(2100);
    await snap(tv, 'tv-2-board');
    await snap(small, 'tv-2-small');
    check((await tv.evaluate(() => window.buzzers)) === 0, 'no buzzer for a right answer');
    for (const w of ['zzqxj', 'el resfriadol', 'zzqxk']) await ana.answer(w);
    await bob.until((v) => v.phase === 'steal' && v.turn === bob.seat.pid, 'steal');
    await tv.locator('.xs').waitFor();
    await tv.waitForFunction(() => window.buzzers === 3);
    check(true, 'every wrong answer sounds the buzzer');
    await tv.locator('.guesses li').nth(2).waitFor();
    await sleep(2100);
    await snap(tv, 'tv-2b-steal');
    await bob.answer('wwqqx');
    await bob.until((v) => v.phase === 'roundEnd', 'round end');
    const before = bob.view.scores;
    const slot = 1;
    const i = bob.view.round.rejects.findIndex((r) => r.how === 'steal');
    const phone = await open('/', 1, 'en');
    await phone.evaluate(([c, s]) => localStorage.setItem(`cpd:seat:${c}`, JSON.stringify(s)), [made.code, bob.seat]);
    await phone.goto(`${BASES[1]}/j/${made.code}`);
    await phone.getByRole('button', { name: 'That should count!' }).click();
    await snap(phone, 'appeal-pick');
    await phone.getByRole('button', { name: board()[slot].en, exact: true }).click();
    await ana.until((v) => v.round.appeal, 'the vote');
    check(ana.view.round.rejects[i].text === 'wwqqx' && (await bob.act({ type: 'vote', yes: true })).ok === false, 'a team cannot vote on its own answer');
    await tv.locator('.appeal').waitFor();
    await ana.act({ type: 'vote', yes: true });
    await bob.until((v) => !v.round.appeal, 'the result');
    const gained = bob.view.scores[1] - before[1];
    check(bob.view.scores[0] === 0 && gained === board()[0].points + board()[slot].points, `accepting a steal moves the whole round (${gained} points)`);
    const learned = (await get(`/api/families/${id}`)).questions.find((q) => q.q.es === bob.view.round.question.es);
    check(learned.answers[slot].syn.includes('wwqqx'), 'the accepted word is remembered for next time');
    const missed = (await get(`/api/families/${id}`)).missed.map((m) => m.text);
    check(missed.includes('el resfriadol') && !missed.includes('wwqqx'), 'other rejected answers are listed for review');

    // ---- the same room, all together, through to the history
    await ana.act({ type: 'toLobby' });
    await ana.act({ type: 'settings', patch: { mode: 'together', topics: 'mix', pace: 'normal' } });
    await ana.act({ type: 'start' });
    for (let n = 1; n <= 2; n++) {
      await ana.until((v) => v.phase === 'play' && v.round.n === n, 'our turn');
      for (let k = 0; k < 3; k++) {
        const who = ana.view.turn === ana.seat.pid ? ana : bob;
        await who.until((v) => v.v >= ana.view.v, 'same version');
        await who.answer('zzqxj');
        await ana.until((v) => v.v >= who.view.v, 'same version');
      }
      await ana.until((v) => v.phase === 'roundEnd', 'round end');
      await ana.act({ type: 'next' });
    }
    check(ana.view.phase === 'fmPick' && ana.view.players.every((p) => p.team === 0), 'playing together: no face-off or steal, then Fast Money');
    await ana.act({ type: 'fmConfirm' });
    for (const p of [ana, bob]) {
      const me = await p.until((v) => v.phase === 'fmReady', 'ready') && [ana, bob].find((x) => x.seat.pid === p.view.turn);
      await me.until((v) => v.v >= p.view.v, 'same version');
      await me.act({ type: 'fmGo' });
      const turnId = me.view.turnId;
      const qs = me.view.fast.questions;
      for (let k = 0; k < 5; k++) await me.act({ type: 'fmAnswer', turnId, index: k, text: k ? `zq${k}x${p.name}` : answersFor(qs[0])?.[p === ana ? 0 : 1].es ?? 'x' });
      await Promise.all([ana, bob].map((x) => x.until((v) => v.v >= me.view.v, 'same version')));
    }
    await tv.locator('.fast-board').waitFor();
    await small.locator('.fast-board').waitFor();
    await sleep(300);
    check((await totalShows(tv)) && (await totalShows(small)), 'the TV shows the Fast Money total out of 200 during the reveal');
    await snap(small, 'tv-3a-small');
    await ana.until((v) => v.phase === 'fmReview', 'the Fast Money review');
    await ana.act({ type: 'appeal', i: ana.view.fast.review.rejects[0].cell, slot: 2 });
    await tv.locator('.appeal').waitFor();
    await snap(tv, 'tv-3-review');
    check((await totalShows(tv)) && (await totalShows(small)), 'and during a vote');
    await ana.until((v) => v.fast.review?.appeal, 'the vote');
    const voter = ana.view.fast.review.rejects[0].pid === ana.seat.pid ? bob : ana;
    await voter.act({ type: 'vote', yes: false });
    await ana.until((v) => v.phase === 'fmReview' && !v.fast.review.appeal, 'the result');
    await ana.act({ type: 'next' });
    await ana.until((v) => v.phase === 'over', 'the end');
    await sleep(500);
    check((await totalShows(tv)) && (await totalShows(small)), 'and at the end');
    await snap(tv, 'tv-3-fast');
    await snap(small, 'tv-3b-small');
    const next = await ana.post('/api/rooms', { name: 'Ana', team: 0 });
    await small.getByRole('link', { name: 'Change code' }).click();
    await small.getByLabel('Code').fill(next.code);
    await small.getByRole('button', { name: 'Show the board' }).click();
    await small.locator('.big-code', { hasText: next.code }).waitFor();
    check(true, 'the TV can switch to a new game');
    await sleep(300);
    const done = await get(`/api/families/${id}`);
    check(done.games.length === 1 && done.games[0].together && done.games[0].players[0].join() === 'Ana,Bob', 'the finished game is in the family history');
    await fam.reload();
    await fam.getByText('Últimos juegos').waitFor();
    await snap(fam, 'familia');
    const miss = fam.locator('li', { hasText: 'el resfriadol' });
    await miss.getByRole('button', { name: 'Debió contar' }).click();
    await miss.locator('.chips .btn').first().click();
    await miss.waitFor({ state: 'detached' });
    check(true, 'a missed answer can be accepted from the family page');

    // ---- the lobby screen, and deleting everything
    await ana.act({ type: 'toLobby' });
    const lobby = await open('/', 0);
    await lobby.evaluate(([c, s]) => localStorage.setItem(`cpd:seat:${c}`, JSON.stringify(s)), [made.code, ana.seat]);
    await lobby.goto(`${BASES[0]}/j/${made.code}`);
    await lobby.getByText('Ajustes del juego').click();
    await snap(lobby, 'lobby');
    await fam.getByRole('button', { name: 'Borrar todo' }).click();
    await fam.getByRole('button', { name: '¿Borrar para siempre? Toca otra vez' }).click();
    await fam.waitForURL(`${BASES[0]}/`);
    check((await fetch(`${BASES[1]}/api/families/${id}`)).status === 404 && (await fetch(BASES[1] + survey)).status === 404, 'deleting the family removes its page and survey');
    if (errors.length) throw new Error(`browser errors:\n${errors.join('\n')}`);
    [ana, bob].forEach((p) => p.vanish());
  } catch (e) {
    await Promise.all(pages.map((p, i) => p.screenshot({ path: `${shots}failed-extra-${i}.png` }).catch(() => {})));
    throw new Error(`${e.message}${errors.length ? `\nbrowser errors: ${errors.join('; ')}` : ''}`);
  } finally {
    await browser.close();
  }
}
