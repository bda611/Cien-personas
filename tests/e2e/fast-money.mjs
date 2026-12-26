// Fast Money through the real screens on two phones: volunteer, type, skip, "try again", reveal, rematch.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { answersFor, BASES, check, Phone } from './harness.mjs';

const shots = new URL('../../test-results/', import.meta.url).pathname;

export async function fastMoney() {
  mkdirSync(shots, { recursive: true });
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const pages = [];
  try {
    const cy = new Phone('Cy', 1, 'en', 0);
    const code = await cy.create();
    const open = async (name, lang, server) => {
      const ctx = await browser.newContext({ viewport: { width: 393, height: 659 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: lang === 'es' ? 'es-MX' : 'en-US' });
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      pages.push(page);
      await page.goto(`${BASES[server]}/j/${code}`);
      await page.locator('#name').fill(name);
      await page.locator('.team-choice.t0').click();
      await page.locator('.btn.primary').click();
      await page.locator('.lobby').waitFor();
      // A helper that shares this phone's seat, to get through the main rounds quickly.
      const helper = new Phone(name, 0, lang, server);
      helper.code = code;
      helper.seat = await page.evaluate((c) => JSON.parse(localStorage.getItem(`cpd:seat:${c}`)), code);
      await helper.connect();
      return { page, helper };
    };
    await cy.connect();
    const ana = await open('Ana', 'es', 0);
    const bob = await open('Bob', 'en', 1);
    const helpers = [ana.helper, bob.helper];
    await cy.act({ type: 'start' });
    while (cy.view.phase !== 'fmPick') {
      await cy.until((v) => v.phase === 'buzz' || v.phase === 'fmPick', 'next round');
      if (cy.view.phase === 'fmPick') break;
      const rep = helpers.find((h) => h.seat.pid === cy.view.round.reps[0]);
      const list = answersFor(cy.view.round.question);
      await rep.buzz();
      await rep.answer(list[0].es);
      await rep.act({ type: 'choose', turnId: rep.view.turnId, choice: 'play' });
      let last = rep;
      for (let i = 1; i < list.length; i++) {
        const next = helpers.find((h) => h.seat.pid === last.view.turn);
        await next.until((v) => v.v >= last.view.v, 'turn');
        await next.answer(list[i].en);
        last = next;
      }
      await cy.until((v) => v.phase === 'roundEnd', 'round end');
      await cy.act({ type: 'next' });
    }
    const snap = (who, name) => who.page.screenshot({ path: `${shots}fast-${name}.png` });
    await ana.page.getByRole('button', { name: '¡Yo juego!' }).click();
    await bob.page.getByRole('button', { name: 'I’ll play!' }).click();
    await bob.page.getByText('Ana', { exact: true }).waitFor();
    await snap(ana, '1-volunteer');
    await cy.act({ type: 'fmConfirm' });

    await ana.page.getByRole('button', { name: '¡Listo, empezar!' }).click();
    await ana.page.locator('#fast-answer').waitFor();
    check((await ana.page.evaluate(() => document.activeElement.id)) === 'fast-answer', 'Fast Money: the answer field is focused on start');
    await ana.page.setViewportSize({ width: 393, height: 323 });
    await ana.page.waitForTimeout(250);
    await snap(ana, '2-typing');
    await snap(bob, '3-waiting');
    const field = await ana.page.locator('#fast-answer').boundingBox();
    const clock = await ana.page.locator('.clock').boundingBox();
    const question = await ana.page.locator('.question').boundingBox();
    check(clock.y >= 0 && question.y >= clock.y && field.y >= question.y + question.height - 1 && field.y + field.height <= 323, 'Fast Money: clock, question and input fit above the keyboard');

    await ana.page.locator('#fast-answer').fill('zzqxj, wwkkp');
    await ana.page.locator('#fast-answer').press('Enter');
    await ana.page.getByText('Solo una respuesta a la vez').waitFor();
    check((await ana.page.locator('#fast-answer').inputValue()) === 'zzqxj, wwkkp' && (await ana.page.locator('.pips .on').count()) === 0, 'Fast Money: several answers at once: asked for just one, same question');
    await ana.page.locator('#fast-answer').fill('');

    const read = async (who) => answersFor({ es: ana.helper.view.fast.questions?.find((q) => Object.values(q).includes(who))?.es ?? who });
    const first = await ana.page.locator('.question').textContent();
    await ana.page.getByRole('button', { name: 'Saltar' }).click();
    for (let i = 0; i < 5; i++) {
      const q = await ana.page.locator('.question').textContent();
      if (i === 0) check(q !== first, 'Fast Money: skip moves on and the skipped question comes back');
      await ana.page.locator('#fast-answer').fill((await read(q))[2].es);
      await ana.page.locator('#fast-answer').press('Enter');
    }
    await bob.page.getByRole('button', { name: 'Ready, start!' }).click();
    await bob.helper.until((v) => v.fast.questions, 'questions');
    const qs = bob.helper.view.fast.questions;
    const boardOf = (text) => answersFor(qs.find((q) => q.en === text));
    const q1 = await bob.page.locator('.question').textContent();
    await bob.page.locator('#fast-answer').fill(boardOf(q1)[2].en);
    await bob.page.locator('#fast-answer').press('Enter');
    await bob.page.getByText('Already taken! Try again').waitFor();
    await snap(bob, '4-try-again');
    check((await bob.page.locator('.question').textContent()) === q1, 'Fast Money: a repeated answer brings the question back with "Try again"');
    let gave = null;
    for (let i = 0; i < 5; i++) {
      const q = await bob.page.locator('.question').textContent();
      gave ??= q; // the first answer is wrong, to be defended afterwards
      await bob.page.locator('#fast-answer').fill(gave === q ? 'zzqxw' : boardOf(q)[3].en);
      await bob.page.locator('#fast-answer').press('Enter');
    }
    await cy.until((v) => v.phase === 'fmReveal' && v.fast.step >= 7, 'reveal');
    await ana.page.setViewportSize({ width: 393, height: 659 });
    await ana.page.waitForTimeout(1300);
    await snap(ana, '5-reveal');
    await cy.until((v) => v.phase === 'fmReview' || v.phase === 'over', 'the review');
    const low = 1;
    check(cy.view.phase === 'fmReview', 'Fast Money: a rejected answer can be defended before the verdict');
    {
      check(cy.view.fast.review.boards.filter(Boolean).length === 1, 'Fast Money: only the disputed question opens its answers');
      await bob.page.getByRole('button', { name: 'That should count!' }).click();
      await bob.page.waitForTimeout(300);
      await snap(bob, '5b-defend');
      await bob.page.getByRole('button', { name: boardOf(gave)[low].en, exact: true }).click();
      await cy.until((v) => v.fast.review?.appeal, 'the vote');
      check((await bob.helper.act({ type: 'vote', yes: true })).ok === false, 'Fast Money: the winners cannot vote for themselves');
      await cy.act({ type: 'vote', yes: true });
    }
    await cy.until((v) => v.phase === 'over', 'the end');
    await bob.page.waitForTimeout(900);
    await snap(bob, '6-over');
    const total = Number(await bob.page.locator('.fast-total b').textContent());
    const expected = qs.reduce((n, q) => n + answersFor(q)[2].points + answersFor(q)[q.en === gave ? low : 3].points, 0);
    check(total === expected, `Fast Money: screen shows ${total}, the right total`);
    check(await bob.page.getByText(total >= 200 ? 'Jackpot!' : 'So close!').isVisible(), 'Fast Money: final verdict shown');
    check((await ana.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'Fast Money: no horizontal scroll');
    [cy, ...helpers].forEach((p) => p.vanish());
  } catch (e) {
    await Promise.all(pages.map((p, i) => p.screenshot({ path: `${shots}failed-fast-${i}.png` }).catch(() => {})));
    throw e;
  } finally {
    await browser.close();
  }
}
