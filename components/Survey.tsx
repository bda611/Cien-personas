'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { post, surveyPerson, useLang, useMounted } from '@/lib/client';
import { translator } from '@/lib/i18n';
import type { SurveyPage } from '@/lib/types';
import { LangPicker, Logo, PapelPicado } from './bits';

export function Survey({ sid }: { sid: string }) {
  return useMounted() ? <Form sid={sid} /> : <main className="page" />;
}

function Form({ sid }: { sid: string }) {
  const [lang, setLang] = useLang();
  const t = useMemo(() => translator(lang), [lang]);
  const [page, setPage] = useState<SurveyPage | 'gone' | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [state, setState] = useState<'open' | 'busy' | 'sent'>('open');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/survey/${encodeURIComponent(sid)}?me=${surveyPerson()}`, { cache: 'no-store' });
      setPage(res.ok ? await res.json() : 'gone');
      setAnswers({});
      setState('open');
      scrollTo(0, 0);
    } catch {
      setTimeout(load, 1500);
    }
  }, [sid]);
  useEffect(() => void load(), [load]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Object.values(answers).some((a) => a.trim())) return setError(t('surveyEmpty'));
    setState('busy');
    setError(null);
    try {
      const { data } = await post<object>(`/api/survey/${encodeURIComponent(sid)}`, { me: surveyPerson(), answers });
      if (data.error) throw new Error(data.error);
      setState('sent');
      scrollTo(0, 0);
    } catch (err) {
      setState('open');
      setError(t((err as Error).message === 'full' ? 'errSurveyFull' : 'errGeneric'));
    }
  };

  const top = <><PapelPicado /><Logo small /></>;
  if (!page) return <main className="page">{top}<p className="tagline" role="status">{t('loading')}</p></main>;
  if (page === 'gone') return <main className="page">{top}<div className="card"><h2>{t('familyGone')}</h2><p>{t('familyGoneHelp')}</p></div></main>;
  if (state === 'sent' || !page.questions.length) {
    return (
      <main className="page">
        {top}
        <div className="card" role="status">
          <h2>{t('surveyThanks')}</h2>
          <p>{t(page.questions.length ? 'surveyThanksHelp' : 'surveyDone')}</p>
          {page.questions.length > 0 && <button className="btn primary" onClick={load}>{t('surveyMore')}</button>}
        </div>
      </main>
    );
  }
  return (
    <main className="page">
      {top}
      <h2 className="page-title">{t('surveyTitle', { name: page.name })}</h2>
      <LangPicker lang={lang} setLang={setLang} label={t('language')} />
      <form className="card form" onSubmit={send}>
        <p>{t('surveyIntro')}</p>
        {page.questions.map((q) => (
          <div className="field" key={q.id}>
            <label className="label" htmlFor={q.id}>{q.q[lang]}</label>
            <input id={q.id} className="input" maxLength={40} autoComplete="off" value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
          </div>
        ))}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={state === 'busy'}>{t(state === 'busy' ? 'loading' : 'surveySend')}</button>
      </form>
    </main>
  );
}
