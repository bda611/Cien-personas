'use client';
import { useEffect, useRef, useState } from 'react';
import { type Act, useMuted, useRemaining, buzzLock, useVoice } from '@/lib/client';
import { nameOfTeam, teamVars, type T } from '@/lib/i18n';
import { play, sayVamos, setMuted, unlockAudio, vibrate, type Sound } from '@/lib/sound';
import { canSpeak, hush, speak, unlockVoice } from '@/lib/voice';
import type { GameEvent, Lang, RoundView, Team, View } from '@/lib/types';
import { AnswerDock } from './Answer';
import { AppealPanel } from './Appeal';
import { CheerBar, CheerLayer, Confetti, CountUp, Flag, HowTo, LangPicker, MusicButton, TwoTap } from './bits';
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
  const team = e.team === undefined ? {} : teamVars(t, view, e.team);
  const missText = e.why === 'time' ? t('timeUp') : e.why === 'dup' ? t('dup', { text: e.text ?? '' }) : t('saidWrong', { name, text: e.text ?? '' });
  switch (e.t) {
    case 'strike': return { n: e.n, kind: 'strike', title: missText, strikes: e.strikes };
    case 'miss': return { n: e.n, kind: 'strike', title: missText, strikes: 1 };
    case 'correct': return { n: e.n, kind: 'good', title: t('plusPoints', { n: e.points ?? 0 }), detail: t('saidWrong', { name, text: e.text ?? '' }) };
    case 'control': return { n: e.n, kind: 'info', title: t('controlWon', team) };
    case 'choice': return { n: e.n, kind: 'info', title: t(e.choice === 'play' ? 'choseplay' : 'chosepass', team) };
    case 'stolen': return { n: e.n, kind: 'good', title: t('stolenBy', team) };
    case 'defended': return { n: e.n, kind: 'strike', title: e.why === 'time' ? t('timeUp') : t('defended', { text: e.text ?? '' }), strikes: 1 };
    case 'appealYes': return { n: e.n, kind: 'good', title: t('appealYes', { team: sideName(view, t, e.team!), n: e.points ?? 0 }) };
    case 'skip': return { n: e.n, kind: 'info', title: t('skipped', { name }), detail: t('skippedHelp') };
    case 'appealNo': return { n: e.n, kind: 'info', title: t('appealNo', { text: e.text ?? '' }) };
    default: return null;
  }
}

const sideName = (view: View, t: T, team: Team) => (view.settings.mode === 'together' ? t('everyone') : nameOfTeam(t, view, team));

const EVENT_SOUND: Partial<Record<GameEvent['t'], Sound>> = {
  intro: 'whoosh', buzz: 'buzz', correct: 'correct', strike: 'strike', miss: 'strike', defended: 'strike', steal: 'steal',
  stolen: 'roundWin', reveal: 'flip', roundEnd: 'roundWin', win: 'fanfare', fmStart: 'whoosh', jackpot: 'fanfare', fmLost: 'roundWin',
  appeal: 'whoosh', appealYes: 'correct', appealNo: 'fastZero',
};

/** `loud`: this screen makes the shared sounds. With a TV on, phones leave them to the TV. */
export function useHappenings(view: View, t: T, loud = !view.tv): Flash | null {
  const last = useRef<number | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const latest = useRef({ view, t, loud });
  latest.current = { view, t, loud };
  const newest = view.events[view.events.length - 1]?.n ?? 0;

  useEffect(() => {
    const { view: v, t: tr, loud: on } = latest.current;
    const before = last.current;
    last.current = newest;
    if (before === null) return; // just arrived: don't replay the past
    const fresh = v.events.filter((e) => e.n > before);
    fresh.forEach((e, i) => {
      const mine = e.t === 'buzz' && e.pid === v.you; // already heard it on tap
      const sound = e.t === 'fmReveal' ? (e.points ? 'fastReveal' : 'fastZero') : EVENT_SOUND[e.t];
      const wrong = sound === 'strike'; // everyone gets the buzzer, even with a TV on
      if (sound && (on || wrong) && !mine) setTimeout(() => play(sound), i * 380);
      if (e.t === 'strike' || e.t === 'miss') vibrate([180, 60, 180]);
      if (e.t === 'jackpot' || e.t === 'win') vibrate([80, 40, 80, 40, 300]);
    });
    const shown = fresh.map((e) => describe(e, v, tr)).filter((f) => f !== null);
    const pick = shown.filter((f) => f.kind !== 'info').pop() ?? shown[shown.length - 1]; // latest result wins
    if (pick) setFlash(pick);
  }, [newest]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), 1900);
    return () => clearTimeout(id);
  }, [flash]);
  return flash;
}

/** The spoken host: announces rounds, reads each question once, and calls the result. */
/** `on`: read everything. `audible`: this screen makes sound, so it at least shouts "¡Vamos a jugar!" as a game starts in Spanish. */
export function useHost(view: View, t: T, lang: Lang, on: boolean, audible: boolean) {
  const said = useRef('');
  const { phase, round } = view;
  const name = nameOf(view, view.turn);
  let key = '';
  let line = '';
  if (phase === 'intro' && round) {
    key = `intro${round.n}`;
    line = round.sudden ? t('sudden') : `${t('round', { n: round.n })}. ${t(round.mult === 3 ? 'pointsX3' : round.mult === 2 ? 'pointsX2' : 'pointsX1')}.`;
  } else if ((phase === 'buzz' || phase === 'face' || phase === 'play') && round?.question) {
    key = `q${round.n}`;
    line = round.question[lang];
  } else if (phase === 'steal') {
    key = `steal${round?.n}`;
    line = t('stealTurn', { name });
  } else if (phase === 'roundEnd' && round?.award && !round.appeal) {
    key = `end${round.n}`;
    line = view.settings.mode === 'together' ? '' : t(round.award.stolen ? 'stolenBy' : 'roundTo', teamVars(t, view, round.award.team));
  } else if (phase === 'fmPick') {
    key = 'win';
    line = finish(view, t);
  } else if (phase === 'over' && view.fast) {
    key = 'over';
    line = view.fast.jackpot ? `${t('jackpot')} ${view.fast.total}.` : t('almost', { n: view.fast.total });
  }
  const latest = useRef({ line, lang });
  latest.current = { line, lang };
  const id = key;
  const shout = lang === 'es' && id === 'intro1' && !round!.retry;
  useEffect(() => {
    if (!(on || (shout && audible)) || !id || said.current === id) return;
    said.current = id;
    const read = (then: boolean) => on && latest.current.line && speak(latest.current.line, latest.current.lang, { then });
    if (!shout || !audible) return void read(false);
    void sayVamos().then((played) => {
      if (said.current !== id) return; // the game has moved on
      if (!played) speak('¡Vamos a jugar!', 'es', { lively: true });
      read(!played);
    });
  }, [on, id, shout, audible]);
  useEffect(() => () => hush(), []);
  useEffect(() => {
    if (!on) hush();
  }, [on]);
}

export const finish = (view: View, t: T) =>
  view.settings.mode === 'together' ? t('togetherDone', { n: view.scores[0] }) : t('teamWins', teamVars(t, view, view.winner!));

export function FlashOverlay({ flash }: { flash: Flash | null }) {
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

/** `wide`: there is room to name everybody. */
export function Scores({ view, t, wide }: { view: View; t: T; wide?: boolean }) {
  const active = view.turnTeam ?? view.round?.control ?? null;
  if (view.settings.mode === 'together') {
    return (
      <div className="scores one">
        <div className="score t0"><span>{t('points')}</span><b><CountUp to={view.scores[0]} /></b></div>
      </div>
    );
  }
  const names = [nameOfTeam(t, view, 0, wide), nameOfTeam(t, view, 1, wide)];
  return (
    <div className="scores">
      {([0, 1] as Team[]).map((team) => (
        <div key={team} className={`score t${team} ${active === team ? 'active' : ''}`}>
          <span className={names[team].length > 24 || /\S{10}/.test(names[team]) ? 'long' : ''}>{names[team]}</span>
          <b><CountUp to={view.scores[team]} /></b>
        </div>
      ))}
    </div>
  );
}

function PauseButton({ act, t }: { act: Act; t: T }) {
  return (
    <button className="icon pause" aria-label={t('pause')} onClick={() => void act({ type: 'pause' })}>
      <svg viewBox="0 0 24 24"><path d="M8 5.5v13M16 5.5v13" /></svg>
    </button>
  );
}

/** Covers the question, so a pause gives nobody extra time to think. `act` is missing on a TV, which can't resume. */
export function PauseScreen({ view, act, t }: { view: View; act?: Act; t: T }) {
  const [ready, setReady] = useState(false); // someone about to hit the buzzer shouldn't resume by accident
  useEffect(() => {
    const id = setTimeout(() => setReady(true), 700);
    return () => clearTimeout(id);
  }, []);
  return (
    <div className="paused" role="alertdialog" aria-label={t('paused')}>
      <h2 className="huge">{t('paused')}</h2>
      <p className="lead">{t('pausedBy', { name: view.paused!.by })}</p>
      {act && <button className="btn primary big" disabled={!ready} onClick={() => void act({ type: 'resume' })}>{t('resume')}</button>}
      <p className="hint">{t('resumeHelp')}</p>
    </div>
  );
}

export function Banner({ view, t, remaining, locked, act }: { view: View; t: T; remaining: number | null; locked: number; act?: Act }) {
  const { phase, round, turn, you } = view;
  const mine = turn === you;
  const name = nameOf(view, turn);
  const total = view.deadline ? view.deadline - (view.buzzAt ?? view.startedAt) : 1;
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
    if (round?.award && view.settings.mode === 'teams' && (phase === 'reveal' || phase === 'roundEnd')) {
      text = t(round.award.stolen ? 'stolenBy' : 'roundTo', teamVars(t, view, round.award.team));
      tone = `t${round.award.team}`;
    }
  }
  // While the buzzers are locked the button counts down instead, so this clock waits at its full time.
  const seconds = remaining === null ? null : Math.ceil((locked ? total : remaining) / 1000);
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
          {act && <PauseButton act={act} t={t} />}
          <i className="fuse" style={{ transform: `scaleX(${Math.min(1, remaining! / total)})` }} />
        </>
      )}
    </div>
  );
}

export function Board({ round, lang, t, both }: { round: RoundView; lang: Lang; t: T; both: boolean }) {
  const other = lang === 'es' ? 'en' : 'es';
  return (
    <ol className={`board ${both ? 'both' : ''} ${round.board.length > 6 ? 'many' : round.board.length < 5 ? 'few' : ''}`} style={{ '--rows': Math.max(3, Math.ceil(round.board.length / 2)) } as React.CSSProperties}>
      {round.board.map((slot, i) => (
        <li key={i} className={slot ? `tile open ${slot.guessed ? '' : 'missed'}` : 'tile'} aria-label={slot ? undefined : t('hiddenAnswer', { n: i + 1 })}>
          <div className="flip">
            <div className="side back" aria-hidden="true"><span>{i + 1}</span></div>
            <div className="side front">
              {slot && (
                <>
                  <span className="words">
                    <span className={slot[lang].length > 17 ? 'long' : slot[lang].length > 12 ? 'mid' : ''}>{slot[lang]}</span>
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

export function Intro({ view, t, lang }: { view: View; t: T; lang: Lang }) {
  const r = view.round!;
  const mult = r.mult === 3 ? 'pointsX3' : r.mult === 2 ? 'pointsX2' : 'pointsX1';
  return (
    <div className="panel center intro">
      {lang === 'es' && r.n === 1 && !r.retry && <p className="vamos"><span>¡Vamos a jugar!</span></p>}
      <h2 className="huge">{r.sudden ? t('sudden') : t('round', { n: r.n })}</h2>
      <p className="lead">{r.sudden ? t('suddenHelp') : t(mult)}</p>
      {r.reps[0] ? (
        <div className="duel" aria-label={t('faceoff')}>
          <span className="t0">{nameOf(view, r.reps[0])}</span>
          <i>{t('versus')}</i>
          <span className="t1">{nameOf(view, r.reps[1])}</span>
        </div>
      ) : (
        <p className="lead">{t('togetherIntro')}</p>
      )}
      {r.reps.includes(view.you) && <p className="lead">{t('youFace')}</p>}
    </div>
  );
}

/** Wrong guesses so far, so nobody repeats one. Right ones are on the board. */
export function Guesses({ round, lang, t }: { round: RoundView; lang: Lang; t: T }) {
  if (!round.wrong.length) return null;
  return (
    <div className="guesses">
      <b id="guesses">{t('alreadySaid')}</b>
      <ul aria-labelledby="guesses">{round.wrong.map((guess) => <li key={guess.es}>{guess[lang]}</li>)}</ul>
    </div>
  );
}

export function RoundStatus({ round, t }: { round: RoundView; t: T }) {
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
  const [voice, setVoice] = useVoice();
  const between = view.phase === 'roundEnd' || view.phase === 'over';
  useEffect(() => {
    const d = ref.current;
    // Safari before iOS 15.4 has no real dialogs; there the open attribute and our own styles do the job.
    if (d?.showModal) d.showModal();
    else d?.setAttribute('open', '');
    return () => d?.close?.();
  }, []);
  return (
    <dialog ref={ref} className="menu" aria-label={t('menu')} onCancel={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="menu-body">
        <button className="btn" onClick={onClose}>{t('close')}</button>
        <LangPicker lang={lang} setLang={setLang} label={t('language')} />
        <MusicButton view={view} t={t} />
        {canSpeak() && (
          <button className="btn" aria-pressed={voice} onClick={() => { unlockVoice(); setVoice(!voice); }}>{t('voice')}<small>{t(voice ? 'voiceOn' : 'voiceOff')}</small></button>
        )}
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
  const locked = buzzLock(view.buzzAt, serverNow);
  const [voice] = useVoice();
  const flash = useHappenings(view, t);
  useHost(view, t, lang, voice && !muted && !view.tv, !muted);
  const { phase, round, you } = view;

  useEffect(() => setMuted(muted), [muted]);
  const mine = view.turn === you;
  useEffect(() => {
    if (mine && !(phase === 'face' && view.events[view.events.length - 1]?.t === 'buzz')) play('yourTurn'); // whoever just buzzed knows
  }, [mine, view.turnId, phase]);

  const fast = phase.startsWith('fm') || phase === 'over';
  const showBoard = !fast && phase !== 'intro' && round;
  const seated = !round || round.rosters.flat().includes(you);
  const ended = phase === 'reveal' || phase === 'roundEnd';
  const seconds = remaining === null ? 0 : Math.ceil(remaining / 1000);
  const buzzing = phase === 'buzz' && !!round?.reps.includes(you);
  const busy = mine || buzzing;

  return (
    <main className="game" data-phase={phase} data-buzzing={buzzing ? 1 : undefined}>
      <header className="bar">
        <button className="icon" onClick={() => setMenu(true)} aria-label={t('menu')}>
          <svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <span className="where">
          {fast ? t('fastMoney') : round ? (round.sudden ? t('sudden') : `${t('round', { n: round.n })}${round.mult > 1 ? ` ×${round.mult}` : ''}`) : ''}
        </span>
        {phase !== 'over' && <PauseButton act={act} t={t} />}
        <button className="icon" onClick={() => setLang(lang === 'es' ? 'en' : 'es')} aria-label={t('switchLang')}><Flag lang={lang === 'es' ? 'en' : 'es'} /></button>
        <button className="icon" aria-pressed={muted} aria-label={t(muted ? 'soundOff' : 'soundOn')} onClick={() => { unlockAudio(); saveMuted(!muted); }}>
          <svg viewBox="0 0 24 24">
            <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z" fill="currentColor" />
            {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />}
          </svg>
        </button>
      </header>
      {!fast && <Scores view={view} t={t} />}
      <Banner view={view} t={t} remaining={remaining} locked={locked} act={act} />

      <div className="stage">
        {phase === 'intro' && <Intro view={view} t={t} lang={lang} />}
        {showBoard && (
          <>
            {round.question && <h2 className="question">{round.question[lang]}</h2>}
            <Board round={round} lang={lang} t={t} both={ended} />
            {!ended && <Guesses round={round} lang={lang} t={t} />}
            <RoundStatus round={round} t={t} />
          </>
        )}
        {phase === 'fmPick' && <FastPick {...props} />}
        {phase === 'fmReady' && <FastReady {...props} />}
        {phase === 'fmPlay' && <FastPlay {...props} />}
        {(phase === 'fmReveal' || phase === 'fmReview' || phase === 'over') && <FastBoard {...props} />}
      </div>

      {!fast && phase !== 'intro' && (
        <footer className="actions">
          <AnswerDock view={view} act={act} t={t} lang={lang} remaining={remaining} locked={locked} />
          {round?.canSkip && seated && (
            <TwoTap className="skip" label={t('skipBoard')} sure={t('skipSure')} onConfirm={() => void act({ type: 'skip', turnId: view.turnId })} />
          )}
          {phase === 'choose' && mine && (
            <div className="choose">
              <button className="btn primary big" onClick={() => act({ type: 'choose', turnId: view.turnId, choice: 'play' })}>{t('play')}<small>{t('playHint')}</small></button>
              <button className="btn big" onClick={() => act({ type: 'choose', turnId: view.turnId, choice: 'pass' })}>{t('pass')}<small>{t('passHint')}</small></button>
            </div>
          )}
          {phase === 'play' && !mine && <p className="hint">{seated ? t('waitTurn', { name: nameOf(view, view.turn) }) : t('spectating')}</p>}
          {phase === 'roundEnd' && (
            <div className="next">
              <AppealPanel {...props} />
              <span className="hint">{t('nextAuto', { n: seconds })}</span>
              {view.isHost && !round?.appeal && <button className="btn primary big" onClick={() => act({ type: 'next' })}>{t(round?.last ? 'continue' : 'nextRound')}</button>}
            </div>
          )}
        </footer>
      )}
      {!busy && phase !== 'intro' && phase !== 'over' && phase !== 'fmReview' && !round?.appeal && <CheerBar cheer={props.cheer} t={t} />}
      <CheerLayer view={view} />
      {phase === 'roundEnd' && <Confetti key={round?.n} pieces={50} />}
      <FlashOverlay flash={flash} />
      {view.paused && <PauseScreen view={view} act={act} t={t} />}
      {menu && <Menu shared={props} onClose={() => setMenu(false)} />}
    </main>
  );
}
