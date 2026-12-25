'use client';
import { useState } from 'react';
import type { Shared } from './Lobby';

/** "That should count": after a round, a team points at the answer it meant and the others vote. */
export function AppealPanel({ view, act, t, lang }: Shared) {
  const [step, setStep] = useState<'closed' | 'pick' | number>('closed');
  const r = view.round!;
  const me = view.players.find((p) => p.id === view.you);
  const together = view.settings.mode === 'together';

  if (r.appeal) {
    const { i, slot, yes, no } = r.appeal;
    const rej = r.rejects[i];
    const canVote = me && (together ? me.id !== rej.pid : me.team !== rej.team) && !yes.includes(me.id) && !no.includes(me.id);
    return (
      <section className="appeal" aria-live="polite">
        <p><b>{t('appealAsk', { text: rej.text, answer: r.board[slot]?.[lang] ?? '' })}</b></p>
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

  const mine = r.rejects.map((x, i) => ({ ...x, i })).filter((x) => me && x.team === me.team && !x.done);
  const slots = r.board.flatMap((s, slot) => (s && !r.paid.includes(slot) && !(s.guessed && r.award?.team === me!.team) ? [{ ...s, slot }] : []));
  if (!mine.length || !slots.length) return null;
  if (step === 'closed' || (typeof step === 'number' && !mine.some((x) => x.i === step))) {
    return <button className="btn small" onClick={() => setStep(mine.length === 1 ? mine[0].i : 'pick')}>{t('appealOpen')}</button>;
  }
  return (
    <section className="appeal">
      <p><b>{step === 'pick' ? t('appealPick') : t('appealSlot', { text: mine.find((x) => x.i === step)!.text })}</b></p>
      <div className="chips">
        {step === 'pick'
          ? mine.map((x) => <button key={x.i} className="btn small" onClick={() => setStep(x.i)}>{x.text}</button>)
          : slots.map((s) => (
              <button key={s.slot} className="btn small" onClick={() => { void act({ type: 'appeal', i: step, slot: s.slot }); setStep('closed'); }}>{s[lang]}</button>
            ))}
        <button className="btn small ghost" onClick={() => setStep('closed')}>{t('cancel')}</button>
      </div>
    </section>
  );
}
