// SERVER ONLY. Room storage. Redis (Upstash REST) in production, memory for local play.
// Every write is compare-and-swap on the room version, so two servers can never both win.
import { hydrate, type Game } from './engine';
import type { Cheer } from './types';

export const ROOM_TTL_SECONDS = 6 * 60 * 60;
export const ONLINE_MS = 22_000;

export interface Snapshot {
  game: Game | null; // null when the caller already has this version
  v: number;
  online: Set<string>;
  cheers: Cheer[]; // reactions from the last few seconds
}

export interface Store {
  /** Returns null if the room doesn't exist (or expired). */
  read(code: string, knownVersion?: number): Promise<Snapshot | null>;
  /** Saves only if the stored version is still `expected` (0 = must not exist yet). */
  save(game: Game, expected: number): Promise<boolean>;
  /** `alive` pairs each player with the time their phone last spoke to us. */
  beat(code: string, alive: [string, number][], instance: string): Promise<void>;
  drop(code: string, pid: string, instance: string): Promise<void>;
  cheer(code: string, pid: string, k: number, instance: string): Promise<void>;
  /**
   * Calls `onNews` when any server changes the room ("version", or 0 for a reaction). Resolves when the
   * connection ends; `onReady` fires once it is confirmed. Null where the storage can't push.
   */
  listen: ((code: string, onReady: () => void, onNews: (v: number) => void, signal: AbortSignal) => Promise<void>) | null;
}

const CHEER_MS = 6000;

/** Players' last signs of life share one hash with their latest reaction ("r:<player>"). */
function presence(entries: Iterable<[string, string]>): { online: Set<string>; cheers: Cheer[] } {
  const now = Date.now();
  const online = new Set<string>();
  const cheers: Cheer[] = [];
  for (const [field, value] of entries) {
    const [a, b] = value.split(':');
    if (field.startsWith('r:')) {
      if (now - Number(b) < CHEER_MS) cheers.push({ pid: field.slice(2), k: Number(a), at: Number(b) });
    } else if (now - Number(a) < ONLINE_MS) online.add(field);
  }
  return { online, cheers };
}

class MemoryStore implements Store {
  listen = null;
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
    return { v: r.v, game: r.v === known ? null : hydrate(r.json), ...presence(r.seen) };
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
  async cheer(code: string, pid: string, k: number) {
    this.room(code)?.seen.set(`r:${pid}`, `${k}:${Date.now()}`);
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
redis.pcall('PUBLISH',ARGV[5],ARGV[2])
return 1`;
const CHEER = `if redis.call('EXISTS',KEYS[1])==0 then return 0 end
redis.call('HSET',KEYS[1],ARGV[1],ARGV[2])
redis.pcall('PUBLISH',ARGV[3],'0')
return 1`;
const BEAT = `if redis.call('EXPIRE',KEYS[1],ARGV[1])==0 then return 0 end
for i=2,#ARGV,2 do redis.call('HSET',KEYS[2],ARGV[i],ARGV[i+1]) end
redis.call('EXPIRE',KEYS[2],ARGV[1])
return 1`;
const DROP = `local s=redis.call('HGET',KEYS[1],ARGV[1])
if s and string.sub(s,-#ARGV[2])==ARGV[2] then redis.call('HDEL',KEYS[1],ARGV[1]) end
return 1`;

const channel = (code: string) => `cpd-${code}`;

export class RedisStore implements Store {
  constructor(private url: string, private token: string) {}

  async command(args: (string | number)[]): Promise<unknown> {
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
    return { v: Number(v), game: d ? hydrate(d) : null, ...presence(entries) };
  }
  async save(game: Game, expected: number) {
    const [room] = this.keys(game.code);
    const args = ['EVAL', SAVE, 1, room, String(expected), String(game.v), JSON.stringify(game), ROOM_TTL_SECONDS, channel(game.code)];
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
  async cheer(code: string, pid: string, k: number) {
    await this.command(['EVAL', CHEER, 1, this.keys(code)[1], `r:${pid}`, `${k}:${Date.now()}`, channel(code)]);
  }
  /** Upstash streams a Redis subscription as server-sent events: "data: message,<channel>,<payload>". */
  listen = async (code: string, onReady: () => void, onNews: (v: number) => void, signal: AbortSignal) => {
    const res = await fetch(`${this.url}/subscribe/${channel(code)}`, {
      headers: { authorization: `Bearer ${this.token}`, accept: 'text/event-stream' }, cache: 'no-store', signal,
    });
    if (!res.ok || !res.body) throw new Error(`subscribe: ${res.status}`);
    const decoder = new TextDecoder();
    const reader = res.body.getReader();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const [kind, , payload] = line.replace(/^data:\s*/, '').replaceAll('"', '').trim().split(',');
        if (kind === 'subscribe') onReady();
        else if (kind === 'message') onNews(Number(payload) || 0);
      }
    }
  };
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
