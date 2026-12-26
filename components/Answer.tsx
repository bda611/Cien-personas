'use client';
import { useEffect, useRef, useState } from 'react';
import type { Act } from '@/lib/client';
import type { T } from '@/lib/i18n';
import { play, unlockAudio, vibrate } from '@/lib/sound';
import type { Lang, View } from '@/lib/types';

/**
 * The answer field. For face-off players it is already on the page (invisibly) while the buzzer shows:
 * iPhones only open the keyboard from inside a tap, so lifting the finger off the buzzer focuses it.
 */
export function AnswerDock({ view, act, t, lang, remaining, locked }: { view: View; act: Act; t: T; lang: Lang; remaining: number | null; locked: number }) {
  const input = useRef<HTMLInputElement>(null);
  // Tied to its turn, so a new turn always starts with an empty field.
  const [draft, setDraft] = useState({ turnId: -1, text: '' });
  const [sent, setSent] = useState<number | null>(null); // turn already answered from this phone
  const [many, setMany] = useState<number | null>(null); // turn in which several answers were typed at once
  const [buzzed, setBuzzed] = useState<number | null>(null);
  const { phase, turnId, you, round } = view;
  const paused = !!view.paused;
  const text = draft.turnId === turnId ? draft.text : '';

  const isRep = !!round?.reps.includes(you);
  const canBuzz = phase === 'buzz' && isRep;
  const myTurn = view.turn === you && ['face', 'play', 'steal'].includes(phase);
  const waiting = sent === turnId;

  useEffect(() => {
    if (paused) input.current?.blur();
    else if (myTurn) input.current?.focus({ preventScroll: true });
    else if (!canBuzz) input.current?.blur();
  }, [turnId, myTurn, canBuzz, paused]);

  const submit = async () => {
    const value = text.trim();
    if (!value || waiting || !myTurn) return;
    setSent(turnId);
    setMany(null);
    const res = await act({ type: 'answer', turnId, text: value });
    if (res.ok) return;
    if (res.error === 'many') {
      setMany(turnId);
      vibrate(80);
      input.current?.focus({ preventScroll: true });
    }
    if (res.error === 'many' || res.error === 'network' || res.error === 'paused') setSent(null);
  };

  // Whatever is typed when the clock runs out still counts.
  const out = remaining === 0;
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    if (out && myTurn) void submitRef.current();
  }, [out, myTurn]);

  const buzz = () => {
    if (locked || buzzed === turnId) return;
    setBuzzed(turnId);
    unlockAudio();
    play('buzz');
    void act({ type: 'buzz', turnId }).then((r) => (r.error === 'network' || r.error === 'early' || r.error === 'paused') && setBuzzed(null));
  };

  const press = (button: HTMLButtonElement) => {
    if (locked) return;
    // Listens on the button itself: the server may answer, and remove the button, before the finger lifts.
    button.addEventListener('touchend', (e) => {
      e.preventDefault(); // no late click that would take the focus away again
      input.current?.blur(); // focusing a field that already has focus doesn't open the keyboard
      input.current?.focus({ preventScroll: true });
    }, { once: true, passive: false });
    buzz();
  };

  if (!canBuzz && !myTurn) return null;
  const rival = view.players.find((p) => p.id === round?.reps.find((id) => id !== you));
  return (
    <div className={canBuzz ? 'answer buzzing' : 'answer'}>
      {canBuzz && (
        <>
          <button
            className="buzzer" data-locked={locked ? 1 : undefined} aria-disabled={!!locked || buzzed === turnId} onPointerDown={(e) => press(e.currentTarget)}
            onClick={() => { if (locked) return; buzz(); input.current?.focus({ preventScroll: true }); }}
          >
            {locked || t('buzz')}
          </button>
          <p className="hint">{locked ? t('readFirst') : t('buzzHint', { name: rival?.name ?? '' })}</p>
        </>
      )}
      {myTurn && many === turnId && <p className="taken" role="alert">{t('oneOnly')}</p>}
      <form className={canBuzz ? 'answer-form parked' : 'answer-form'} aria-hidden={canBuzz} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <input
          ref={input} id="answer" className="input" value={text} maxLength={40} placeholder={t('typeAnswer')} aria-label={t('typeAnswer')}
          autoComplete="off" autoCorrect="on" autoCapitalize="sentences" enterKeyHint="send" lang={lang} tabIndex={canBuzz ? -1 : 0}
          onChange={(e) => setDraft({ turnId, text: e.target.value })}
        />
        <button className="btn primary" disabled={waiting || !text.trim()} tabIndex={canBuzz ? -1 : 0}>{t('send')}</button>
      </form>
    </div>
  );
}
