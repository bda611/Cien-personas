'use client';
import { useEffect, useRef, useState } from 'react';
import { useMuted, useRemaining } from '@/lib/client';
import { teamName, type T } from '@/lib/i18n';
import { play, setMuted, unlockAudio, vibrate, type Sound } from '@/lib/sound';
import type { GameEvent, Lang, RoundView, Team, View } from '@/lib/types';
import { AnswerDock } from './Answer';
import { Confetti, CountUp, HowTo, LangPicker, TwoTap } from './bits';
import { FastBoard, FastPick, FastPlay, FastReady } from './Fast';
import { Invite, Rosters, type Shared } from './Lobby';

const nameOf = (view: View, id?: string | null) => view.players.find((p) => p.id === id)?.name ?? '';

// ----------------------------------------------------------- what just happened

interface Flash {
  n: number;
  kind: 'strike' | 'good' | 'info';
  title: string;
  detail?: string;
  strikes?: number;
}

function describe(e: GameEvent, view: View, t: T): Flash | null {
  const name = nameOf(view, e.pid);
  const team = e.team === undefined ? '' : teamName(t, view.teamNames, e.team);
  const missText = e.why === 'time' ? t('timeUp') : e.why === 'dup' ? t('dup', { text: e.text ?? '' }) : t('saidWrong', { name, text: e.text ?? '' });
  switch (e.t) {
    case 'strike': return { n: e.n, kind: 'strike', title: missText, strikes: e.strikes };
    case 'miss': return { n: e.n, kind: 'strike', title: missText, strikes: 1 };
    case 'correct': return { n: e.n, kind: 'good', title: t('plusPoints', { n: e.points ?? 0 }), detail: t('saidWrong', { name, text: e.text ?? '' }) };
    case 'control': return { n: e.n, kind: 'info', title: t('controlWon', { team }) };
    case 'choice': return { n: e.n, kind: 'info', title: t(e.choice === 'play' ? 'choseplay' : 'chosepass', { team }) };
    case 'stolen': return { n: e.n, kind: 'good', title: t('stolenBy', { team }) };
    case 'defended': return { n: e.n, kind: 'strike', title: e.why === 'time' ? t('timeUp') : t('defended', { text: e.text ?? '' }), strikes: 1 };
    default: return null;
  }
}

const EVENT_SOUND: Partial<Record<GameEvent['t'], Sound>> = {
  intro: 'whoosh', buzz: 'buzz', correct: 'correct', strike: 'strike', miss: 'strike', defended: 'strike', steal: 'steal',
  stolen: 'roundWin', reveal: 'flip', roundEnd: 'roundWin', win: 'fanfare', fmStart: 'whoosh', jackpot: 'fanfare', fmLost: 'roundWin',
};

function useHappenings(view: View, t: T): Flash | null {
  const last = useRef<number | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const latest = useRef({ view, t });
  latest.current = { view, t };
  const newest = view.events.at(-1)?.n ?? 0;

  useEffect(() => {
    const { view: v, t: tr } = latest.current;
    const before = last.current;
    last.current = newest;
    if (before === null) return; // just arrived: don't replay the past
    const fresh = v.events.filter((e) => e.n > before);
    fresh.forEach((e, i) => {
      const mine = e.t === 'buzz' && e.pid === v.you; // already heard it on tap
      const sound = e.t === 'fmReveal' ? (e.points ? 'fastReveal' : 'fastZero') : EVENT_SOUND[e.t];
      if (sound && !mine) setTimeout(() => play(sound), i * 380);
      if (e.t === 'strike' || e.t === 'miss') vibrate([180, 60, 180]);
      if (e.t === 'jackpot' || e.t === 'win') vibrate([80, 40, 80, 40, 300]);
    });
    const shown = fresh.map((e) => describe(e, v, tr)).filter((f) => f !== null);
    const pick = shown.filter((f) => f.kind !== 'info').at(-1) ?? shown.at(-1); // latest result wins
    if (pick) setFlash(pick);
  }, [newest]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), 1900);
    return () => clearTimeout(id);
  }, [flash]);
  return flash;
}

function FlashOverlay({ flash }: { flash: Flash | null }) {
  if (!flash) return null;
  return (
    <div key={flash.n} className={`flash ${flash.kind}`} role="status">
      {flash.kind === 'strike' && (
        <div className="xs" aria-hidden="true">
          {Array.from({ length: flash.strikes ?? 1 }, (_, i) => (
            <svg key={i} viewBox="0 0 100 100" style={{ animationDelay: `${i * 90}ms` }}>
              <path d="M16 6 50 38 84 6 95 17 63 50 95 84 84 95 50 63 16 95 5 84 37 50 5 17Z" />
            </svg>
          ))}
        </div>
      )}
      <p><b>{flash.title}</b>{flash.detail && <span>{flash.detail}</span>}</p>
    </div>
  );
}

// ---------------------------------------------------------------------- pieces

function Scores({ view, t }: { view: View; t: T }) {
  const active = view.turnTeam ?? view.round?.control ?? null;
  return (
    <div className="scores">
      {([0, 1] as Team[]).map((team) => (
        <div key={team} className={`score t${team} ${active === team ? 'active' : ''}`}>
          <span>{teamName(t, view.teamNames, team)}</span>
          <b><CountUp to={view.scores[team]} /></b>
        </div>
      ))}
    </div>
  );
}

function Banner({ view, t, remaining }: { view: View; t: T; remaining: number | null }) {
  const { phase, round, turn, you } = view;
  const mine = turn === you;
  const name = nameOf(view, turn);
  const total = view.deadline ? view.deadline - view.startedAt : 1;
  let text = '';
  let tone: string = view.turnTeam === null ? 'neutral' : `t${view.turnTeam}`;
  let timed = true;
  if (phase === 'buzz') {
    const [a, b] = round!.reps.map((id) => nameOf(view, id));
    text = t('buzzWatch', { a, b });
  } else if (phase === 'steal') text = mine ? t('stealYou') : t('stealTurn', { name });
  else if (phase === 'choose') text = mine ? t('chooseYou') : t('chooseOther', { name });
  else if (phase === 'face' || phase === 'play' || phase === 'fmPlay') text = mine ? t('yourTurn') : t('turnOf', { name });
  else {
    timed = false;
    if (round?.award && (phase === 'reveal' || phase === 'roundEnd')) {
      const team = teamName(t, view.teamNames, round.award.team);
      text = t(round.award.stolen ? 'stolenBy' : 'roundTo', { team });
      tone = `t${round.award.team}`;
    }
  }
  const seconds = remaining === null ? null : Math.ceil(remaining / 1000);
  const urgent = timed && seconds !== null && seconds <= 5;
  useEffect(() => {
    if (urgent && mine && seconds) play('tick');
  }, [urgent, mine, seconds]);
  if (!text) return null;
  return (
    <div className={`banner ${tone} ${mine ? 'mine' : ''}`}>
      <p role="status">{text}</p>
      {timed && seconds !== null && (
        <>
          <b className={urgent ? 'clock urgent' : 'clock'} role="timer" aria-label={t('secondsLeft', { n: seconds })}>{seconds}</b>
          <i className="fuse" style={{ transform: `scaleX(${Math.min(1, remaining! / total)})` }} />
        </>
      )}
    </div>
  );
}

function Board({ round, lang, t, both }: { round: RoundView; lang: Lang; t: T; both: boolean }) {
  const other = lang === 'es' ? 'en' : 'es';
  return (
    <ol className={both ? 'board both' : 'board'}>
      {round.board.map((slot, i) => (
        <li key={i} className={slot ? `tile open ${slot.guessed ? '' : 'missed'}` : 'tile'} aria-label={slot ? undefined : t('hiddenAnswer', { n: i + 1 })}>
          <div className="flip">
            <div className="side back" aria-hidden="true"><span>{i + 1}</span></div>
            <div className="side front">
              {slot && (
                <>
                  <span className="words">
                    <span className={slot[lang].length > 17 ? 'long' : ''}>{slot[lang]}</span>
                    {both && slot[other] !== slot[lang] && <small lang={other}>{slot[other]}</small>}
                  </span>
                  <b>{slot.points}</b>
                </>
              )}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Intro({ view, t }: { view: View; t: T }) {
  const r = view.round!;
  const mult = r.mult === 3 ? 'pointsX3' : r.mult === 2 ? 'pointsX2' : 'pointsX1';
  return (
    <div className="panel center intro">
      <h2 className="huge">{r.sudden ? t('sudden') : t('round', { n: r.n })}</h2>
      <p className="lead">{r.sudden ? t('suddenHelp') : t(mult)}</p>
      <div className="duel" aria-label={t('faceoff')}>
        <span className="t0">{nameOf(view, r.reps[0])}</span>
        <i>{t('versus')}</i>
        <span className="t1">{nameOf(view, r.reps[1])}</span>
      </div>
      {r.reps.includes(view.you) && <p className="lead">{t('youFace')}</p>}
    </div>
  );
}

function RoundStatus({ round, t }: { round: RoundView; t: T }) {
  return (
    <div className="status">
      <span className="bank">
        {t('bank')} <b><CountUp to={round.bank} /></b>
        {round.mult > 1 && <em>×{round.mult}</em>}
      </span>
      <span className="strikes" role="img" aria-label={t('strikesLabel', { n: round.strikes })}>
        {[0, 1, 2].map((i) => <i key={i} className={i < round.strikes ? 'on' : ''}>×</i>)}
      </span>
    </div>
  );
}

// ------------------------------------------------------------------------ menu

function Menu({ shared, onClose }: { shared: Shared; onClose: () => void }) {
  const { view, act, t, lang, setLang } = shared;
  const ref = useRef<HTMLDialogElement>(null);
  const between = view.phase === 'roundEnd' || view.phase === 'over';
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="menu" aria-label={t('menu')} onCancel={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="menu-body">
        <button className="btn" onClick={onClose}>{t('close')}</button>
        <LangPicker lang={lang} setLang={setLang} label={t('language')} />
        <Invite view={view} t={t} />
        <Rosters view={view} act={act} t={t} editable={between} />
        <HowTo t={t} />
        {view.isHost && <TwoTap label={t('endGame')} sure={t('endGameSure')} onConfirm={() => { void act({ type: 'toLobby' }); onClose(); }} />}
        {between ? (
          <TwoTap label={t('leave')} sure={t('leaveSure')} onConfirm={() => act({ type: 'leave' }).then(() => location.assign('/'))} />
        ) : (
          <p className="hint">{t('leaveLater')}</p>
        )}
      </div>
    </dialog>
  );
}

// ---------------------------------------------------------------------- screen

export function Game(props: Shared) {
  const { view, act, serverNow, t, lang, setLang } = props;
  const [menu, setMenu] = useState(false);
  const [muted, saveMuted] = useMuted();
  const remaining = useRemaining(view.deadline, serverNow);
  const flash = useHappenings(view, t);
  const { phase, round, you } = view;

  useEffect(() => setMuted(muted), [muted]);
  useEffect(() => {
    const on = () => unlockAudio();
    window.addEventListener('click', on);
    return () => window.removeEventListener('click', on);
  }, []);
  const mine = view.turn === you;
  useEffect(() => {
    if (mine && phase !== 'face') play('yourTurn');
  }, [mine, view.turnId, phase]);

  const fast = phase.startsWith('fm') || phase === 'over';
  const showBoard = !fast && phase !== 'intro' && round;
  const seated = !round || round.rosters.flat().includes(you);
  const ended = phase === 'reveal' || phase === 'roundEnd';
  const seconds = remaining === null ? 0 : Math.ceil(remaining / 1000);

  return (
    <main className="game" data-phase={phase}>
      <header className="bar">
        <button className="icon" onClick={() => setMenu(true)} aria-label={t('menu')}>
          <svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <span className="where">
          {fast ? t('fastMoney') : round ? (round.sudden ? t('sudden') : `${t('round', { n: round.n })}${round.mult > 1 ? ` ×${round.mult}` : ''}`) : ''}
        </span>
        <button className="icon text" onClick={() => setLang(lang === 'es' ? 'en' : 'es')} aria-label={t('switchLang')}>{lang === 'es' ? 'EN' : 'ES'}</button>
        <button className="icon" aria-pressed={muted} aria-label={t(muted ? 'soundOff' : 'soundOn')} onClick={() => { unlockAudio(); saveMuted(!muted); }}>
          <svg viewBox="0 0 24 24">
            <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z" fill="currentColor" />
            {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />}
          </svg>
        </button>
      </header>
      {!fast && <Scores view={view} t={t} />}
      <Banner view={view} t={t} remaining={remaining} />

      <div className="stage">
        {phase === 'intro' && <Intro view={view} t={t} />}
        {showBoard && (
          <>
            {round.question && <h2 className="question">{round.question[lang]}</h2>}
            <Board round={round} lang={lang} t={t} both={ended} />
            <RoundStatus round={round} t={t} />
          </>
        )}
        {phase === 'fmPick' && <FastPick {...props} />}
        {phase === 'fmReady' && <FastReady {...props} />}
        {phase === 'fmPlay' && <FastPlay {...props} />}
        {(phase === 'fmReveal' || phase === 'over') && <FastBoard {...props} />}
      </div>

      {!fast && phase !== 'intro' && (
        <footer className="actions">
          <AnswerDock view={view} act={act} t={t} lang={lang} remaining={remaining} />
          {phase === 'choose' && mine && (
            <div className="choose">
              <button className="btn primary big" onClick={() => act({ type: 'choose', turnId: view.turnId, choice: 'play' })}>{t('play')}<small>{t('playHint')}</small></button>
              <button className="btn big" onClick={() => act({ type: 'choose', turnId: view.turnId, choice: 'pass' })}>{t('pass')}<small>{t('passHint')}</small></button>
            </div>
          )}
          {phase === 'play' && !mine && <p className="hint">{seated ? t('waitTurn', { name: nameOf(view, view.turn) }) : t('spectating')}</p>}
          {phase === 'roundEnd' && (
            <div className="next">
              <span className="hint">{t('nextAuto', { n: seconds })}</span>
              {view.isHost && <button className="btn primary big" onClick={() => act({ type: 'next' })}>{t(round && round.n < 4 && Math.max(...view.scores) < 300 ? 'nextRound' : 'continue')}</button>}
            </div>
          )}
        </footer>
      )}
      {phase === 'roundEnd' && <Confetti key={round?.n} pieces={50} />}
      <FlashOverlay flash={flash} />
      {menu && <Menu shared={props} onClose={() => setMenu(false)} />}
    </main>
  );
}
