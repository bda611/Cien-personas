'use client';
import { useEffect, useMemo, useState } from 'react';
import { post, savedSeat, saveSeat, useLang, useMounted, useMusic, useRoom, useVisibleHeight, useWakeLock, type Seat } from '@/lib/client';
import { teamName, translator } from '@/lib/i18n';
import { preloadVamos, unlockAudio } from '@/lib/sound';
import { unlockVoice } from '@/lib/voice';
import type { Phase, Team } from '@/lib/types';
import { Logo, PapelPicado } from './bits';
import { Game } from './Game';
import { JoinForm } from './JoinForm';
import { Lobby } from './Lobby';

interface Info {
  phase: Phase;
  teamNames: [string, string];
  teams: [string[], string[]];
  together: boolean;
}

export function Room({ code }: { code: string }) {
  const mounted = useMounted();
  return mounted ? <Seated code={code} /> : <main className="page" />;
}

function Seated({ code }: { code: string }) {
  const [lang, setLang] = useLang();
  const t = useMemo(() => translator(lang), [lang]);
  const [seat, setSeat] = useState<Seat | null>(() => savedSeat(code));
  const room = useRoom(code, seat);
  useMusic(room.view);
  useVisibleHeight();
  // iPhones allow sound and speech only once a tap has started them; the lobby's taps count for the whole game.
  useEffect(() => {
    void preloadVamos();
    let first = true;
    const on = () => {
      unlockAudio();
      if (first) unlockVoice();
      first = false;
    };
    window.addEventListener('click', on);
    return () => window.removeEventListener('click', on);
  }, []);
  useWakeLock();

  const lostSeat = room.status === 'noSeat';
  useEffect(() => {
    if (lostSeat) saveSeat(code, null);
  }, [lostSeat, code]);

  if (room.status === 'missing' || room.status === 'setup') return <Notice t={t} setup={room.status === 'setup'} />;
  if (!seat || lostSeat) {
    return <Join code={code} t={t} lang={lang} setLang={setLang} onSeat={(s) => { saveSeat(code, s); setSeat(s); }} />;
  }
  if (!room.view) {
    return <main className="page"><PapelPicado /><Logo /><p className="tagline" role="status">{t('loading')}</p></main>;
  }
  const shared = { view: room.view, act: room.act, cheer: room.cheer, linkFamily: room.linkFamily, serverNow: room.serverNow, t, lang, setLang };
  return (
    <>
      {room.status === 'reconnecting' && <div className="reconnecting" role="status">{t('reconnecting')}</div>}
      {room.view.phase === 'lobby' ? <Lobby {...shared} /> : <Game {...shared} />}
    </>
  );
}

function Notice({ t, setup }: { t: ReturnType<typeof translator>; setup: boolean }) {
  return (
    <main className="page">
      <PapelPicado />
      <Logo small />
      <div className="card">
        <h2>{t(setup ? 'setupTitle' : 'roomMissing')}</h2>
        <p>{t(setup ? 'setupHelp' : 'roomMissingHelp')}</p>
        <a className="btn primary" href="/">{t('goHome')}</a>
      </div>
    </main>
  );
}

function Join({ code, t, lang, setLang, onSeat }: {
  code: string; t: ReturnType<typeof translator>; lang: 'es' | 'en'; setLang: (l: 'es' | 'en') => void; onSeat: (s: Seat) => void;
}) {
  const [info, setInfo] = useState<Info | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let live = true;
    fetch(`/api/rooms/${code}`, { cache: 'no-store' })
      .then(async (r) => live && setInfo(r.ok ? await r.json() : r.status))
      .catch(() => live && setTimeout(() => setTries((n) => n + 1), 1500));
    return () => { live = false; };
  }, [code, tries]);

  if (typeof info === 'number' && info !== 500) return <Notice t={t} setup={info === 503} />;
  if (!info || typeof info === 'number') {
    return <main className="page"><PapelPicado /><Logo /><p className="tagline" role="status">{t('loading')}</p></main>;
  }

  const join = async (name: string, team: Team) => {
    setError(null);
    try {
      const { data } = await post<{ pid?: string; token?: string }>(`/api/rooms/${code}/join`, { name, team });
      if (data.pid && data.token) onSeat({ pid: data.pid, token: data.token });
      else setError(data.error === 'full' ? t('errFull') : t('errGeneric'));
    } catch {
      setError(t('errGeneric'));
    }
  };
  return (
    <main className="page">
      <PapelPicado />
      <Logo small />
      <h2 className="page-title">{t('joinTitle')} <span className="code-chip">{code}</span></h2>
      {info.phase !== 'lobby' && <p className="tagline">{t('gameInProgress')}</p>}
      <JoinForm
        t={t} lang={lang} setLang={setLang} error={error} onSubmit={join} submitLabel={t('joinGame')} noTeams={info.together}
        teams={info.teams.map((players, i) => ({ name: teamName(t, info.teamNames, i as Team, []), players }))}
      />
    </main>
  );
}
