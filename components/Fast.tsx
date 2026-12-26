'use client';
import { useEffect, useRef, useState } from 'react';
import { useRemaining } from '@/lib/client';
import { teamVars } from '@/lib/i18n';
import { AppealPanel } from './Appeal';
import { finish } from './Game';
import { play, unlockAudio } from '@/lib/sound';
import type { FastCell } from '@/lib/types';
import { Confetti, CountUp, TwoTap } from './bits';
import type { Shared } from './Lobby';

const nameOf = (view: Shared['view'], id: string | undefined | null) => view.players.find((p) => p.id === id)?.name ?? '';

export function FastPick({ view, act, t }: Shared) {
  const f = view.fast!;
  const me = view.players.find((p) => p.id === view.you);
  const isIn = f.volunteers.includes(view.you);
  const full = f.volunteers.length >= 2;
  return (
    <div className="panel center">
      <Confetti pieces={90} />
      <h2 className="huge">{finish(view, t)}</h2>
      <p className="lead"><b>{t('fastMoney')}.</b> {t(view.settings.mode === 'together' ? 'fmPickTogether' : 'fmPickHelp')}</p>
      <div className="spots">
        {[0, 1].map((i) => (
          <div key={i} className={f.volunteers[i] ? `spot t${view.winner}` : 'spot open'}>
            <small>{t('playerN', { n: i + 1 })}</small>
            <b>{f.volunteers[i] ? nameOf(view, f.volunteers[i]) : t('openSpot')}</b>
          </div>
        ))}
      </div>
      {me?.team === view.winner && (
        <button className={isIn ? 'btn' : 'btn teal big'} disabled={!isIn && full} onClick={() => act({ type: 'volunteer', on: !isIn })}>
          {isIn ? t('unvolunteer') : full ? t('volunteersFull') : t('volunteer')}
        </button>
      )}
      {view.isHost && (
        <>
          <button className="btn primary big" onClick={() => act({ type: 'fmConfirm' })}>{t('confirmPlayers')}</button>
          {!full && <small>{t('confirmHint')}</small>}
        </>
      )}
    </div>
  );
}

export function FastReady({ view, act, t }: Shared) {
  const f = view.fast!;
  const mine = view.turn === view.you;
  const focusTrap = useRef<HTMLInputElement>(null);
  return (
    <div className="panel center">
      <h2 className="huge">{t('fastMoney')}</h2>
      {mine ? (
        <>
          <p className="lead">{t('fmReadyYou', { n: f.seconds })}</p>
          {f.turn === 1 && <p>{t('fmReadySecond')}</p>}
          <button
            className="btn primary big"
            onClick={() => {
              unlockAudio();
              focusTrap.current?.focus({ preventScroll: true }); // opens the iPhone keyboard within the tap
              void act({ type: 'fmGo' });
            }}
          >
            {t('imReady')}
          </button>
          <input ref={focusTrap} className="parked" tabIndex={-1} aria-hidden="true" />
        </>
      ) : (
        <>
          <p className="lead">{t('fmReadyOther', { name: nameOf(view, view.turn) })}</p>
          {f.turn === 0 && f.players[1] === view.you && <p>{t('fmNoPeek', { name: nameOf(view, view.you) })}</p>}
        </>
      )}
    </div>
  );
}

export function FastPlay(props: Shared) {
  const { view, t, lang } = props;
  const f = view.fast!;
  if (view.turn === view.you && f.questions && f.mine) return <FastInput key={view.turnId} {...props} />;
  return (
    <div className="panel center">
      <h2 className="huge">{t('fastMoney')}</h2>
      <p className="lead">{t('fmAnswering', { name: nameOf(view, view.turn) })}</p>
      <div className="pips" role="img" aria-label={t('answeredN', { n: f.answered })}>
        {[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < f.answered ? 'on' : ''} />)}
      </div>
      {f.questions ? (
        <ol className="fast-questions">{f.questions.map((q) => <li key={q.es}>{q[lang]}</li>)}</ol>
      ) : (
        <p>{f.players[1] === view.you ? t('fmNoPeek', { name: nameOf(view, view.you) }) : t('fmSecret')}</p>
      )}
    </div>
  );
}

/** Moves to the next question instantly; answers travel in the background so no second is wasted. */
function FastInput({ view, act, serverNow, t, lang }: Shared) {
  const f = view.fast!;
  const [queue, setQueue] = useState(() => [0, 1, 2, 3, 4].filter((i) => !f.mine![i]));
  const [text, setText] = useState('');
  const [taken, setTaken] = useState<number | null>(null);
  const [many, setMany] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const current = queue[0];
  const paused = !!view.paused;
  useEffect(() => (paused ? input.current?.blur() : input.current?.focus({ preventScroll: true })), [current, paused]);

  const send = async () => {
    const value = text.trim();
    if (!value || current === undefined) return;
    const index = current;
    setText('');
    setTaken(null);
    setMany(null);
    setQueue((q) => q.filter((i) => i !== index));
    const res = await act({ type: 'fmAnswer', turnId: view.turnId, index, text: value });
    if (res.error === 'many') setMany(index);
    if (res.duplicate || res.error === 'many' || res.error === 'network' || res.error === 'paused') {
      if (res.duplicate) {
        setTaken(index);
        play('strike');
      }
      setText(res.error === 'paused' || res.error === 'many' ? value : '');
      setQueue((q) => [index, ...q.filter((i) => i !== index)]);
    }
  };

  const out = useRemaining(view.deadline, serverNow) === 0;
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (out) void sendRef.current();
  }, [out]);

  return (
    <div className="panel fast-input">
      <div className="pips" role="img" aria-label={t('answeredN', { n: 5 - queue.length })}>
        {[0, 1, 2, 3, 4].map((i) => <i key={i} className={i === current ? 'now' : queue.includes(i) ? '' : 'on'} />)}
      </div>
      {current === undefined ? (
        <p className="lead" role="status">{t('allSent')}</p>
      ) : (
        <>
          <h2 className="question">{f.questions![current][lang]}</h2>
          {taken === current && <p className="taken" role="alert">{t('tryAgain')}</p>}
          {many === current && <p className="taken" role="alert">{t('oneOnly')}</p>}
        </>
      )}
      <form className="answer-form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input
          ref={input} id="fast-answer" className="input" value={text} maxLength={40} placeholder={t('typeAnswer')} aria-label={t('typeAnswer')}
          autoComplete="off" enterKeyHint="next" lang={lang} onChange={(e) => setText(e.target.value)}
        />
        <button className="btn primary" disabled={!text.trim()}>{t('send')}</button>
        {/* keep the keyboard open when tapping Skip */}
        <button type="button" className="btn" disabled={queue.length < 2} onPointerDown={(e) => e.preventDefault()}
          onClick={() => { setText(''); setTaken(null); setQueue(([a, ...rest]) => [...rest, a]); input.current?.focus({ preventScroll: true }); }}>
          {t('skip')}
        </button>
      </form>
    </div>
  );
}

function Cell({ cell, lang, t }: { cell: FastCell | null; lang: 'es' | 'en'; t: Shared['t'] }) {
  if (!cell) return <span className="cell empty" />;
  return (
    <span className="cell">
      <span className="said">{cell.match ? cell.match[lang] : cell.text || t('noAnswer')}</span>
      <b className={cell.points ? '' : 'zero'}>{cell.points}</b>
    </span>
  );
}

export function FastBoard({ watching, ...props }: Shared & { watching?: boolean }) {
  const { view, act, t, lang } = props;
  const f = view.fast!;
  const left = Math.ceil((useRemaining(view.deadline, props.serverNow) ?? 0) / 1000);
  const over = view.phase === 'over';
  const together = view.settings.mode === 'together';
  const team = together ? { team: t('everyone') } : teamVars(t, view, view.winner!);
  const total = <p className="fast-total">{t('total')} <b><CountUp to={f.total} /></b> <small>{t('ofTarget')}</small></p>;
  return (
    <div className="panel fast-board">
      {over && f.jackpot && <Confetti pieces={220} />}
      {over ? (
        <div className={f.jackpot ? 'verdict win' : 'verdict'} role="status">
          <h2 className="huge">{f.jackpot ? t('jackpot') : t('almost', { n: f.total })}</h2>
          <p>{f.jackpot ? t('jackpotSub', { ...team, n: f.total }) : together ? t('almostTogether') : t('almostSub', team)}</p>
        </div>
      ) : (
        <h2 className="huge">{t('fastMoney')}</h2>
      )}
      {watching && total /* a TV may cut off its bottom edge, so up here it is always visible */}
      <div className="fast-head"><span>{nameOf(view, f.players[0])}</span><span>{nameOf(view, f.players[1])}</span></div>
      <ol className="fast-rows">
        {f.questions?.map((q, i) => (
          <li key={i}>
            <p>{q[lang]}</p>
            <div className="cells">
              <Cell cell={f.cells[0][i]} lang={lang} t={t} />
              <Cell cell={f.cells[1][i]} lang={lang} t={t} />
            </div>
            {f.top && <small>{t('topAnswer')}: {f.top[i].es} / {f.top[i].en} ({f.top[i].points})</small>}
          </li>
        ))}
      </ol>
      {!watching && total}
      {f.review && !watching && (
        <div className="fast-review">
          <AppealPanel {...props} />
          <span className="hint">{t('nextAuto', { n: left })}</span>
          {view.isHost && !f.review.appeal && <button className="btn primary" onClick={() => act({ type: 'next' })}>{t('continue')}</button>}
        </div>
      )}
      {f.review?.appeal && watching && <AppealPanel {...props} />}
      {over && !watching && (
        <div className="over-actions">
          {view.isHost ? (
            <>
              <button className="btn primary big" onClick={() => act({ type: 'rematch' })}>{t('rematch')}</button>
              <button className="btn" onClick={() => act({ type: 'toLobby' })}>{t('changeTeams')}</button>
            </>
          ) : (
            <p>{t('waitHost', { name: nameOf(view, view.creator) })}</p>
          )}
          <TwoTap label={t('leave')} sure={t('leaveSure')} onConfirm={() => act({ type: 'leave' }).then(() => location.assign('/'))} />
        </div>
      )}
    </div>
  );
}
