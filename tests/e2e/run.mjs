// Runs the end-to-end tests side by side against the production build: npm run build && npm run test:e2e
import { Phone, startAll } from './harness.mjs';
import { fastMoney } from './fast-money.mjs';
import { extras } from './extras.mjs';
import { fullGame } from './full-game.mjs';
import { secrets } from './secrets.mjs';
import { mobile } from './mobile.mjs';
import { reconnect } from './reconnect.mjs';
import { skip } from './skip.mjs';

const all = { fullGame, reconnect, secrets, mobile, fastMoney, extras, skip };
const picked = process.argv.slice(2); // e.g. "npm run test:e2e -- mobile" runs just that one
const tests = Object.fromEntries(Object.entries(all).filter(([name]) => !picked.length || picked.includes(name)));

const env = await startAll();
const began = Date.now();
const results = await Promise.allSettled(Object.values(tests).map((run) => run()));
env.stop();
let failed = false;
Object.keys(tests).forEach((name, i) => {
  const r = results[i];
  console.log(`${r.status === 'fulfilled' ? 'PASS' : 'FAIL'}  ${name}`);
  if (r.status === 'rejected') {
    failed = true;
    console.error(r.reason);
  }
});
const l = Phone.latencies.sort((a, b) => a - b);
console.log(`Actions: ${l.length}, median ${l[l.length >> 1]?.toFixed(0)} ms, slowest ${l.at(-1)?.toFixed(0)} ms (local). Redis commands: ${env.stats.commands} (plus ${env.stats.pushes} pushes) in ${((Date.now() - began) / 1000).toFixed(0)} s`);
process.exit(failed ? 1 : 0);
