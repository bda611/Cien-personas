'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { post, savedFamily, saveSeat, seenQuestions, useLang, useMounted } from '@/lib/client';
import { translator } from '@/lib/i18n';
import type { Team } from '@/lib/types';
import { HowTo, LangPicker, Logo, PapelPicado } from './bits';
import { JoinForm } from './JoinForm';

export function Home() {
  const mounted = useMounted();
  const router = useRouter();
  const [lang, setLang] = useLang();
  const t = useMemo(() => translator(lang), [lang]);
  const [mode, setMode] = useState<'start' | 'create'>('start');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!mounted) return <main className="page" />;

  const create = async (name: string, team: Team) => {
    setError(null);
    try {
      const { data } = await post<{ code: string; pid: string; token: string }>('/api/rooms', { name, team, avoid: seenQuestions(), family: savedFamily() });
      if (data.code) {
        saveSeat(data.code, { pid: data.pid, token: data.token });
        router.push(`/j/${data.code}`);
      } else setError(data.error === 'setup' ? `${t('setupTitle')}. ${t('setupHelp')}` : t('errGeneric'));
    } catch {
      setError(t('errGeneric'));
    }
  };

  const enter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== 4) return setError(t('errCode'));
    try {
      const res = await fetch(`/api/rooms/${code}`, { cache: 'no-store' });
      if (res.ok) router.push(`/j/${code}`);
      else setError(res.status === 404 ? t('errCode') : res.status === 503 ? `${t('setupTitle')}. ${t('setupHelp')}` : t('errGeneric'));
    } catch {
      setError(t('errGeneric'));
    }
  };

  return (
    <main className="page">
      <PapelPicado />
      <Logo small={mode === 'create'} />
      {mode === 'start' ? (
        <>
          <p className="tagline">{t('tagline')}</p>
          <div className="stack">
            <button className="btn primary big" onClick={() => { setError(null); setMode('create'); }}>{t('create')}</button>
            <form className="card code-form" onSubmit={enter}>
              <label className="label" htmlFor="code">{t('joinWithCode')}</label>
              <div className="row">
                <input
                  id="code" className="input code-input" value={code} maxLength={4} placeholder="••••" autoComplete="off"
                  autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="go"
                  onChange={(e) => { setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setError(null); }}
                />
                <button className="btn teal">{t('enter')}</button>
              </div>
              {error && <p className="error" role="alert">{error}</p>}
            </form>
            <div className="links">
              <a className="btn" href={savedFamily() ? `/familia/${savedFamily()}` : '/familia'}>{t('family')}</a>
              <a className="btn" href="/tv">{t('tvTitle')}</a>
            </div>
            <LangPicker lang={lang} setLang={setLang} label={t('language')} />
            <HowTo t={t} />
          </div>
        </>
      ) : (
        <>
          <JoinForm
            t={t} lang={lang} setLang={setLang} error={error} onSubmit={create} submitLabel={t('create')}
            teams={[0, 1].map((i) => ({ name: t('team', { n: i + 1 }), players: [] }))}
          />
          <button className="btn link" onClick={() => setMode('start')}>{t('back')}</button>
        </>
      )}
    </main>
  );
}
