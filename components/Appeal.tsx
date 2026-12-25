'use client';
import { useState } from 'react';
import type { Appeal, Slot } from '@/lib/types';
import type { Shared } from './Lobby';

interface Case {
  appeal: Appeal | null;
  rejects: { i: number; pid: string; team: number; text: string; done: boolean }[];
  board: (i: number) => Slot[]; // the answers that rejected answer could have meant
  open: (i: number, slot: number) => boolean; // whether that tile can still be claimed
}

/** The same vote serves the end of a round and the end of Fast Money. */
function caseOf(view: Shared['view'], team: number | undefined): Case | null {
  const r = view.round;
  const review = view.fast?.review;
  if (review) {
    const board = (i: number) => review.boards[i % 5] ?? [];
    return { appeal: review.appeal, rejects: review.rejects.map((x) => ({ ...x, i: x.cell, team: view.winner! })), board, open: (i, slot) => !board(i)[slot]?.guessed };
  }
  if (!r || view.phase !== 'roundEnd') return null;
  return {
    appeal: r.appeal,
    rejects: r.rejects.map((x, i) => ({ ...x, i })),
    board: () => r.board,
    open: (_, slot) => !!r.board[slot] && !r.paid.includes(slot) && !(r.board[slot].guessed && r.award?.team === team),
  };
}

/** "That should count": a team points at the answer it meant and the others vote. */
export function AppealPanel({ view, act, t, lang }: Shared) {
  const [step, setStep] = useState<'closed' | 'pick' | number>('closed');
  const me = view.players.find((p) => p.id === view.you);
  const together = view.settings.mode === 'together';
  const c = caseOf(view, me?.team);
  if (!c) return null;

  if (c.appeal) {
    const { i, slot, yes, no } = c.appeal;
    const rej = c.rejects.find((x) => x.i === i)!;
    const canVote = me && (together ? me.id !== rej.pid : me.team !== rej.team) && !yes.includes(me.id) && !no.includes(me.id);
    return (
      <section className="appeal" aria-live="polite">
        <p><b>{t('appealAsk', { text: rej.text, answer: c.board(i)[slot]?.[lang] ?? '' })}</b></p>
        {canVote ? (
          <div className="choose">
            <button className="btn primary" onClick={() => act({ type: 'vote', yes: true })}>{t('yes')}</button>
            <button className="btn" onClick={() => act({ type: 'vote', yes: false })}>{t('no')}</button>
          </div>
        ) : (
          <p className="hint">{t('appealWait')}</p>
        )}
      </section>
    );
  }

  const slotsOf = (i: number) => c.board(i).flatMap((s, slot) => (s && c.open(i, slot) ? [{ ...s, slot }] : []));
  const mine = c.rejects.filter((x) => me && x.team === me.team && !x.done && slotsOf(x.i).length);
  if (!mine.length) return null;
  if (step === 'closed' || (typeof step === 'number' && !mine.some((x) => x.i === step))) {
    return <button className="btn small" onClick={() => setStep(mine.length === 1 ? mine[0].i : 'pick')}>{t('appealOpen')}</button>;
  }
  return (
    <section className="appeal">
      <p><b>{step === 'pick' ? t('appealPick') : t('appealSlot', { text: mine.find((x) => x.i === step)!.text })}</b></p>
      <div className="chips">
        {step === 'pick'
          ? mine.map((x) => <button key={x.i} className="btn small" onClick={() => setStep(x.i)}>{x.text}</button>)
          : slotsOf(step).map((s) => (
              <button key={s.slot} className="btn small" onClick={() => { void act({ type: 'appeal', i: step, slot: s.slot }); setStep('closed'); }}>{s[lang]}</button>
            ))}
        <button className="btn small ghost" onClick={() => setStep('closed')}>{t('cancel')}</button>
      </div>
    </section>
  );
}
