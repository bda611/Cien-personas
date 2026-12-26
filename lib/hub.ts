// SERVER ONLY. Ties the rulebook to storage and to the phones connected to this server.
// Any number of servers may watch the same room: whichever notices an expired clock first
// advances the game, and compare-and-swap discards the others' identical attempt.
import { randomBytes, randomInt } from 'node:crypto';
import { type Ctx, type Game, isDue, tick } from './engine';
import { recordProgress } from './family';
import { getStore, type Store } from './store';
import type { Cheer, Phase } from './types';

export const INSTANCE = randomBytes(4).toString('hex');
const CLIENT_SILENT_MS = 20_000;
const BEAT_EVERY_MS = 9_000;
const QUIET: Phase[] = ['lobby', 'over'];
// With push working, reading the room is only a safety net; without it, reading is how changes are noticed.
const PACE_PUSH = 2500;
const PACE_PLAY = 400;
const PACE_QUIET = 1000;
const PUSH_LATE_MS = 1500;

type Listener = (game: Game, online: Set<string>, cheers: Cheer[]) => void;

interface Watch {
  game: Game | null;
  online: Set<string>;
  listeners: Set<Listener>;
  alive: Map<string, number>; // players connected here -> last sign of life
  lastBeat: number;
  timer: ReturnType<typeof setTimeout> | null;
  cheers: Cheer[];
  presenceKey: string;
  running: boolean;
  again: boolean;
  push: AbortController | null; // open subscription, once confirmed by `pushing`
  pushing: boolean;
  heard: number; // newest version announced to us
  changedAt: number; // when we last saw a new version, 0 before the first change
}

const shared = globalThis as unknown as { __cpdWatches?: Map<string, Watch> };
const watches = (shared.__cpdWatches ??= new Map<string, Watch>());

export function store(): Store {
  const s = getStore();
  if (!s) throw new Error('setup');
  return s;
}

const rng = () => randomInt(0, 2 ** 32) / 2 ** 32;
export const context = (online: Set<string>): Ctx => ({ now: Date.now(), rng, online });

export interface Committed<T> {
  game: Game;
  online: Set<string>;
  result: T;
}

/** Load → change → save, retrying if somebody else saved first. `change` returns save=false to only read. */
export async function mutate<T>(
  code: string,
  change: (game: Game, ctx: Ctx) => { save: boolean; result: T },
): Promise<Committed<T> | null> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const snap = await store().read(code);
    if (!snap?.game) return null;
    const game = snap.game;
    const before = { phase: game.phase, extra: game.extra, round: game.round };
    const ctx = context(snap.online);
    const ticked = tick(game, ctx);
    const { save, result } = change(game, ctx);
    if (!ticked && !save) return { game, online: snap.online, result };
    game.v = snap.v + 1;
    if (await store().save(game, snap.v)) {
      publish(code, game, snap.online, snap.cheers);
      await recordProgress(before, game).catch((err) => console.error('family record', err));
      return { game, online: snap.online, result };
    }
    await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
  }
  throw new Error('busy');
}

const presenceKey = (online: Set<string>, cheers: Cheer[]) => [...online].sort().join() + '|' + cheers.map((c) => c.at).join();

function publish(code: string, game: Game, online: Set<string>, cheers: Cheer[]) {
  const w = watches.get(code);
  if (!w || (w.game && w.game.v > game.v)) return;
  if (w.game && game.v > w.game.v) w.changedAt = Date.now();
  Object.assign(w, { game, online, cheers, presenceKey: presenceKey(online, cheers) });
  for (const l of w.listeners) l(game, online, cheers);
}

/** Asks Redis to tell us about changes. Any doubt about it and the watch goes back to frequent reads. */
function subscribe(code: string, w: Watch) {
  const listen = store().listen;
  if (!listen) return;
  const abort = (w.push = new AbortController());
  const off = () => {
    if (w.push === abort) w.pushing = false;
  };
  listen(
    code,
    () => {
      w.pushing = true;
      w.changedAt = 0;
    },
    (v) => {
      w.heard = Math.max(w.heard, v);
      if (!w.game || v === 0 || v > w.game.v) wake(code, w);
    },
    abort.signal,
  ).then(off, off);
}

function wake(code: string, w: Watch) {
  if (w.running) w.again = true;
  else {
    if (w.timer) clearTimeout(w.timer);
    void step(code, w);
  }
}

async function step(code: string, w: Watch) {
  w.running = true;
  w.again = false;
  try {
    const now = Date.now();
    if (now - w.lastBeat > BEAT_EVERY_MS) {
      w.lastBeat = now;
      const here = [...w.alive].filter(([, t]) => now - t < CLIENT_SILENT_MS);
      await store().beat(code, here, INSTANCE);
    }
    const snap = await store().read(code, w.game?.v ?? -1);
    if (snap) {
      const game = snap.game ?? w.game!;
      if (snap.game || presenceKey(snap.online, snap.cheers) !== w.presenceKey) publish(code, game, snap.online, snap.cheers);
      if (isDue(game, Date.now())) await mutate(code, () => ({ save: false, result: null }));
    }
  } catch (err) {
    console.error('watch', code, err);
  }
  w.running = false;
  if (!w.listeners.size) {
    w.push?.abort();
    watches.delete(code);
    return;
  }
  const g = w.game;
  // Every change is announced, our own included. One that never arrives means push isn't working here.
  if (w.pushing && w.changedAt && g && g.v > w.heard && Date.now() - w.changedAt > PUSH_LATE_MS) {
    console.warn('push updates are not arriving; reading more often instead');
    w.pushing = false;
    w.push?.abort();
  }
  const pace = w.pushing ? (w.changedAt && g && g.v > w.heard ? PUSH_LATE_MS + 50 : PACE_PUSH) : g && !QUIET.includes(g.phase) ? PACE_PLAY : PACE_QUIET;
  const due = g?.deadline && !g.paused ? g.deadline - Date.now() : Infinity;
  const wait = w.again ? 0 : Math.max(40, Math.min(pace, due > 0 ? due + 5 : PACE_PLAY));
  w.timer = setTimeout(() => step(code, w), wait);
}

export function watch(code: string, pid: string, listener: Listener): () => void {
  let w = watches.get(code);
  if (!w) {
    w = {
      game: null, online: new Set(), cheers: [], listeners: new Set(), alive: new Map(), lastBeat: Date.now(), timer: null, presenceKey: '',
      running: false, again: false, push: null, pushing: false, heard: 0, changedAt: 0,
    };
    watches.set(code, w);
    subscribe(code, w);
    w.timer = setTimeout(() => step(code, w!), 0);
  }
  w.listeners.add(listener);
  w.alive.set(pid, Date.now());
  return () => w!.listeners.delete(listener);
}

/** A phone says it's still there. Batched through the local watcher when there is one. */
export async function heartbeat(code: string, pid: string) {
  const w = watches.get(code);
  if (w?.alive.has(pid)) w.alive.set(pid, Date.now());
  else await store().beat(code, [[pid, Date.now()]], INSTANCE);
}

export async function goodbye(code: string, pid: string) {
  watches.get(code)?.alive.delete(pid);
  await store().drop(code, pid, INSTANCE);
}

const lastCheer = new Map<string, number>();
export async function cheer(code: string, pid: string, k: number) {
  const now = Date.now();
  if (now - (lastCheer.get(pid) ?? 0) < 700) return;
  if (lastCheer.size > 500) lastCheer.clear();
  lastCheer.set(pid, now);
  await store().cheer(code, pid, k, INSTANCE);
  const w = watches.get(code);
  if (w) wake(code, w);
}
