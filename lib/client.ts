'use client';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { moodFor, setMusic } from './music';
import { announcing, audioOut, sounding } from './sound';
import type { Action, ActionResult, Lang, View } from './types';
import { speaking } from './voice';

// ---------------------------------------------------------- saved on this phone

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

export interface Seat {
  pid: string;
  token: string;
}
const seatKey = (code: string) => `cpd:seat:${code}`;
export function savedSeat(code: string): Seat | null {
  try {
    const s = JSON.parse(read(seatKey(code)) ?? 'null');
    return s?.pid && s?.token ? s : null;
  } catch {
    return null;
  }
}
export const saveSeat = (code: string, seat: Seat | null) => write(seatKey(code), seat && JSON.stringify(seat));

export function seenQuestions(): string[] {
  try {
    const list = JSON.parse(read('cpd:seen') ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function rememberSeen(ids: string[]) {
  if (!ids.length) return;
  const set = new Set(ids);
  write('cpd:seen', JSON.stringify([...seenQuestions().filter((x) => !set.has(x)), ...ids].slice(-200)));
}

export function savedFamily(): string | null {
  return read('cpd:family');
}
export const saveFamily = (id: string | null) => write('cpd:family', id);
/** A random id so one phone counts once in a survey. */
export function surveyPerson(): string {
  let id = read('cpd:survey');
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');
    write('cpd:survey', id);
  }
  return id;
}

type PrefName = 'lang' | 'muted' | 'name' | 'voice' | 'tvVoice' | 'music' | 'tvMusic';
const prefListeners = new Set<() => void>();
function usePref(name: PrefName): [string | null, (v: string) => void] {
  const value = useSyncExternalStore(
    (l) => {
      prefListeners.add(l);
      return () => prefListeners.delete(l);
    },
    () => read(`cpd:${name}`),
    () => null,
  );
  const set = useCallback(
    (v: string) => {
      write(`cpd:${name}`, v);
      prefListeners.forEach((l) => l());
    },
    [name],
  );
  return [value, set];
}

export function useLang(): [Lang, (l: Lang) => void] {
  const [saved, set] = usePref('lang');
  const guess = typeof navigator !== 'undefined' && /^en/i.test(navigator.language) ? 'en' : 'es';
  const lang: Lang = saved === 'es' || saved === 'en' ? saved : guess;
  useEffect(() => {
    document.documentElement.lang = lang === 'es' ? 'es-MX' : 'en';
  }, [lang]);
  return [lang, set];
}
export function useMuted(): [boolean, (m: boolean) => void] {
  const [v, set] = usePref('muted');
  return [v === '1', useCallback((m: boolean) => set(m ? '1' : '0'), [set])];
}
/** The spoken host starts on for a TV and off on phones, so a full room doesn't talk over itself. */
export function useVoice(tv = false): [boolean, (on: boolean) => void] {
  const [v, set] = usePref(tv ? 'tvVoice' : 'voice');
  return [v === null ? tv : v === '1', useCallback((on: boolean) => set(on ? '1' : '0'), [set])];
}
/** Several phones playing music out of step would be noise, so by default only the TV and the creator's phone do. */
export function useMusicOn(view: View | null, tv = false): [boolean, (on: boolean) => void] {
  const [v, set] = usePref(tv ? 'tvMusic' : 'music');
  const standard = tv || (!!view && view.you === view.creator);
  return [v === null ? standard : v === '1', useCallback((on: boolean) => set(on ? '1' : '0'), [set])];
}
/** How much of the music's volume to keep: little under a voice, more under a game sound. */
const duck = () => (announcing() ? 0.1 : speaking() ? 0.25 : sounding() ? 0.6 : 1);
/** Plays the background music that fits this moment of the game. With a TV on, phones leave it to the TV. */
export function useMusic(view: View | null, tv = false) {
  const [on] = useMusicOn(view, tv);
  const [muted] = useMuted();
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const check = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  const mood = view && on && !muted && !hidden && !view.paused && (tv || !view.tv) ? moodFor(view.phase) : null;
  useEffect(() => setMusic(mood, audioOut, duck), [mood]);
  useEffect(() => () => setMusic(null, audioOut, duck), []);
}
export const useSavedName = () => usePref('name');

export function useMounted() {
  return useSyncExternalStore(() => () => {}, () => true, () => false);
}

// -------------------------------------------------------------------- requests

/** AbortSignal.timeout, for iPhones that don't have it yet (before iOS 16). */
export function after(ms: number): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

export async function post<T>(path: string, body: unknown): Promise<{ status: number; data: T & { error?: string } }> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: after(8000),
  });
  return { status: res.status, data: await res.json() };
}

// ------------------------------------------------------------------- live room

export type RoomStatus = 'loading' | 'live' | 'reconnecting' | 'noSeat' | 'missing' | 'setup';
const SILENCE_MS = 12_000; // the server says something at least every 5 s

/** `seat` is a player's place, or 'tv' for a big screen that only watches. */
export function useRoom(code: string, seat: Seat | 'tv' | null) {
  const [view, setView] = useState<View | null>(null);
  const [status, setStatus] = useState<RoomStatus>('loading');
  const offset = useRef(-Infinity); // server clock minus phone clock
  const frozen = useRef<number | null>(null);
  frozen.current = view?.paused?.at ?? null;

  const accept = useCallback((next: View) => {
    // Network delay only ever makes the server look late, so the largest reading is the best one.
    offset.current = Math.max(offset.current, next.now - Date.now());
    setView((cur) => (cur && cur.you === next.you && cur.v > next.v ? cur : next));
    rememberSeen(next.seen);
  }, []);

  const tv = seat === 'tv';
  const pid = seat === 'tv' ? 'tv' : seat?.pid;
  const token = seat === 'tv' ? 'tv' : seat?.token;

  useEffect(() => {
    if (!pid || !token) return;
    let closed = false;
    let abort: AbortController | null = null;
    let lastHeard = 0;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const headers = { 'x-pid': pid, 'x-token': token };

    const lost = (httpStatus: number): boolean => {
      const s = httpStatus === 401 ? 'noSeat' : httpStatus === 404 ? 'missing' : httpStatus === 503 ? 'setup' : null;
      if (!s) return false;
      closed = true;
      setStatus(s);
      return true;
    };

    const connect = async () => {
      if (closed) return;
      clearTimeout(retry);
      abort?.abort();
      const mine = (abort = new AbortController());
      lastHeard = Date.now();
      let heard = false;
      try {
        const res = await fetch(`/api/rooms/${code}/${tv ? 'tv' : 'stream'}`, { headers, signal: mine.signal, cache: 'no-store' });
        if (!res.ok || !res.body) {
          if (lost(res.status)) return;
          throw new Error(String(res.status));
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        offset.current = -Infinity;
        for (;;) {
          const { done, value } = await reader.read();
          if (done || mine.signal.aborted) break;
          lastHeard = Date.now();
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop()!;
          for (const line of lines) {
            if (!line) continue;
            const msg = JSON.parse(line);
            if (msg.gone) return void lost(401);
            if (!msg.code) continue;
            heard = true;
            failures = 0;
            accept(msg as View);
            setStatus('live');
          }
        }
      } catch {}
      if (closed || abort !== mine) return;
      if (!heard) {
        failures++;
        setStatus((s) => (s === 'loading' ? s : 'reconnecting'));
        // If this network blocks live streams, plain requests still keep the game going.
        try {
          const res = await fetch(`/api/rooms/${code}/${tv ? 'tvstate' : 'state'}`, { headers, cache: 'no-store', signal: after(5000) });
          if (res.ok) {
            accept((await res.json()) as View);
            setStatus('live');
            failures = Math.min(failures, 2);
          } else if (lost(res.status)) return;
        } catch {}
      }
      if (!closed && abort === mine) retry = setTimeout(connect, heard ? 50 : Math.min(3000, 400 * failures));
    };

    const wake = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastHeard > 5500) void connect();
    };
    const watchdog = setInterval(() => {
      if (document.visibilityState !== 'visible' || Date.now() - lastHeard < SILENCE_MS) return;
      setStatus((s) => (s === 'loading' ? s : 'reconnecting'));
      void connect();
    }, 1000);
    const beat = setInterval(() => {
      if (document.visibilityState === 'visible') post(`/api/rooms/${code}/beat`, { pid, token }).catch(() => {});
    }, 8000);
    const bye = () => navigator.sendBeacon?.(`/api/rooms/${code}/bye`, JSON.stringify({ pid, token }));
    const restored = (e: PageTransitionEvent) => e.persisted && connect();

    void connect();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pagehide', bye);
    window.addEventListener('pageshow', restored);
    return () => {
      closed = true;
      abort?.abort();
      clearTimeout(retry);
      clearInterval(watchdog);
      clearInterval(beat);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('pagehide', bye);
      window.removeEventListener('pageshow', restored);
    };
  }, [code, pid, token, tv, accept]);

  const act = useCallback(
    async (action: Action): Promise<ActionResult> => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const { status: code_, data } = await post<ActionResult & { view?: View }>(`/api/rooms/${code}/act`, { pid, token, action });
          if (code_ === 401) setStatus('noSeat');
          if (data.view) accept(data.view);
          if (code_ < 500) return { ok: !!data.ok, error: data.error, duplicate: data.duplicate };
        } catch {}
        // Safe to resend: the server ignores anything that belongs to an earlier turn.
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
      return { ok: false, error: 'network' };
    },
    [code, pid, token, accept],
  );

  const cheer = useCallback((k: number) => void post(`/api/rooms/${code}/cheer`, { pid, token, k }).catch(() => {}), [code, pid, token]);
  const linkFamily = useCallback((family: string | null) => post(`/api/rooms/${code}/family`, { pid, token, family }), [code, pid, token]);
  const serverNow = useCallback(() => frozen.current ?? Date.now() + (Number.isFinite(offset.current) ? offset.current : 0), []);
  return { view, status, act, cheer, linkFamily, serverNow };
}
export type Act = ReturnType<typeof useRoom>['act'];

/** Opens the phone's share sheet, or copies the link. Returns true if it was copied. */
export async function shareLink(text: string, url: string): Promise<boolean> {
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Cien Personas Dijeron', text, url });
      return false;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return false;
  }
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

/** Milliseconds left on the current clock, refreshed several times a second. */
export function useRemaining(deadline: number | null, serverNow: () => number): number | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (deadline === null) return;
    const id = setInterval(() => force((n) => n + 1), 100);
    return () => clearInterval(id);
  }, [deadline]);
  return deadline === null ? null : Math.max(0, deadline - serverNow());
}

/** Seconds until the buzzers unlock, 0 once they are open. Read it in a component that also uses `useRemaining`. */
export const buzzLock = (buzzAt: number | null, serverNow: () => number) =>
  buzzAt === null ? 0 : Math.max(0, Math.ceil((buzzAt - serverNow()) / 1000));

/** Keeps the layout inside the part of the screen the iPhone keyboard leaves visible. */
export function useVisibleHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    let tallest = 0;
    const update = () => {
      const h = vv ? vv.height : window.innerHeight;
      tallest = Math.max(tallest, h);
      root.style.setProperty('--vh', `${Math.round(h)}px`);
      root.style.setProperty('--vtop', `${Math.round(vv?.offsetTop ?? 0)}px`);
      const typing = document.activeElement instanceof HTMLInputElement;
      root.dataset.compact = h < 480 || (typing && h < tallest - 120) ? '1' : '';
    };
    const turned = () => {
      tallest = 0;
      update();
    };
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', turned);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', turned);
    };
  }, []);
}

/** Stops the phone from dimming mid-game where the browser allows it (iOS 16.4+). */
export function useWakeLock() {
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    const get = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<typeof lock> } }).wakeLock?.request('screen') ?? null;
      } catch {}
    };
    void get();
    document.addEventListener('visibilitychange', get);
    document.addEventListener('click', get, { once: true });
    return () => {
      document.removeEventListener('visibilitychange', get);
      void lock?.release().catch(() => {});
    };
  }, []);
}
