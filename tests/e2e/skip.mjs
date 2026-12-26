// A question nobody can answer: the skip button appears once everyone has tried, and brings a new question and pair.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { answersFor, BASES, check, Phone } from './harness.mjs';

const shots = new URL('../../test-results/', import.meta.url).pathname;

export async function skip() {
  mkdirSync(shots, { recursive: true });
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const phones = [new Phone('Ana', 0, 'es', 0), new Phone('Beto', 0, 'es', 1), new Phone('Caro', 1, 'en', 0), new Phone('Dan', 1, 'en', 1)];
  const [ana, beto, caro, dan] = phones;
  try {
    const code = await ana.create();
    for (const p of [beto, caro, dan]) await p.join(code);
    await Promise.all(phones.map((p) => p.connect()));
    // Real screens for two of the seats.
    const open = async (who, height) => {
      const ctx = await browser.newContext({ viewport: { width: 375, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: who.lang === 'es' ? 'es-MX' : 'en-US' });
      await ctx.addInitScript(([c, seat]) => localStorage.setItem(`cpd:seat:${c}`, JSON.stringify(seat)), [code, who.seat]);
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(`${BASES[1]}/j/${code}`);
      return page;
    };
    const es = await open(beto, 553), en = await open(dan, 659);
    await ana.act({ type: 'start' });
    await ana.until((v) => v.phase === 'buzz', 'buzz');
    const all = (test, what) => Promise.all(phones.map((p) => p.until(test, what)));
    const by = (id) => phones.find((p) => p.seat.pid === id);
    const buzz = async () => {
      const rep = by(ana.view.round.reps[0]);
      await rep.until((v) => v.v >= ana.view.v, 'same version');
      const r = await rep.buzz();
      if (!r.ok) throw new Error(`buzz: ${r.error}`);
      await all((v) => v.phase === 'face', 'face');
    };
    await buzz();
    const before = ana.view.round;
    for (let i = 0; i < 4; i++) {
      if (ana.view.round.canSkip || (await es.locator('.skip').count())) throw new Error(`skip offered after ${i} turns`);
      const { turnId } = ana.view;
      await by(ana.view.turn).answer(`zzqxj${'abcd'[i]}`);
      await all((v) => v.turnId > turnId, 'the next turn');
    }
    check(ana.view.round.canSkip, 'skip is offered once all four players have missed');
    await en.locator('.skip').waitFor();
    await es.locator('.skip').waitFor();
    await en.waitForTimeout(2300); // let the message about the last answer clear
    for (const [page, name] of [[es, 'es'], [en, 'en']]) {
      await page.screenshot({ path: `${shots}skip-1-${name}.png` });
      const fits = await page.evaluate(() => {
        const b = document.querySelector('.skip').getBoundingClientRect();
        return b.height >= 44 && b.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth;
      });
      const gaps = await page.locator('.tile').evaluateAll((l) => { const r = l.map((x) => x.getBoundingClientRect()); return r.every((a, i) => r.every((b, j) => j <= i || b.top >= a.bottom - 1 || b.left >= a.right - 1)); });
      check(gaps, `the board keeps its room next to it (${name})`);
      check(fits, `the skip button fits on the screen (${name})`);
    }
    await en.locator('.skip').tap();
    if (ana.view.phase !== 'face') throw new Error('one tap was enough');
    await en.getByText('Skip it for everyone? Tap again').tap();
    await all((v) => v.phase === 'intro', 'the new start');
    await es.getByText('Dan saltó la pregunta').waitFor();
    await es.screenshot({ path: `${shots}skip-2-es.png` });
    const after = ana.view.round;
    check(after.n === 1 && [0, 1].every((t) => after.reps[t] !== before.reps[t] || by(after.reps[t])) && after.wrong.length === 0, 'same round, clean board');
    check((await es.getByText('¡Vamos a jugar!').count()) === 0, '"¡Vamos a jugar!" is not said again');
    await all((v) => v.phase === 'buzz', 'buzz');
    check(ana.view.round.question.es !== before.question.es, 'a different question');
    await buzz();
    await by(ana.view.turn).answer(answersFor(ana.view.round.question)[0].es);
    await all((v) => v.phase === 'choose', 'the game to go on');
    check(!ana.view.round.canSkip, 'no skipping once an answer is on the board');
  } finally {
    phones.forEach((p) => p.vanish());
    await browser.close();
  }
}
