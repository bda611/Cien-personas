// Acceptance test 6: iPhone-sized browsers driving the real interface.
// Chromium has no iPhone keyboard, so "keyboard open" is simulated by shrinking the window to what iOS leaves visible.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { allAnswers, answersFor, BASES, check, Phone } from './harness.mjs';

const SIZES = [
  { name: 'iPhone SE', width: 375, height: 553, keyboard: 293 },
  // An iPhone 12 that was never updated: iOS 14.5 lacks everything `oldSafari` takes away.
  { name: 'iPhone 12 (iOS 14)', width: 390, height: 664, keyboard: 328, old: true },
  { name: 'iPhone 12', width: 390, height: 664, keyboard: 328 },
  { name: 'iPhone 16', width: 393, height: 659, keyboard: 323 },
  { name: 'iPhone 16 Pro Max', width: 440, height: 763, keyboard: 406 },
];
const shots = new URL('../../test-results/', import.meta.url).pathname;

export async function mobile() {
  mkdirSync(shots, { recursive: true });
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  try {
    await Promise.all(SIZES.map((s) => onePhone(browser, s)));
  } finally {
    await browser.close();
  }
}

/** Hides what Safari 14 doesn't have, in scripts and in the stylesheet (unknown units and selectors get dropped). */
async function oldSafari(ctx) {
  await ctx.addInitScript(() => {
    delete AbortSignal.timeout;
    delete AbortSignal.any;
    delete Array.prototype.at;
    delete String.prototype.at;
    delete Object.hasOwn;
    delete Array.prototype.findLast;
    delete window.structuredClone;
    delete HTMLDialogElement.prototype.showModal;
    delete HTMLDialogElement.prototype.close;
    delete Navigator.prototype.wakeLock;
    delete crypto.randomUUID;
  });
  await ctx.route('**/*.css', async (route) => {
    const res = await route.fetch();
    const css = (await res.text())
      .replace(/([\d.])(dvh|svh|lvh|cqh|cqw)/g, '$1nope').replace(/:has\(/g, ':nope(').replace(/color-mix\(/g, 'nope(')
      .replace(/aspect-ratio:/g, 'nope:').replace(/text-wrap:/g, 'nope:').replace(/container-type:/g, 'nope:').replace(/overscroll-behavior:/g, 'nope:');
    await route.fulfill({ response: res, body: css });
  });
}

function everyAnswer(pairs) {
  // Fill the board to eight answers first: that is when tiles are smallest.
  const board = document.querySelector('.board');
  board.classList.add('many');
  const added = [];
  while (board.children.length < 8) {
    added.push(board.children[0].cloneNode(true));
    board.append(added[added.length - 1]);
  }
  board.style.setProperty('--rows', 4);
  const tile = document.querySelector('.tile.open .words');
  const [main, other] = tile.children;
  const bad = [];
  const was = [main.textContent, other?.textContent, main.className];
  const box = tile.closest('.tile').getBoundingClientRect();
  for (const [a, b] of pairs) {
    main.textContent = a;
    main.className = a.length > 17 ? 'long' : a.length > 12 ? 'mid' : '';
    if (other) other.textContent = b;
    if (tile.scrollHeight > Math.max(tile.clientHeight, box.height) + 1 || tile.scrollWidth > tile.clientWidth + 1) bad.push(`"${a} / ${b}" does not fit its tile`);
  }
  // Two lines of question leave the least room; the longest questions take that much.
  const question = document.querySelector('.question');
  const asked = question.textContent;
  question.textContent = 'Menciona algo que la gente siempre olvida al salir de casa.';
  const tiles = [...board.children].map((el) => el.getBoundingClientRect());
  const frame = board.getBoundingClientRect();
  if (tiles.some((a, i) => tiles.some((b, j) => i < j && a.bottom > b.top + 1 && b.bottom > a.top + 1 && a.right > b.left + 1 && b.right > a.left + 1))) bad.push('tiles overlap on an 8-answer board');
  if (tiles.some((r) => r.bottom > frame.bottom)) bad.push('an 8-answer board spills over its frame');
  question.textContent = asked;
  [main.textContent, , main.className] = was;
  if (other) other.textContent = was[1];
  added.forEach((el) => el.remove());
  board.style.setProperty('--rows', Math.max(3, Math.ceil(board.children.length / 2)));
  board.classList.toggle('many', board.children.length > 6);
  return bad;
}

async function onePhone(browser, size) {
  const errors = [];
  const pages = [];
  try {
    await playThrough(browser, size, errors, pages);
  } catch (e) {
    // Leave evidence of what each phone was showing.
    await Promise.all(pages.map((p, i) => p.screenshot({ path: `${shots}failed-${size.width}-${i}.png` }).catch(() => {})));
    throw new Error(`${size.name}: ${e.message}${errors.length ? `\nbrowser errors: ${errors.join('; ')}` : ''}`);
  }
}

async function playThrough(browser, size, errors, pages) {
  const open = async (lang) => {
    const ctx = await browser.newContext({
      viewport: { width: size.width, height: size.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
      locale: lang === 'es' ? 'es-MX' : 'en-US',
    });
    if (size.old) await oldSafari(ctx);
    await ctx.addInitScript(() => {
      const startClip = AudioBufferSourceNode.prototype.start;
      window.shouts = 0; // the voice clip is the only recording longer than a second
      AudioBufferSourceNode.prototype.start = function (...a) {
        if (this.buffer?.duration > 0.9) window.shouts++;
        return startClip.apply(this, a);
      };
      window.spoken = [];
      if (window.speechSynthesis) window.speechSynthesis.speak = (u) => void window.spoken.push(u.text);
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    pages.push(page);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !m.text().includes('Failed to load') && errors.push(m.text()));
    return page;
  };
  const layout = [];
  const longest = JSON.parse(readFileSync(new URL('../../lib/questions.generated.json', import.meta.url), 'utf8'))
    .filter((q) => q.kind === 'main').flatMap((q) => [q.q.es, q.q.en]).sort((a, b) => b.length - a.length)[0];
  const slug = size.name.replace(/\W+/g, '-').toLowerCase();
  const snap = async (page, name) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) throw new Error(`${size.name} ${name}: ${wide}px of horizontal scroll`);
    const board = await page.evaluate(() => {
      const bad = [];
      const tiles = [...document.querySelectorAll('.tile')].map((el) => ({ el, r: el.getBoundingClientRect() })).filter((t) => t.r.width);
      const frame = document.querySelector('.board')?.getBoundingClientRect();
      tiles.forEach(({ el, r }, i) => {
        if (tiles.some((o, j) => j > i && o.r.top < r.bottom - 1 && o.r.bottom > r.top + 1 && o.r.left < r.right - 1 && o.r.right > r.left + 1)) bad.push(`tile ${i + 1} overlaps another`);
        if (r.bottom > frame.bottom) bad.push(`tile ${i + 1} sticks out of the board`);
        const words = el.classList.contains('open') && el.querySelector('.words');
        if (words && (words.scrollWidth > words.clientWidth + 1 || words.scrollHeight > r.height + 3)) bad.push(`"${words.textContent}" is cut off`);
      });
      return bad;
    });
    if (board.length) layout.push(...board.map((b) => `${name}: ${b}`));
    await page.screenshot({ path: `${shots}${slug}-${name}.png` });
  };
  /** Text cut off by its box, and controls outside the screen or too small to tap. */
  const problems = (page) =>
    page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('.words, .banner p, .question, .btn, .score span')) {
        if (el.closest('.parked, dialog:not([open])') || !el.getClientRects().length) continue;
        if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth) out.push(`"${el.textContent}" is wider than its box`);
      }
      for (const el of document.querySelectorAll('.words')) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect(), box = el.closest('.tile').getBoundingClientRect();
        if (text.height > box.height + 3) out.push(`"${el.textContent}" is taller than its tile`);
      }
      for (const el of document.querySelectorAll('button, .input')) {
        const r = el.getBoundingClientRect();
        if (el.closest('.parked') || !r.width) continue;
        if (r.height < 43.5) out.push(`"${el.textContent}" is only ${r.height}px tall`);
      }
      return out;
    });
  const box = (page, sel) => page.locator(sel).first().boundingBox();
  const inside = async (page, sel, height) => {
    const b = await box(page, sel);
    return !!b && b.y >= -1 && b.x >= -1 && b.y + b.height <= height + 1 && b.x + b.width <= size.width + 1;
  };

  const es = await open('es'), en = await open('en');
  await es.goto(BASES[0]);
  await es.getByRole('button', { name: 'Crear juego' }).waitFor();
  await snap(es, '01-inicio');
  await es.getByRole('button', { name: 'Crear juego' }).click();
  await es.getByLabel('Tu nombre').fill('Guadalupe');
  await snap(es, '02-crear');
  await es.getByRole('button', { name: 'Crear juego' }).click();
  await es.waitForURL(/\/j\/\w{4}$/);
  const code = es.url().slice(-4);
  await es.getByLabel('Nombre del equipo 1').fill('Los Hernández');
  await es.getByLabel('Nombre del equipo 1').press('Enter');

  await en.goto(`${BASES[1]}/j/${code}`);
  await en.getByLabel('Your name').fill('Christopher');
  await en.getByRole('button', { name: /Team 2/ }).click();
  await snap(en, '03-join');
  await en.getByRole('button', { name: 'Join the game' }).click();
  await en.getByText('Waiting for Guadalupe').waitFor();
  await en.getByText('Los Hernández').waitFor();
  await snap(es, '04-lobby');
  check((await es.getByRole('button', { name: 'Revolver equipos' }).count()) === 0, `${size.name}: nothing to shuffle with two players`);
  const extra = [new Phone('Ximena', 0, 'es', 0), new Phone('Yahir', 1, 'en', 1)];
  for (const p of extra) {
    await p.join(code);
    await p.connect();
  }
  await es.getByText('Yahir').waitFor();
  const mates = (page) => page.locator('.roster').evaluateAll((l) => l.map((x) => [...x.querySelectorAll('li > span')].map((n) => n.firstChild.textContent).sort().join('+')).sort().join(' / '));
  const were = await mates(es);
  await es.getByRole('button', { name: 'Revolver equipos' }).tap();
  await es.waitForFunction((w) => [...document.querySelectorAll('.roster')].map((x) => [...x.querySelectorAll('li > span')].map((n) => n.firstChild.textContent).sort().join('+')).sort().join(' / ') !== w, were);
  const now = await mates(es);
  await en.waitForFunction((w) => [...document.querySelectorAll('.roster')].map((x) => [...x.querySelectorAll('li > span')].map((n) => n.firstChild.textContent).sort().join('+')).sort().join(' / ') === w, now);
  check(now.split(' / ').every((x) => x.split('+').length === 2) && (await en.getByRole('button', { name: 'Shuffle teams' }).count()) === 0, `${size.name}: the creator shuffles the teams on every phone (${were} → ${now})`);
  await es.getByRole('button', { name: 'Revolver equipos' }).scrollIntoViewIfNeeded();
  await snap(es, '04b-shuffled');
  const lobbyIssues = [...(await problems(es)), ...(await problems(en))];
  for (const p of extra) {
    await p.act({ type: 'leave' });
    p.vanish();
  }
  await es.getByText('Yahir').waitFor({ state: 'detached' });
  if (await es.locator('.roster.t0 .btn').count()) await es.locator('.roster.t0 .btn').tap();
  if (await en.locator('.roster.t1 .btn').count()) await en.locator('.roster.t1 .btn').tap();
  await es.locator('.roster.t0', { hasText: 'Guadalupe' }).waitFor();
  await es.locator('.roster.t1', { hasText: 'Christopher' }).waitFor();
  await es.getByRole('button', { name: 'Empezar juego' }).click();
  await es.getByText('Ronda 1').first().waitFor();
  await es.waitForTimeout(400);
  await snap(es, '05-ronda');

  await es.locator('.buzzer').waitFor();
  await es.waitForTimeout(300);
  const b = await box(es, '.buzzer');
  if (!(await inside(es, '.buzzer', size.height))) throw new Error(`${size.name}: buzzer off screen`);
  check(b.width >= 120 && b.y + b.height / 2 > size.height * 0.5, `${size.name}: ${Math.round(b.width)}px buzzer in the thumb zone`);

  // iPhones open the keyboard only when the field is focused from inside a tap, so note which event each focus came from.
  await es.evaluate(() => {
    const focus = HTMLElement.prototype.focus;
    window.focusedBy = [];
    HTMLElement.prototype.focus = function (...args) {
      if (this.id === 'answer') window.focusedBy.push(`${window.event?.type ?? 'none'}${document.activeElement === this ? ' (already focused)' : ''}`);
      return focus.apply(this, args);
    };
  });
  await es.locator('.buzzer[data-locked]').tap({ force: true });
  await snap(es, '06a-locked');
  check(await es.evaluate(() => window.focusedBy.length === 0 && !!document.querySelector('.buzzer')), `${size.name}: tapping the buzzer during the 5-second wait does nothing`);
  await es.locator('.buzzer:not([data-locked])').waitFor();
  await snap(es, '06-buzzer');
  // One size holds the button until the server has answered; the others tap quickly.
  const touch = await es.context().newCDPSession(es);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }] });
  if (size.name === 'iPhone 16') await es.locator('.answer-form:not(.parked)').waitFor();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await es.locator('.answer-form:not(.parked)').waitFor();
  await es.waitForTimeout(400);
  const focus = await es.evaluate(() => ({ by: window.focusedBy, on: document.activeElement?.id }));
  check(focus.on === 'answer' && focus.by.some((f) => f === 'touchend' || f === 'click'), `${size.name}: the buzzer tap itself opens the answer field (${focus.by.join(', ')})`);

  const withKeyboard = async (page, on) => {
    await page.setViewportSize({ width: size.width, height: on ? size.keyboard : size.height });
    await page.waitForTimeout(250);
  };
  await withKeyboard(es, true);
  await es.waitForTimeout(1700); // let the buzz message clear
  await snap(es, '07-keyboard');
  const visible = await Promise.all(['.clock', '.question', '.board', '#answer', '.answer-form .btn'].map((s) => inside(es, s, size.keyboard)));
  check(visible.every(Boolean), `${size.name}: clock, question, board and input all visible above the keyboard (${size.keyboard}px left)`);
  const tiles = await es.locator('.tile').evaluateAll((l) => l.map((x) => x.getBoundingClientRect().bottom));
  const boardBox = await box(es, '.board');
  check(Math.max(...tiles) <= boardBox.y + boardBox.height + 1, `${size.name}: every tile fits on the small board`);

  const question = await es.locator('.question').textContent();
  const answers = answersFor({ es: question });
  await es.locator('#answer').fill('a medias');
  const clock = Number(await es.locator('.clock').textContent());
  await es.locator('.banner .pause').tap();
  await en.locator('.paused').waitFor();
  await withKeyboard(es, false);
  await en.waitForTimeout(2200);
  await snap(en, '07b-paused');
  await en.getByRole('button', { name: 'Resume' }).tap();
  await es.locator('.paused').waitFor({ state: 'detached' });
  const after = Number(await es.locator('.clock').textContent());
  check(clock - after <= 1 && (await es.locator('#answer').inputValue()) === 'a medias', `${size.name}: pausing keeps the clock (${clock} s, then ${after} s) and the half-typed answer; the other phone resumed`);
  await withKeyboard(es, true);
  await es.locator('#answer').fill(answers[0].en);
  await es.locator('#answer').press('Enter');
  await withKeyboard(es, false);
  await es.getByText('¿Jugar o pasar?').waitFor();
  await es.waitForTimeout(700);
  await snap(es, '08-decidir');
  await es.getByRole('button', { name: /^Jugar/ }).click();

  await withKeyboard(es, true);
  for (let i = 1; i < answers.length; i++) {
    await es.locator('#answer').fill(i === 2 ? 'rinoceronte' : answers[i].es);
    await es.locator('#answer').press('Enter');
    if (i === 2) {
      await es.locator('.xs').waitFor();
      await en.locator('.xs').waitFor();
      await es.waitForTimeout(350);
      await snap(en, '09-strike');
      // The question is drawn at random, so also try every question of the pack that has as many answers as this board.
      const squeezed = await en.evaluate((texts) => {
        const el = document.querySelector('.question'), was = el.textContent, bad = [];
        for (const text of texts) {
          el.textContent = text;
          const r = [...document.querySelectorAll('.tile')].map((x) => x.getBoundingClientRect());
          if (r.some((a, j) => r.some((b, k) => k > j && b.top < a.bottom - 1 && b.bottom > a.top + 1 && b.left < a.right - 1 && b.right > a.left + 1))) bad.push(text);
        }
        el.textContent = was;
        return bad;
      }, JSON.parse(readFileSync(new URL('../../lib/questions.generated.json', import.meta.url), 'utf8'))
        .filter((q) => q.kind === 'main' && q.answers.length <= Math.max(6, answers.length)).flatMap((q) => [q.q.es, q.q.en]));
      check(!squeezed.length, `${size.name}: a ${answers.length}-answer board keeps its room under every question ${squeezed.join(' / ')}`);
      break;
    }
    await es.waitForFunction((n) => document.querySelectorAll('.tile.open').length === n, i + 1);
  }
  await es.waitForTimeout(1900);
  for (const [page, word] of [[es, 'rinoceronte'], [en, 'rhino']]) check((await page.locator('.guesses li').allTextContents()).join() === word, `${size.name}: the wrong guess stays listed, in this phone's language (${word})`);
  await snap(es, '10-keyboard-answers');
  const [clockBox, strike, pause] = await Promise.all(['.clock', '.strikes i.on', '.banner .pause'].map((s) => box(es, s)));
  check(strike.x + strike.width <= clockBox.x && clockBox.x + clockBox.width <= pause.x + 1, `${size.name}: strikes, clock and pause button don't overlap while typing`);
  layout.push(...(await es.evaluate(everyAnswer, [])).map((x) => `typing: ${x}`));
  const typing = await Promise.all(['.clock', '.question', '.board', '.guesses', '#answer'].map((s) => inside(es, s, size.keyboard)));
  check(typing.every(Boolean), `${size.name}: everything still fits above the keyboard with a wrong guess listed`);
  const strikes = await es.locator('.strikes i.on').count();
  await es.locator('#answer').fill('perro, gato y pez');
  await es.locator('#answer').press('Enter');
  await es.getByText('Solo una respuesta a la vez').waitFor();
  const asked = await Promise.all(['.clock', '.question', '.board', '.answer .taken', '#answer', '.answer-form .btn'].map((s) => inside(es, s, size.keyboard)));
  await snap(es, '10a-one-answer');
  check(asked.every(Boolean) && (await es.locator('.strikes i.on').count()) === strikes && (await es.locator('#answer').inputValue()) === 'perro, gato y pez',
    `${size.name}: several answers at once: asked for just one, no strike, text kept, all above the keyboard (${asked.map(Number).join('')})`);
  const small = await problems(es);
  await withKeyboard(es, false);
  check(await en.evaluate(() => document.querySelectorAll('.tile.open').length === 2), `${size.name}: the other phone's board updates live`);
  await en.getByRole('button', { name: 'Send reaction 🔥' }).click();
  await es.locator('.cheer-layer span', { hasText: '🔥' }).waitFor();
  await snap(en, '10b-reactions');
  // Under the longest question of the pack, which leaves the board the least room.
  const asked2 = await en.evaluate((text) => { const el = document.querySelector('.question'), was = el.textContent; el.textContent = text; return was; }, longest);
  layout.push(...(await en.evaluate(everyAnswer, allAnswers)).map((x) => `mid-round: ${x}`));
  await en.evaluate((text) => { document.querySelector('.question').textContent = text; }, asked2);
  check(true, `${size.name}: a reaction shows up on the other phone`);
  await en.getByRole('button', { name: 'Cambiar a español' }).click();
  await en.getByText('Turno de Guadalupe').waitFor();
  await en.getByRole('button', { name: 'Switch to English' }).click();
  await en.getByText('Guadalupe’s turn').waitFor();
  check(true, `${size.name}: language switches mid-game on one phone only`);

  for (const i of answers.keys()) {
    if (i < 2) continue;
    await es.locator('#answer').fill(answers[i].es);
    await es.locator('#answer').press('Enter');
    if (i < answers.length - 1) await es.waitForFunction((n) => document.querySelectorAll('.tile.open').length === n, i + 1);
  }
  await es.getByRole('button', { name: 'Siguiente ronda' }).waitFor();
  await es.waitForTimeout(2200);
  await snap(es, '11-fin-ronda');
  const shouts = (p) => p.evaluate(() => window.shouts + window.spoken.filter((s) => s === '¡Vamos a jugar!').length);
  check((await shouts(es)) === 1 && (await shouts(en)) === 1, `${size.name}: "¡Vamos a jugar!" is said once, in Spanish and in English`);
  await snap(en, '12-round-end');
  // The same screen with every answer in the pack, so a long one can't slip through by luck.
  for (const page of [es, en]) layout.push(...(await page.evaluate(everyAnswer, allAnswers)));
  const issues = [...layout, ...lobbyIssues, ...small, ...(await problems(es)), ...(await problems(en))];
  if (issues.length) throw new Error(`${size.name}:\n    ${[...new Set(issues)].join('\n    ')}`);
  check(await inside(es, '.next .btn', size.height), `${size.name}: next-round button reachable, no clipped text or overlapping tiles, all targets 44px or taller`);

  await es.getByRole('button', { name: 'Menú' }).click();
  await snap(es, '13-menu');
  if (errors.length) throw new Error(`${size.name} browser errors:\n${errors.join('\n')}`);
  check(true, `${size.name}: no horizontal scroll on 15 screens, no browser errors`);
}
