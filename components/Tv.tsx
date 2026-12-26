'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useLang, useMounted, useMusic, useMusicOn, useMuted, useRemaining, buzzLock, useRoom, useVoice, useWakeLock } from '@/lib/client';
import { translator, type T } from '@/lib/i18n';
import { preloadVamos, setMuted, unlockAudio } from '@/lib/sound';
import { canSpeak, unlockVoice } from '@/lib/voice';
import type { Lang, View } from '@/lib/types';
import { CheerLayer, Confetti, Flag, LangPicker, Logo, PapelPicado, QR } from './bits';
import { FastBoard, FastPick, FastPlay, FastReady } from './Fast';
import { Banner, Board, FlashOverlay, Guesses, Intro, PauseScreen, RoundStatus, Scores, useHappenings, useHost } from './Game';
import { Rosters, type Shared } from './Lobby';
import { AppealPanel } from './Appeal';

export function TvEntry() {
  const mounted = useMounted();
  const router = useRouter();
  const [lang, setLang] = useLang();
  const t = useMemo(() => translator(lang), [lang]);
  const [code, setCode] = useState('');
  const [error, setError] = useState(false);
  if (!mounted) return <main className="page" />;
  const open = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = code.length === 4 ? await fetch(`/api/rooms/${code}`, { cache: 'no-store' }).catch(() => null) : null;
    if (res?.ok) router.push(`/tv/${code}`);
    else setError(true);
  };
  return (
    <main className="page">
      <PapelPicado />
      <Logo small />
      <h2 className="page-title">{t('tvTitle')}</h2>
      <form className="card" onSubmit={open}>
        <p>{t('tvHelp')}</p>
        <label className="label" htmlFor="code">{t('code')}</label>
        <input
          id="code" className="input code-input" value={code} maxLength={4} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
          onChange={(e) => { setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setError(false); }}
        />
        {error && <p className="error" role="alert">{t('errCode')}</p>}
        <button className="btn primary big">{t('tvOpen')}</button>
      </form>
      <LangPicker lang={lang} setLang={setLang} label={t('language')} />
      <a className="btn link" href="/">{t('back')}</a>
    </main>
  );
}

export function Tv({ code }: { code: string }) {
  return useMounted() ? <Screen code={code} /> : <main className="tv" />;
}

function Screen({ code }: { code: string }) {
  const [lang, setLang] = useLang();
  const t = useMemo(() => translator(lang), [lang]);
  const room = useRoom(code, 'tv');
  useMusic(room.view, true);
  const [loud, setLoud] = useState(false);
  useWakeLock();
  useEffect(() => void preloadVamos(), []);
  if (room.status === 'missing' || room.status === 'setup') {
    return (
      <main className="page">
        <PapelPicado /><Logo small />
        <div className="card">
          <h2>{t('roomMissing')}</h2>
          <p>{t('roomMissingHelp')}</p>
          <a className="btn primary" href="/tv">{t('tvTitle')}</a>
        </div>
      </main>
    );
  }
  if (!room.view) return <main className="tv"><p className="tagline" role="status">{t('loading')}</p></main>;
  const { view } = room;
  const shared: Shared = {
    view, act: room.act, cheer: () => {}, linkFamily: room.linkFamily, serverNow: room.serverNow, t, lang, setLang,
  };
  return (
    <main className="tv" data-phase={view.phase}>
      {room.status === 'reconnecting' && <div className="reconnecting" role="status">{t('reconnecting')}</div>}
      <TvBar view={view} t={t} lang={lang} setLang={setLang} />
      {!loud && (
        <button className="tv-sound" onClick={() => { unlockAudio(); unlockVoice(); setLoud(true); }}>{t('tvStart')}</button>
      )}
      {view.phase === 'lobby' ? <TvLobby shared={shared} /> : <TvGame shared={shared} />}
      {view.paused && <PauseScreen view={view} t={t} />}
      <CheerLayer view={view} />
    </main>
  );
}

function TvBar({ view, t, lang, setLang }: { view: View; t: T; lang: Lang; setLang: (l: Lang) => void }) {
  const [muted, saveMuted] = useMuted();
  const [voice, setVoice] = useVoice(true);
  const [music, setMusicOn] = useMusicOn(view, true);
  useEffect(() => setMuted(muted), [muted]);
  return (
    <header className="tv-bar">
      <Logo small />
      <span className="code-chip" aria-label={t('code')}>{view.code}</span>
      <a className="btn small tv-change" href="/tv">{t('tvChange')}</a>
      <span className="tv-tools">
        <button className="btn small" onClick={() => setLang(lang === 'es' ? 'en' : 'es')} aria-label={t('switchLang')}><Flag lang={lang === 'es' ? 'en' : 'es'} /></button>
        {canSpeak() && <button className="btn small" aria-pressed={voice} onClick={() => { unlockVoice(); setVoice(!voice); }}>{t(voice ? 'voiceOn' : 'voiceOff')}</button>}
        <button className="btn small" aria-pressed={music} onClick={() => { unlockAudio(); setMusicOn(!music); }}>{t(music ? 'musicOn' : 'musicOff')}</button>
        <button className="btn small" aria-pressed={!muted} onClick={() => { unlockAudio(); saveMuted(!muted); }}>{t(muted ? 'soundOff' : 'soundOn')}</button>
      </span>
    </header>
  );
}

function TvLobby({ shared }: { shared: Shared }) {
  const { view, t, act } = shared;
  return (
    <div className="tv-lobby">
      <section className="card tv-invite">
        <h2>{t('tvJoin')}</h2>
        <QR text={`${location.origin}/j/${view.code}`} label={t('scan')} />
        <p className="big-code">{view.code}</p>
        <p>{location.host}</p>
      </section>
      <section className="tv-side">
        <h2 className="huge">{t('tvLobby')}</h2>
        <Rosters view={view} act={act} t={t} editable={false} />
      </section>
    </div>
  );
}

function TvGame({ shared }: { shared: Shared }) {
  const { view, t, lang, serverNow } = shared;
  const { phase, round } = view;
  const [voice] = useVoice(true);
  const [muted] = useMuted();
  const remaining = useRemaining(view.deadline, serverNow);
  const locked = buzzLock(view.buzzAt, serverNow);
  const flash = useHappenings(view, t, true);
  useHost(view, t, lang, voice, !muted);
  const fast = phase.startsWith('fm') || phase === 'over';
  const ended = phase === 'reveal' || phase === 'roundEnd';
  return (
    <div className="tv-game">
      {!fast && <Scores view={view} t={t} wide />}
      <Banner view={view} t={t} remaining={remaining} locked={locked} />
      <div className="tv-stage">
        {phase === 'intro' && <Intro view={view} t={t} lang={lang} />}
        {!fast && phase !== 'intro' && round && (
          <>
            {round.question && <h2 className="question">{round.question[lang]}</h2>}
            <Board round={round} lang={lang} t={t} both={ended} />
            {!ended && <Guesses round={round} lang={lang} t={t} />}
            <RoundStatus round={round} t={t} />
            {round.appeal && <AppealPanel {...shared} />}
          </>
        )}
        {phase === 'fmPick' && <FastPick {...shared} />}
        {phase === 'fmReady' && <FastReady {...shared} />}
        {phase === 'fmPlay' && <FastPlay {...shared} />}
        {(phase === 'fmReveal' || phase === 'fmReview' || phase === 'over') && <FastBoard {...shared} watching />}
      </div>
      {phase === 'roundEnd' && <Confetti key={round?.n} pieces={80} />}
      <FlashOverlay flash={flash} />
    </div>
  );
}

