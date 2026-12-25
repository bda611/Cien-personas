// Starts a real Redis behind a small Upstash-style REST endpoint, plus two separate app servers
// sharing it, which is how the game runs when the host spreads phones over several servers.
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const REDIS = 6399, REST = 6398, TOKEN = 'test-token';
export const BASES = ['http://localhost:4101', 'http://localhost:4102'];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function redisClient() {
  const sock = net.connect(REDIS, '127.0.0.1');
  const waiting = [];
  let buf = Buffer.alloc(0);
  const parse = (at) => {
    const end = buf.indexOf('\r\n', at);
    if (end < 0) return null;
    const type = String.fromCharCode(buf[at]);
    const line = buf.toString('utf8', at + 1, end);
    if (type === '+') return [line, end + 2];
    if (type === '-') return [new Error(line), end + 2];
    if (type === ':') return [Number(line), end + 2];
    const n = Number(line);
    if (type === '$') {
      if (n < 0) return [null, end + 2];
      if (buf.length < end + 2 + n + 2) return null;
      return [buf.toString('utf8', end + 2, end + 2 + n), end + 4 + n];
    }
    if (n < 0) return [null, end + 2];
    const list = [];
    let pos = end + 2;
    for (let i = 0; i < n; i++) {
      const r = parse(pos);
      if (!r) return null;
      list.push(r[0]);
      pos = r[1];
    }
    return [list, pos];
  };
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (let r; buf.length && (r = parse(0)); ) {
      buf = buf.subarray(r[1]);
      waiting.shift()(r[0]);
    }
  });
  return (args) =>
    new Promise((resolve) => {
      waiting.push(resolve);
      sock.write(`*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(String(a))}\r\n${a}\r\n`).join(''));
    });
}

function subscribe(channel, onParts) {
  const sock = net.connect(REDIS, '127.0.0.1');
  sock.write(`*2\r\n$9\r\nSUBSCRIBE\r\n$${channel.length}\r\n${channel}\r\n`);
  let buf = '';
  sock.on('data', (d) => {
    buf += d;
    // Each message is three simple parts, e.g. *3 $7 message $8 cpd-ABCD $2 17 (or :1 for the confirmation).
    for (let m; (m = buf.match(/^\*3\r\n\$\d+\r\n(\w+)\r\n\$\d+\r\n([^\r]*)\r\n(?::(\d+)|\$\d+\r\n([^\r]*))\r\n/)); ) {
      buf = buf.slice(m[0].length);
      onParts([m[1], m[2], m[3] ?? m[4]]);
    }
  });
  sock.on('error', () => {});
  return () => sock.destroy();
}

export async function startAll() {
  const kids = [];
  const run = (cmd, args, env = {}) => {
    const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
    kids.push(p);
    return p;
  };
  run('redis-server', ['--port', String(REDIS), '--save', '', '--appendonly', 'no']);
  await sleep(400);
  const redis = redisClient();
  const stats = { commands: 0, pushes: 0 };
  const rest = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401).end('{"error":"auth"}');
    if (req.url.startsWith('/subscribe/')) {
      // Upstash streams subscriptions as server-sent events. "silent" confirms but never delivers.
      if (process.env.E2E_PUSH === 'off') return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const sub = subscribe(decodeURIComponent(req.url.slice(11)), (parts) => {
        if (parts[0] === 'message' && process.env.E2E_PUSH === 'silent') return;
        stats.pushes++;
        res.write(`data: ${parts.join(',')}\n\n`);
      });
      return req.on('close', sub);
    }
    stats.commands++;
    const out = await redis(JSON.parse(body));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(out instanceof Error ? { error: out.message } : { result: out }));
  });
  await new Promise((r) => rest.listen(REST, r));
  for (const base of BASES) {
    run('node', ['node_modules/next/dist/bin/next', 'start', '-p', new URL(base).port], {
      KV_REST_API_URL: `http://localhost:${REST}`, KV_REST_API_TOKEN: TOKEN,
    });
  }
  for (const base of BASES) {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(base)).ok) break;
      } catch {}
      if (i > 100) throw new Error(`${base} did not start (run "npm run build" first)`);
      await sleep(100);
    }
  }
  return {
    stats,
    stop() {
      kids.forEach((k) => k.kill());
      rest.close();
      rest.closeAllConnections();
    },
  };
}

const pack = JSON.parse(readFileSync(new URL('../../lib/questions.generated.json', import.meta.url), 'utf8'));
export const allAnswers = pack.filter((q) => q.kind === 'main').flatMap((q) => q.answers.flatMap((a) => (a.es === a.en ? [] : [[a.es, a.en], [a.en, a.es]])));
export const answersFor = (q) => pack.find((x) => x.q.es === q.es).answers;

/** What every phone must agree on. */
const shared = (v) => JSON.stringify([v.phase, v.paused, v.turn, v.turnId, v.deadline, v.scores, v.teamNames, v.round, v.winner, v.events,
  v.fast && [v.fast.cells, v.fast.total, v.fast.players, v.fast.step, v.fast.jackpot]]);

export class Phone {
  static latencies = [];
  constructor(name, team, lang, server) {
    Object.assign(this, { name, team, lang, server, seat: null, view: null, history: new Map(), abort: null, closed: true });
  }
  get base() { return BASES[this.server]; }
  async post(path, body) {
    const res = await fetch(this.base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  }
  async create() {
    const r = await this.post('/api/rooms', { name: this.name, team: this.team });
    this.code = r.code;
    this.seat = { pid: r.pid, token: r.token };
    return r.code;
  }
  async join(code) {
    const r = await this.post(`/api/rooms/${code}/join`, { name: this.name, team: this.team });
    if (!r.pid) throw new Error(`join failed: ${JSON.stringify(r)}`);
    this.code = code;
    this.seat = { pid: r.pid, token: r.token };
  }
  accept(v) {
    const text = shared(v);
    const old = this.history.get(v.v);
    if (old && old !== text) throw new Error(`${this.name}: version ${v.v} changed`);
    this.history.set(v.v, text);
    if (!this.view || v.v >= this.view.v) this.view = v;
  }
  async connect() {
    this.abort = new AbortController();
    this.closed = false;
    const mine = this.abort;
    const res = await fetch(`${this.base}/api/rooms/${this.code}/stream`, {
      headers: { 'x-pid': this.seat.pid, 'x-token': this.seat.token }, signal: mine.signal,
    });
    if (!res.ok) throw new Error(`stream ${res.status}`);
    this.beat = setInterval(() => this.post(`/api/rooms/${this.code}/beat`, this.seat).catch(() => {}), 8000);
    (async () => {
      let buf = '';
      const dec = new TextDecoder();
      try {
        for await (const chunk of res.body) {
          buf += dec.decode(chunk, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop();
          for (const l of lines) if (l.includes('"code"')) this.accept(JSON.parse(l));
        }
      } catch (e) {
        if (!mine.signal.aborted) throw e;
      }
    })();
    await this.until((v) => v, 'first view');
  }
  /** Waits out the time to read the question, then buzzes. */
  async buzz() {
    await this.until((v) => v.phase === 'buzz', 'buzz');
    await sleep(Math.max(0, this.view.buzzAt - Date.now()) + 20);
    return this.act({ type: 'buzz', turnId: this.view.turnId });
  }
  /** Signal lost: no goodbye, no heartbeats. */
  vanish() {
    clearInterval(this.beat);
    this.abort?.abort();
    this.closed = true;
  }
  async until(test, what, ms = 55000) {
    const t0 = Date.now();
    while (!(this.view && test(this.view))) {
      if (Date.now() - t0 > ms) throw new Error(`${this.name} waited too long for ${what} (phase ${this.view?.phase})`);
      await sleep(15);
    }
    return this.view;
  }
  async act(action) {
    const t0 = performance.now();
    const r = await this.post(`/api/rooms/${this.code}/act`, { ...this.seat, action });
    Phone.latencies.push(performance.now() - t0);
    if (r.view) this.accept(r.view);
    return r;
  }
  answer(text) { return this.act({ type: 'answer', turnId: this.view.turnId, text }); }
}

/** Every phone reaches the same version, and every version two phones saw was identical on both. */
export async function agree(phones, stats) {
  const target = Math.max(...phones.map((p) => p.view.v));
  await Promise.all(phones.map((p) => p.until((v) => v.v >= target, `version ${target}`, 3000)));
  const all = new Set(phones.flatMap((p) => [...p.history.keys()]));
  for (const v of all) {
    const seen = new Set(phones.map((p) => p.history.get(v)).filter(Boolean));
    if (seen.size > 1) throw new Error(`desync at version ${v}`);
  }
  if (stats) stats.checks = (stats.checks ?? 0) + 1;
}

export function check(cond, msg) {
  if (!cond) throw new Error(`FAILED: ${msg}`);
  console.log(`  ok  ${msg}`);
}
