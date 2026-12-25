// All API routes live in one file so they share one server function (and its live connections).
import { randomBytes, randomInt } from 'node:crypto';
import { act, cleanName, cleanText, createGame, join, TV, viewFor, type Game } from '@/lib/engine';
import { applySnapshot, createFamily, familyAction, familyPage, isFamilyKey, missedBoard, snapshot, surveyAnswer, surveyPage } from '@/lib/family';
import { INSTANCE, cheer, context, goodbye, heartbeat, mutate, store, watch } from '@/lib/hub';
import { CHEERS, type Action, type FamilyAction, type Team } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const STREAM_MS = 270_000; // reconnect calmly before the platform cuts us off
const PING_MS = 5_000;
// No vowels (no accidental words) and no look-alikes: 0/O, 1/I/L, 2/Z, 5/S, 8/B, U/V.
const CODE_LETTERS = '34679CDFGHJKMNPQRTWXY';

type Params = { params: Promise<{ path: string[] }> };
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const fail = (error: string, status: number) => json({ error }, status);

const newId = () => randomBytes(6).toString('base64url');
const newToken = () => randomBytes(18).toString('base64url');
const newCode = () => Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
const asTeam = (t: unknown): Team => (t === 1 ? 1 : 0);

function seated(game: Game, pid: string, token: string) {
  return game.players.some((p) => p.id === pid && p.token === token);
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 20_000) throw new Error('bad');
  const body = JSON.parse(text || '{}');
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('bad');
  return body;
}

async function guarded(run: () => Promise<Response>) {
  try {
    return await run();
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message === 'setup') return fail('setup', 503);
    if (message === 'bad' || err instanceof SyntaxError) return fail('bad', 400);
    console.error(err);
    return fail('server', 500);
  }
}

export async function GET(req: Request, { params }: Params) {
  const [root, rawCode, what] = (await params).path;
  if (!rawCode) return fail('notfound', 404);
  if (root === 'families') {
    return guarded(async () => {
      if (!isFamilyKey(rawCode)) return fail('family', 404);
      const query = new URL(req.url).searchParams;
      const found = what === 'board' ? await missedBoard(rawCode, query.get('q') ?? '') : await familyPage(rawCode);
      return found ? json(found) : fail('family', 404);
    });
  }
  if (root === 'survey') {
    return guarded(async () => {
      const page = await surveyPage(rawCode, new URL(req.url).searchParams.get('me') ?? '');
      return page ? json(page) : fail('family', 404);
    });
  }
  if (root !== 'rooms') return fail('notfound', 404);
  const code = rawCode.toUpperCase();
  return guarded(async () => {
    const snap = await store().read(code);
    if (!snap?.game) return fail('room', 404);
    const game = snap.game;

    if (!what) {
      return json({
        code,
        phase: game.phase,
        teamNames: game.teamNames,
        together: game.settings.mode === 'together',
        teams: [0, 1].map((t) => game.players.filter((p) => p.team === t).map((p) => p.name)),
      });
    }

    // A TV sees what everyone may see, so the room code is enough.
    if (what === 'tv') return stream(req, code, TV, '');
    if (what === 'tvstate') return json(viewFor(game, TV, snap.online, Date.now(), snap.cheers));

    const pid = req.headers.get('x-pid') ?? '';
    const token = req.headers.get('x-token') ?? '';
    if (!seated(game, pid, token)) return fail('seat', 401);

    if (what === 'state') {
      await heartbeat(code, pid);
      const now = await mutate(code, () => ({ save: false, result: null }));
      return now ? json(viewFor(now.game, pid, now.online.add(pid), Date.now())) : fail('room', 404);
    }
    if (what === 'stream') return stream(req, code, pid, token);
    return fail('notfound', 404);
  });
}

async function stream(req: Request, code: string, pid: string, token: string) {
  await store().beat(code, [[pid, Date.now()]], INSTANCE);
  const encoder = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (line: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(line + '\n'));
        } catch {
          stop();
        }
      };
      const unwatch = watch(code, pid, (game, online, cheers) => {
        if (pid !== TV && !seated(game, pid, token)) {
          send(JSON.stringify({ gone: true }));
          return stop();
        }
        send(JSON.stringify(viewFor(game, pid, new Set(online).add(pid), Date.now(), cheers)));
      });
      const ping = setInterval(() => send('{}'), PING_MS);
      const end = setTimeout(() => stop(), STREAM_MS);
      stop = () => {
        if (!open) return;
        open = false;
        unwatch();
        clearInterval(ping);
        clearTimeout(end);
        try {
          controller.close();
        } catch {}
      };
      req.signal.addEventListener('abort', () => stop());
      // Send the current state right away instead of waiting for the next change.
      store()
        .read(code)
        .then((s) => s?.game && send(JSON.stringify(viewFor(s.game, pid, s.online.add(pid), Date.now()))))
        .catch(() => stop());
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}

export async function POST(req: Request, { params }: Params) {
  const [root, rawCode, what] = (await params).path;
  return guarded(async () => {
    const body = await readBody(req);

    if (root === 'families') {
      if (!rawCode) {
        const name = cleanText(body.name, 24);
        return name ? json({ id: await createFamily(name) }) : fail('name', 400);
      }
      if (!isFamilyKey(rawCode)) return fail('family', 404);
      const action = body.action as FamilyAction;
      if (!action || typeof action !== 'object') return fail('bad', 400);
      const error = await familyAction(rawCode, action);
      if (error) return fail(error, error === 'family' ? 404 : 400);
      return json({ ok: true, page: action.type === 'delete' ? null : await familyPage(rawCode) });
    }
    if (root === 'survey' && rawCode) {
      const error = await surveyAnswer(rawCode, String(body.me ?? ''), body.answers);
      return error ? fail(error, error === 'family' ? 404 : 400) : json({ ok: true });
    }
    if (root !== 'rooms') return fail('notfound', 404);

    if (!rawCode) {
      const name = cleanName(body.name);
      if (!name) return fail('name', 400);
      const seat = { id: newId(), token: newToken(), name, team: asTeam(body.team) };
      const family = isFamilyKey(body.family) ? await snapshot(body.family) : null;
      for (let i = 0; i < 20; i++) {
        const game = createGame(newCode(), Array.isArray(body.avoid) ? body.avoid : [], Date.now());
        if (family) Object.assign(game, { family: body.family, familyName: family.name });
        join(game, seat, context(new Set()));
        game.v = 1;
        if (await store().save(game, 0)) return json({ code: game.code, pid: seat.id, token: seat.token });
      }
      throw new Error('no free room code');
    }

    const code = rawCode.toUpperCase();
    if (what === 'join') {
      const name = cleanName(body.name);
      if (!name) return fail('name', 400);
      const seat = { id: newId(), token: newToken(), name, team: asTeam(body.team) };
      const done = await mutate(code, (game, ctx) => {
        const pid = join(game, { ...seat }, ctx);
        return { save: pid !== null, result: pid };
      });
      if (!done) return fail('room', 404);
      return done.result ? json({ code, pid: done.result, token: seat.token }) : fail('full', 409);
    }

    const pid = String(body.pid ?? '');
    const token = String(body.token ?? '');
    if (pid === TV) {
      if (what === 'beat') await heartbeat(code, TV);
      else if (what === 'bye') await goodbye(code, TV);
      else return fail('seat', 401);
      return json({ ok: true });
    }
    if (what === 'cheer') {
      const snap = await store().read(code);
      if (!snap?.game) return fail('room', 404);
      if (!seated(snap.game, pid, token)) return fail('seat', 401);
      const k = Number(body.k);
      if (!Number.isInteger(k) || !CHEERS[k]) return fail('bad', 400);
      await cheer(code, pid, k);
      return json({ ok: true });
    }
    if (what === 'family') {
      // The creator links or unlinks the family this game belongs to.
      const key = isFamilyKey(body.family) ? body.family : null;
      const snap = key ? await snapshot(key) : null;
      if (key && !snap) return fail('family', 404);
      const done = await mutate(code, (game) => {
        if (!seated(game, pid, token) || game.creator !== pid || game.phase !== 'lobby') return { save: false, result: false };
        game.family = key;
        applySnapshot(game, snap);
        return { save: true, result: true };
      });
      if (!done) return fail('room', 404);
      return done.result ? json({ ok: true }) : fail('stale', 409);
    }
    if (what === 'beat' || what === 'bye') {
      const snap = await store().read(code);
      if (!snap?.game) return fail('room', 404);
      if (!seated(snap.game, pid, token)) return fail('seat', 401);
      await (what === 'beat' ? heartbeat(code, pid) : goodbye(code, pid));
      return json({ ok: true });
    }
    if (what === 'act') {
      const action = body.action as Action;
      if (!action || typeof action !== 'object') return fail('bad', 400);
      // A new game picks up the family's latest questions, words and survey answers.
      const starting = action.type === 'start' || action.type === 'rematch';
      const linked = starting ? (await store().read(code))?.game?.family : null;
      const fresh = linked ? await snapshot(linked) : null;
      const done = await mutate(code, (game, ctx) => {
        if (!seated(game, pid, token)) return { save: false, result: { ok: false, error: 'seat' } };
        ctx.online.add(pid);
        if (linked && game.family === linked && (game.phase === 'lobby' || game.phase === 'over')) applySnapshot(game, fresh);
        const result = act(game, pid, action, ctx);
        return { save: result.ok, result };
      });
      if (!done) return fail('room', 404);
      if (done.result.error === 'seat') return fail('seat', 401);
      const still = done.game.players.some((p) => p.id === pid);
      return json({ ...done.result, view: still ? viewFor(done.game, pid, done.online, Date.now()) : null });
    }
    return fail('notfound', 404);
  });
}
