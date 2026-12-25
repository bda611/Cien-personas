// SERVER ONLY. Room storage. Redis (Upstash REST) in production, memory for local play.
// Every write is compare-and-swap on the room version, so two servers can never both win.
import type { Game } from './engine';

export const ROOM_TTL_SECONDS = 6 * 60 * 60;
export const ONLINE_MS = 22_000;

export interface Snapshot {
  game: Game | null; // null when the caller already has this version
  v: number;
  online: Set<string>;
}

export interface Store {
  /** Returns null if the room doesn't exist (or expired). */
  read(code: string, knownVersion?: number): Promise<Snapshot | null>;
  /** Saves only if the stored version is still `expected` (0 = must not exist yet). */
  save(game: Game, expected: number): Promise<boolean>;
  /** `alive` pairs each player with the time their phone last spoke to us. */
  beat(code: string, alive: [string, number][], instance: string): Promise<void>;
  drop(code: string, pid: string, instance: string): Promise<void>;
}

function onlineFrom(entries: Iterable<[string, string]>): Set<string> {
  const now = Date.now();
  const set = new Set<string>();
  for (const [pid, value] of entries) if (now - Number(value.split(':')[0]) < ONLINE_MS) set.add(pid);
  return set;
}

class MemoryStore implements Store {
  rooms = new Map<string, { json: string; v: number; seen: Map<string, string>; expires: number }>();

  private room(code: string) {
    const r = this.rooms.get(code);
    if (r && r.expires < Date.now()) {
      this.rooms.delete(code);
      return undefined;
    }
    return r;
  }
  async read(code: string, known = -1) {
    const r = this.room(code);
    if (!r) return null;
    return { v: r.v, game: r.v === known ? null : (JSON.parse(r.json) as Game), online: onlineFrom(r.seen) };
  }
  async save(game: Game, expected: number) {
    const r = this.room(game.code);
    if ((r?.v ?? 0) !== expected) return false;
    this.rooms.set(game.code, {
      json: JSON.stringify(game), v: game.v, seen: r?.seen ?? new Map(), expires: Date.now() + ROOM_TTL_SECONDS * 1000,
    });
    return true;
  }
  async beat(code: string, alive: [string, number][], instance: string) {
    const r = this.room(code);
    if (!r) return;
    for (const [p, at] of alive) r.seen.set(p, `${at}:${instance}`);
    r.expires = Date.now() + ROOM_TTL_SECONDS * 1000;
  }
  async drop(code: string, pid: string, instance: string) {
    const r = this.room(code);
    if (r?.seen.get(pid)?.endsWith(`:${instance}`)) r.seen.delete(pid);
  }
}

const READ = `local v=redis.call('HGET',KEYS[1],'v')
if not v then return nil end
local d=''
if v~=ARGV[1] then d=redis.call('HGET',KEYS[1],'d') end
return {v,d,redis.call('HGETALL',KEYS[2])}`;
const SAVE = `local v=redis.call('HGET',KEYS[1],'v') or '0'
if v~=ARGV[1] then return 0 end
redis.call('HSET',KEYS[1],'v',ARGV[2],'d',ARGV[3])
redis.call('EXPIRE',KEYS[1],ARGV[4])
return 1`;
const BEAT = `if redis.call('EXPIRE',KEYS[1],ARGV[1])==0 then return 0 end
for i=2,#ARGV,2 do redis.call('HSET',KEYS[2],ARGV[i],ARGV[i+1]) end
redis.call('EXPIRE',KEYS[2],ARGV[1])
return 1`;
const DROP = `local s=redis.call('HGET',KEYS[1],ARGV[1])
if s and string.sub(s,-#ARGV[2])==ARGV[2] then redis.call('HDEL',KEYS[1],ARGV[1]) end
return 1`;

class RedisStore implements Store {
  constructor(private url: string, private token: string) {}

  private async command(args: (string | number)[]): Promise<unknown> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    const body = (await res.json()) as { result?: unknown; error?: string };
    if (!res.ok || body.error) throw new Error(`Redis: ${body.error ?? res.status}`);
    return body.result;
  }
  private keys(code: string) {
    return [`cpd:{${code}}:room`, `cpd:{${code}}:seen`];
  }
  async read(code: string, known = -1) {
    const r = (await this.command(['EVAL', READ, 2, ...this.keys(code), String(known)])) as [string, string, string[]] | null;
    if (!r) return null;
    const [v, d, flat] = r;
    const entries: [string, string][] = [];
    for (let i = 0; i < flat.length; i += 2) entries.push([flat[i], flat[i + 1]]);
    return { v: Number(v), game: d ? (JSON.parse(d) as Game) : null, online: onlineFrom(entries) };
  }
  async save(game: Game, expected: number) {
    const [room] = this.keys(game.code);
    const args = ['EVAL', SAVE, 1, room, String(expected), String(game.v), JSON.stringify(game), ROOM_TTL_SECONDS];
    return (await this.command(args)) === 1;
  }
  async beat(code: string, alive: [string, number][], instance: string) {
    if (!alive.length) return;
    const pairs = alive.flatMap(([pid, at]) => [pid, `${at}:${instance}`]);
    await this.command(['EVAL', BEAT, 2, ...this.keys(code), ROOM_TTL_SECONDS, ...pairs]);
  }
  async drop(code: string, pid: string, instance: string) {
    await this.command(['EVAL', DROP, 1, this.keys(code)[1], pid, `:${instance}`]);
  }
}

/** Accepts Vercel's Upstash variables with or without a custom prefix, and Upstash's own names. */
function redisConfig(): { url: string; token: string } | null {
  const env = process.env;
  for (const suffix of ['KV_REST_API_', 'REDIS_REST_']) {
    const urlKey = Object.keys(env).find((k) => k.endsWith(`${suffix}URL`) && env[k]);
    if (!urlKey) continue;
    const token = env[urlKey.replace(/URL$/, 'TOKEN')];
    if (token) return { url: env[urlKey]!, token };
  }
  return null;
}

const shared = globalThis as unknown as { __cpdStore?: Store | null };

/** Null means "hosted without a database": the app then shows setup steps instead of a broken game. */
export function getStore(): Store | null {
  if (shared.__cpdStore === undefined) {
    const cfg = redisConfig();
    shared.__cpdStore = cfg ? new RedisStore(cfg.url, cfg.token) : process.env.VERCEL ? null : new MemoryStore();
  }
  return shared.__cpdStore;
}
