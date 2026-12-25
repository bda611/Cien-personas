// SERVER ONLY. What a family chooses to keep between game nights. Rooms not linked to a family never touch this.
import { getStore, RedisStore } from './store';

const TTL = 400 * 24 * 60 * 60; // forgotten after about a year without use
const MAX_GAMES = 200, MAX_MISSED = 400, MAX_PEOPLE = 300;

export interface FamilyStore {
  load(id: string): Promise<{ v: number; json: string } | null>;
  save(id: string, json: string, expected: number): Promise<boolean>;
  addGame(id: string, json: string): Promise<void>;
  games(id: string): Promise<string[]>;
  addMissed(id: string, fields: string[]): Promise<void>;
  missed(id: string): Promise<[string, string][]>;
  dropMissed(id: string, field: string): Promise<void>;
  respond(id: string, person: string, json: string): Promise<boolean>;
  response(id: string, person: string): Promise<string | null>;
  responses(id: string): Promise<string[]>;
  linkSurvey(sid: string, id: string): Promise<void>;
  surveyFamily(sid: string): Promise<string | null>;
  remove(id: string, sid: string): Promise<void>;
}

class MemoryFamilies implements FamilyStore {
  private docs = new Map<string, { v: number; json: string }>();
  private lists = new Map<string, string[]>();
  private hashes = new Map<string, Map<string, string>>();
  private surveys = new Map<string, string>();
  private hash(key: string) {
    let h = this.hashes.get(key);
    if (!h) this.hashes.set(key, (h = new Map()));
    return h;
  }
  async load(id: string) { return this.docs.get(id) ?? null; }
  async save(id: string, json: string, expected: number) {
    if ((this.docs.get(id)?.v ?? 0) !== expected) return false;
    this.docs.set(id, { v: expected + 1, json });
    return true;
  }
  async addGame(id: string, json: string) { this.lists.set(id, [json, ...(this.lists.get(id) ?? [])].slice(0, MAX_GAMES)); }
  async games(id: string) { return this.lists.get(id) ?? []; }
  async addMissed(id: string, fields: string[]) {
    const h = this.hash(`m${id}`);
    for (const f of fields) if (h.has(f) || h.size < MAX_MISSED) h.set(f, String(Number(h.get(f) ?? 0) + 1));
  }
  async missed(id: string) { return [...this.hash(`m${id}`)]; }
  async dropMissed(id: string, field: string) { this.hash(`m${id}`).delete(field); }
  async respond(id: string, person: string, json: string) {
    const h = this.hash(`r${id}`);
    if (!h.has(person) && h.size >= MAX_PEOPLE) return false;
    h.set(person, json);
    return true;
  }
  async response(id: string, person: string) { return this.hash(`r${id}`).get(person) ?? null; }
  async responses(id: string) { return [...this.hash(`r${id}`).values()]; }
  async linkSurvey(sid: string, id: string) { this.surveys.set(sid, id); }
  async surveyFamily(sid: string) { return this.surveys.get(sid) ?? null; }
  async remove(id: string, sid: string) {
    this.docs.delete(id); this.lists.delete(id); this.hashes.delete(`m${id}`); this.hashes.delete(`r${id}`); this.surveys.delete(sid);
  }
}

// Using any part of a family's data keeps all of it for another year.
const KEEP = `for i=1,#KEYS do redis.call('EXPIRE',KEYS[i],${TTL}) end`;
const SAVE = `local v=redis.call('HGET',KEYS[1],'v') or '0'
if v~=ARGV[1] then return 0 end
redis.call('HSET',KEYS[1],'v',ARGV[2],'d',ARGV[3])
${KEEP}
return 1`;
const LOG = `if redis.call('EXISTS',KEYS[1])==0 then return 0 end
redis.call('LPUSH',KEYS[2],ARGV[1])
redis.call('LTRIM',KEYS[2],0,${MAX_GAMES - 1})
${KEEP}
return 1`;
const MISS = `if redis.call('EXISTS',KEYS[1])==0 then return 0 end
for i=1,#ARGV do
if redis.call('HEXISTS',KEYS[3],ARGV[i])==1 or redis.call('HLEN',KEYS[3])<${MAX_MISSED} then redis.call('HINCRBY',KEYS[3],ARGV[i],1) end
end
${KEEP}
return 1`;
const RESPOND = `if redis.call('EXISTS',KEYS[1])==0 then return 0 end
if redis.call('HEXISTS',KEYS[4],ARGV[1])==0 and redis.call('HLEN',KEYS[4])>=${MAX_PEOPLE} then return 0 end
redis.call('HSET',KEYS[4],ARGV[1],ARGV[2])
${KEEP}
return 1`;

class RedisFamilies implements FamilyStore {
  constructor(private redis: RedisStore) {}
  private keys(id: string) {
    return ['doc', 'games', 'missed', 'answers'].map((k) => `cpd:{fam:${id}}:${k}`);
  }
  private eval(script: string, id: string, ...args: string[]) {
    return this.redis.command(['EVAL', script, 4, ...this.keys(id), ...args]);
  }
  async load(id: string) {
    const [v, json] = (await this.redis.command(['HMGET', this.keys(id)[0], 'v', 'd'])) as (string | null)[];
    return v && json ? { v: Number(v), json } : null;
  }
  async save(id: string, json: string, expected: number) {
    return (await this.eval(SAVE, id, String(expected), String(expected + 1), json)) === 1;
  }
  async addGame(id: string, json: string) { await this.eval(LOG, id, json); }
  async games(id: string) { return (await this.redis.command(['LRANGE', this.keys(id)[1], 0, -1])) as string[]; }
  async addMissed(id: string, fields: string[]) { await this.eval(MISS, id, ...fields); }
  async missed(id: string) {
    const flat = (await this.redis.command(['HGETALL', this.keys(id)[2]])) as string[];
    return flat.flatMap((f, i): [string, string][] => (i % 2 ? [] : [[f, flat[i + 1]]]));
  }
  async dropMissed(id: string, field: string) { await this.redis.command(['HDEL', this.keys(id)[2], field]); }
  async respond(id: string, person: string, json: string) { return (await this.eval(RESPOND, id, person, json)) === 1; }
  async response(id: string, person: string) { return (await this.redis.command(['HGET', this.keys(id)[3], person])) as string | null; }
  async responses(id: string) { return (await this.redis.command(['HVALS', this.keys(id)[3]])) as string[]; }
  async linkSurvey(sid: string, id: string) { await this.redis.command(['SET', `cpd:survey:${sid}`, id, 'EX', TTL]); }
  async surveyFamily(sid: string) { return (await this.redis.command(['GETEX', `cpd:survey:${sid}`, 'EX', TTL])) as string | null; }
  async remove(id: string, sid: string) { await this.redis.command(['DEL', ...this.keys(id), `cpd:survey:${sid}`]); }
}

const shared = globalThis as unknown as { __cpdFamilies?: FamilyStore };
export function families(): FamilyStore {
  const rooms = getStore();
  if (!rooms) throw new Error('setup');
  return (shared.__cpdFamilies ??= rooms instanceof RedisStore ? new RedisFamilies(rooms) : new MemoryFamilies());
}
