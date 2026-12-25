// SERVER ONLY. Ties the rulebook to storage and to the phones connected to this server.
// Any number of servers may watch the same room: whichever notices an expired clock first
// advances the game, and compare-and-swap discards the others' identical attempt.
import { randomBytes, randomInt } from 'node:crypto';
import { type Ctx, type Game, isDue, tick } from './engine';
import { getStore, type Store } from './store';
import type { Phase } from './types';

export const INSTANCE = randomBytes(4).toString('hex');
const CLIENT_SILENT_MS = 20_000;
const BEAT_EVERY_MS = 9_000;
const QUIET: Phase[] = ['lobby', 'over'];

type Listener = (game: Game, online: Set<string>) => void;

interface Watch {
  game: Game | null;
  online: Set<string>;
  listeners: Set<Listener>;
  alive: Map<string, number>; // players connected here -> last sign of life
  lastBeat: number;
  timer: ReturnType<typeof setTimeout> | null;
  presenceKey: string;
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
    const ctx = context(snap.online);
    const ticked = tick(game, ctx);
    const { save, result } = change(game, ctx);
    if (!ticked && !save) return { game, online: snap.online, result };
    game.v = snap.v + 1;
    if (await store().save(game, snap.v)) {
      publish(code, game, snap.online);
      return { game, online: snap.online, result };
    }
    await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
  }
  throw new Error('busy');
}

function publish(code: string, game: Game, online: Set<string>) {
  const w = watches.get(code);
  if (!w || (w.game && w.game.v > game.v)) return;
  w.game = game;
  w.online = online;
  w.presenceKey = [...online].sort().join();
  for (const l of w.listeners) l(game, online);
}

async function step(code: string, w: Watch) {
  try {
    const now = Date.now();
    if (now - w.lastBeat > BEAT_EVERY_MS) {
      w.lastBeat = now;
      const here = [...w.alive].filter(([, t]) => now - t < CLIENT_SILENT_MS).map(([pid]) => pid);
      await store().beat(code, here, INSTANCE);
    }
    const snap = await store().read(code, w.game?.v ?? -1);
    if (snap) {
      const game = snap.game ?? w.game!;
      if (snap.game || [...snap.online].sort().join() !== w.presenceKey) publish(code, game, snap.online);
      if (isDue(game, Date.now())) await mutate(code, () => ({ save: false, result: null }));
    }
  } catch (err) {
    console.error('watch', code, err);
  }
  if (!w.listeners.size) {
    watches.delete(code);
    return;
  }
  const g = w.game;
  const pace = g && !QUIET.includes(g.phase) ? 350 : 900;
  const due = g?.deadline ? g.deadline - Date.now() : Infinity;
  w.timer = setTimeout(() => step(code, w), Math.max(40, Math.min(pace, due > 0 ? due + 5 : pace)));
}

export function watch(code: string, pid: string, listener: Listener): () => void {
  let w = watches.get(code);
  if (!w) {
    w = { game: null, online: new Set(), listeners: new Set(), alive: new Map(), lastBeat: Date.now(), timer: null, presenceKey: '' };
    watches.set(code, w);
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
  else await store().beat(code, [pid], INSTANCE);
}

export async function goodbye(code: string, pid: string) {
  watches.get(code)?.alive.delete(pid);
  await store().drop(code, pid, INSTANCE);
}
