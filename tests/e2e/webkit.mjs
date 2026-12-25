// Plays a round in WebKit, the engine Safari uses. Optional: needs WebKitWebDriver (Debian/Ubuntu: webkit2gtk-driver) and a display.
//   npm run build && xvfb-run -a node tests/e2e/webkit.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { answersFor, BASES, check, Phone, sleep, startAll } from './harness.mjs';

const PORT = 4460;
const shots = new URL('../../test-results/', import.meta.url).pathname;
mkdirSync(shots, { recursive: true });
const env = await startAll();
const driver = spawn(process.env.WEBKIT_DRIVER ?? 'WebKitWebDriver', [`--port=${PORT}`], { stdio: 'ignore' });
let session;
const call = async (method, path, body) => {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, body: body && JSON.stringify(body) });
  const { value } = await res.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
};
const js = (script, ...args) => call('POST', `${session}/execute/sync`, { script, args });
const until = async (script, what) => {
  for (let i = 0; i < 150; i++) {
    if (await js(`return !!(${script})`)) return;
    await sleep(100);
  }
  throw new Error(`WebKit waited too long for ${what}`);
};
const find = async (css) => Object.values(await call('POST', `${session}/element`, { using: 'css selector', value: css }))[0];
const click = async (css) => call('POST', `${session}/element/${await find(css)}/click`, {});
const type = async (css, text) => call('POST', `${session}/element/${await find(css)}/value`, { text });
const snap = async (name) => writeFileSync(`${shots}webkit-${name}.png`, Buffer.from(await call('GET', `${session}/screenshot`), 'base64'));
const wide = () => js('return document.documentElement.scrollWidth - innerWidth');

let code = 0;
try {
  for (let i = 0; ; i++) {
    try { await call('GET', '/status'); break; } catch (e) { if (i > 50) throw e; await sleep(100); }
  }
  const { sessionId } = await call('POST', '/session', { capabilities: { alwaysMatch: {
    'webkitgtk:browserOptions': { binary: process.env.WEBKIT_BROWSER ?? '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation'] },
  } } });
  session = `/session/${sessionId}`;
  await call('POST', `${session}/window/rect`, { width: 390, height: 760 });
  const ana = new Phone('Ana', 0, 'es', 0), bob = new Phone('Bob', 1, 'en', 1);
  await ana.create();
  await bob.join(ana.code);
  await bob.connect();
  await call('POST', `${session}/url`, { url: BASES[0] });
  await js(`window.name = 'x'; localStorage.setItem('cpd:seat:' + arguments[0], arguments[1])`, ana.code, JSON.stringify(ana.seat));
  await call('POST', `${session}/url`, { url: `${BASES[0]}/j/${ana.code}` });
  await until(`document.querySelector('.roster')`, 'the lobby');
  const size = await js('return [innerWidth, innerHeight, navigator.userAgent]');
  console.log(`  ${size.join(' ')}`);
  await snap('1-lobby');
  await ana.post(`/api/rooms/${ana.code}/act`, { ...ana.seat, action: { type: 'start' } });
  await until(`document.querySelector('.buzzer[data-locked]')`, 'the locked buzzer');
  await snap('2-locked');
  await until(`document.querySelector('.buzzer:not([data-locked])')`, 'the buzzer');
  await click('.buzzer');
  await until(`document.querySelector('.answer-form:not(.parked)')`, 'the answer field');
  check(await js(`return document.activeElement.id === 'answer'`), 'WebKit: the buzzer opens the answer field');
  const answers = answersFor(bob.view.round.question);
  await type('#answer', answers[0].es);
  await click('.answer-form .btn');
  await until(`document.querySelector('.choose .btn')`, 'play or pass');
  await click('.choose .btn');
  await until(`document.querySelector('.answer-form:not(.parked)')`, 'the next turn');
  await sleep(1900);
  await snap('3-board');
  for (const a of answers.slice(1)) {
    const open = await js(`return document.querySelectorAll('.tile.open').length`);
    await type('#answer', a.en);
    await click('.answer-form .btn');
    await until(`document.querySelectorAll('.tile.open').length > ${open}`, `"${a.en}"`);
  }
  await until(`document.querySelector('.next .btn')`, 'the round end');
  await sleep(2200);
  await snap('4-round-end');
  check(await js(`return [...document.querySelectorAll('.tile')].every((a, i, l) => l.every((b, j) => { const r = a.getBoundingClientRect(), s = b.getBoundingClientRect(); return i >= j || r.bottom <= s.top + 1 || r.right <= s.left + 1; }))`), 'WebKit: no tiles overlap');
  check((await wide()) <= 0, 'WebKit: no horizontal scroll');
  check(bob.view.scores[0] === 100, 'WebKit: a whole round was played, 100 points');
  bob.vanish();
  console.log('PASS  webkit');
} catch (e) {
  code = 1;
  if (session) await snap('failed').catch(() => {});
  console.error('FAIL  webkit\n', e);
} finally {
  if (session) await call('DELETE', session).catch(() => {});
  driver.kill();
  env.stop();
}
process.exit(code);
