// Acceptance test 6: iPhone-sized browsers driving the real interface.
// Chromium has no iPhone keyboard, so "keyboard open" is simulated by shrinking the window to what iOS leaves visible.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { answersFor, BASES, check } from './harness.mjs';

const SIZES = [
  { name: 'iPhone SE', width: 375, height: 553, keyboard: 293 },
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
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    pages.push(page);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !m.text().includes('Failed to load') && errors.push(m.text()));
    return page;
  };
  const slug = size.name.replace(/\W+/g, '-').toLowerCase();
  const snap = async (page, name) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) throw new Error(`${size.name} ${name}: ${wide}px of horizontal scroll`);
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
  const lobbyIssues = [...(await problems(es)), ...(await problems(en))];
  await es.getByRole('button', { name: 'Empezar juego' }).click();
  await es.getByText('Ronda 1').first().waitFor();
  await es.waitForTimeout(400);
  await snap(es, '05-ronda');

  await es.locator('.buzzer').waitFor();
  await es.waitForTimeout(300);
  await snap(es, '06-buzzer');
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
  await es.locator('#answer').fill(answers[0].en);
  await es.locator('#answer').press('Enter');
  await withKeyboard(es, false);
  await es.getByText('¿Jugar o pasar?').waitFor();
  await es.waitForTimeout(700);
  await snap(es, '08-decidir');
  await es.getByRole('button', { name: /^Jugar/ }).click();

  await withKeyboard(es, true);
  for (let i = 1; i < answers.length; i++) {
    await es.locator('#answer').fill(i === 2 ? 'zzqxj' : answers[i].es);
    await es.locator('#answer').press('Enter');
    if (i === 2) {
      await es.locator('.xs').waitFor();
      await en.locator('.xs').waitFor();
      await es.waitForTimeout(350);
      await snap(en, '09-strike');
      break;
    }
    await es.waitForFunction((n) => document.querySelectorAll('.tile.open').length === n, i + 1);
  }
  await es.waitForTimeout(1900);
  await snap(es, '10-keyboard-answers');
  const small = await problems(es);
  await withKeyboard(es, false);
  check(await en.evaluate(() => document.querySelectorAll('.tile.open').length === 2), `${size.name}: the other phone's board updates live`);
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
  await snap(en, '12-round-end');
  const issues = [...lobbyIssues, ...small, ...(await problems(es)), ...(await problems(en))];
  if (issues.length) throw new Error(`${size.name}:\n    ${[...new Set(issues)].join('\n    ')}`);
  check(await inside(es, '.next .btn', size.height), `${size.name}: next-round button reachable, no clipped text, all targets 44px or taller`);

  await es.getByRole('button', { name: 'Menú' }).click();
  await snap(es, '13-menu');
  if (errors.length) throw new Error(`${size.name} browser errors:\n${errors.join('\n')}`);
  check(true, `${size.name}: no horizontal scroll on 13 screens, no browser errors`);
}
