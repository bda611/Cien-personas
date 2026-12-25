'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { post, savedFamily, saveFamily, shareLink, useLang, useMounted } from '@/lib/client';
import { teamName, translator, type Key, type T } from '@/lib/i18n';
import type { FamilyAction, FamilyPage, FamilyQuestion, GameRecord, Lang, Text } from '@/lib/types';
import { Choice, LangPicker, Logo, PapelPicado, TwoTap } from './bits';

const Top = () => <><PapelPicado /><Logo small /></>;

export function FamilyStart() {
  const mounted = useMounted();
  const router = useRouter();
  const [lang, setLang] = useLang();
  const t = useMemo(() => translator(lang), [lang]);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!mounted) return <main className="page" />;
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const { data } = await post<{ id?: string }>('/api/families', { name });
      if (!data.id) throw new Error(data.error);
      saveFamily(data.id);
      router.push(`/familia/${data.id}`);
    } catch (err) {
      setError((err as Error).message === 'setup' ? `${t('setupTitle')}. ${t('setupHelp')}` : t('errGeneric'));
      setBusy(false);
    }
  };
  return (
    <main className="page">
      <Top />
      <h2 className="page-title">{t('family')}</h2>
      <form className="card form" onSubmit={create}>
        <p>{t('familyIntro')}</p>
        <div className="field">
          <label className="label" htmlFor="family-name">{t('familyNameLabel')}</label>
          <input id="family-name" className="input" maxLength={24} placeholder={t('familyNameExample')} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </div>
        <p>{t('familyKeeps')}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={!name.trim() || busy}>{t('familyCreate')}</button>
      </form>
      <LangPicker lang={lang} setLang={setLang} label={t('language')} />
      <a className="btn link" href="/">{t('back')}</a>
    </main>
  );
}

export function Family({ id }: { id: string }) {
  return useMounted() ? <Page id={id} /> : <main className="page" />;
}

type Send = (a: FamilyAction) => Promise<string | null>;
const ERRORS: Record<string, Key> = { question: 'errQuestion', few: 'errFew', overlap: 'errOverlap', full: 'errTooMany' };

function Page({ id }: { id: string }) {
  const [lang, setLang] = useLang();
  const t = useMemo(() => translator(lang), [lang]);
  const [page, setPage] = useState<FamilyPage | 'gone' | null>(null);
  const [copied, setCopied] = useState('');
  const api = `/api/families/${encodeURIComponent(id)}`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(api, { cache: 'no-store' });
      if (res.ok) {
        saveFamily(id); // opening the link is how a second organizer joins
        setPage(await res.json());
      } else if (res.status === 404) {
        if (savedFamily() === id) saveFamily(null);
        setPage('gone');
      } else throw new Error();
    } catch {
      setTimeout(load, 2000);
    }
  }, [api, id]);
  useEffect(() => void load(), [load]);

  const send: Send = async (action) => {
    try {
      const { data } = await post<{ page?: FamilyPage }>(api, { action });
      if (data.page) setPage(data.page);
      return data.error ? t(ERRORS[data.error] ?? 'errGeneric') : null;
    } catch {
      return t('errGeneric');
    }
  };
  const share = async (what: string, text: string, url: string) => {
    if (!(await shareLink(text, url))) return;
    setCopied(what);
    setTimeout(() => setCopied(''), 2000);
  };

  if (!page) return <main className="page"><Top /><p className="tagline" role="status">{t('loading')}</p></main>;
  if (page === 'gone') {
    return (
      <main className="page">
        <Top />
        <div className="card"><h2>{t('familyGone')}</h2><p>{t('familyGoneHelp')}</p><a className="btn primary" href="/familia">{t('familyCreate')}</a></div>
      </main>
    );
  }
  return (
    <main className="page">
      <Top />
      <h2 className="page-title">{page.name}</h2>
      <a className="btn primary big" href="/">{t('playNow')}</a>
      <LangPicker lang={lang} setLang={setLang} label={t('language')} />

      <section className="card">
        <h2>{t('survey')}</h2>
        <p>{t('surveyHelp')}</p>
        <p><b>{t('surveyPeople', { n: page.people })}</b></p>
        <button className="btn teal" onClick={() => share('survey', t('surveyText', { name: page.name }), `${location.origin}/encuesta/${page.survey}`)}>
          {copied === 'survey' ? t('copied') : t('surveyShare')}
        </button>
      </section>

      <Questions page={page} send={send} t={t} lang={lang} />
      <Missed page={page} send={send} t={t} lang={lang} api={api} />
      <History games={page.games} t={t} lang={lang} />

      <section className="card">
        <p>{t('familyPrivate')}</p>
        <button className="btn" onClick={() => share('page', page.name, location.href)}>{copied === 'page' ? t('copied') : t('familyShare')}</button>
        <TwoTap label={t('familyForget')} sure={t('leaveSure')} onConfirm={() => { saveFamily(null); location.assign('/'); }} />
        <TwoTap label={t('familyDelete')} sure={t('familyDeleteSure')} onConfirm={async () => {
          if (await send({ type: 'delete' })) return;
          saveFamily(null);
          location.assign('/');
        }} />
      </section>
    </main>
  );
}

// ------------------------------------------------------------------- questions

function Questions({ page, send, t, lang }: { page: FamilyPage; send: Send; t: T; lang: Lang }) {
  const [editing, setEditing] = useState<string | null>(null);
  const close = () => setEditing(null);
  return (
    <section className="card">
      <h2>{t('ownQuestions')}</h2>
      <p>{t('ownHelp')}</p>
      <ul className="rows">
        {page.questions.map((q) => (
          <li key={q.id}>
            {editing === q.id ? (
              <Editor q={q} send={send} t={t} onClose={close} />
            ) : (
              <>
                <p><b>{q.q[lang]}</b></p>
                <small>{t(`kind_${q.kind}`)}. {q.ready ? t('statusReady', { n: q.answers.length }) : t('statusWaiting', { n: q.replies })}</small>
                <div className="row">
                  <button className="btn small" onClick={() => setEditing(q.id)}>{t(!q.ready && q.groups.length ? 'useReplies' : 'edit')}</button>
                  <TwoTap className="small" label={t('remove2')} sure={t('leaveSure')} onConfirm={() => send({ type: 'removeQuestion', id: q.id })} />
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {editing === 'new' ? <Editor send={send} t={t} onClose={close} /> : <button className="btn primary" onClick={() => setEditing('new')}>{t('addQuestion')}</button>}
    </section>
  );
}

interface Row { es: string; en: string; points: string; syn: string }
const blank = (): Row => ({ es: '', en: '', points: '', syn: '' });

function Editor({ q, send, t, onClose }: { q?: FamilyPage['questions'][number]; send: Send; t: T; onClose: () => void }) {
  const [text, setText] = useState<Text>(q?.q ?? { es: '', en: '' });
  const [kind, setKind] = useState<FamilyQuestion['kind']>(q?.kind ?? 'main');
  const [rows, setRows] = useState<Row[]>(() => {
    if (q?.answers.length) return q.answers.map((a) => ({ es: a.es, en: a.en, points: String(a.points), syn: a.syn.join(', ') }));
    // Relatives answered in whichever language they liked, so each group starts out the same in both.
    return (q?.groups ?? []).map((g) => ({ es: g.label, en: g.label, points: String(g.n), syn: g.also.join(', ') }));
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const words = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const merge = (from: number, into: number) => {
    const a = rows[from];
    const syn = [...new Set([...words(rows[into].syn), a.es, a.en, ...words(a.syn)])].filter(Boolean).join(', ');
    const points = String((Number(rows[into].points) || 0) + (Number(a.points) || 0));
    setRows(rows.map((r, j) => (j === into ? { ...r, syn, points } : r)).filter((_, j) => j !== from));
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const answers = rows.map((r) => ({ es: r.es, en: r.en, points: Number(r.points) || 1, syn: words(r.syn) }));
    const problem = await send({ type: 'question', question: { id: q?.id, kind, q: text, answers } });
    setBusy(false);
    setError(problem);
    if (!problem) onClose();
  };
  return (
    <form className="editor" onSubmit={save}>
      <div className="field">
        <label className="label" htmlFor="q-es">{t('questionEs')}</label>
        <input id="q-es" className="input" lang="es" maxLength={140} placeholder={t('questionExEs')} value={text.es} onChange={(e) => setText({ ...text, es: e.target.value })} />
      </div>
      <div className="field">
        <label className="label" htmlFor="q-en">{t('questionEn')}</label>
        <input id="q-en" className="input" lang="en" maxLength={140} placeholder={t('questionExEn')} value={text.en} onChange={(e) => setText({ ...text, en: e.target.value })} />
      </div>
      <p>{t('oneLangOk')}</p>
      <Choice label={t('kind')} value={kind} onPick={setKind} options={(['main', 'fast'] as const).map((value) => ({ value, label: t(`kind_${value}`) }))} />
      <span className="label">{t('answers')}</span>
      <p>{t('answersHelp')}</p>
      {rows.map((r, i) => (
        <fieldset className="answer-row" key={i}>
          <input className="input" lang="es" maxLength={28} placeholder={t('answerEs')} aria-label={`${t('answerEs')} ${i + 1}`} value={r.es} onChange={(e) => set(i, { es: e.target.value })} />
          <input className="input" lang="en" maxLength={28} placeholder={t('answerEn')} aria-label={`${t('answerEn')} ${i + 1}`} value={r.en} onChange={(e) => set(i, { en: e.target.value })} />
          <input className="input votes" inputMode="numeric" maxLength={3} placeholder={t('votes')} aria-label={`${t('votes')} ${i + 1}`} value={r.points} onChange={(e) => set(i, { points: e.target.value.replace(/\D/g, '') })} />
          <button type="button" className="x" aria-label={t('removeAnswer', { n: i + 1 })} onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>
          <input className="input syn" placeholder={t('alsoAccept')} aria-label={`${t('alsoAccept')} ${i + 1}`} value={r.syn} onChange={(e) => set(i, { syn: e.target.value })} />
          {rows.length > 1 && (
            <select className="input wide" value="" aria-label={t('joinWith')} onChange={(e) => merge(i, Number(e.target.value))}>
              <option value="" disabled>{t('joinWith')}</option>
              {rows.map((x, j) => j !== i && <option key={j} value={j}>{x.es || x.en || j + 1}</option>)}
            </select>
          )}
        </fieldset>
      ))}
      {rows.length < 8 && <button type="button" className="btn small" onClick={() => setRows([...rows, blank()])}>{t('addAnswer')}</button>}
      {rows.length > 8 && <p>{t('answersHelp')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{t('save')}</button>
      <button type="button" className="btn" onClick={onClose}>{t('cancel')}</button>
    </form>
  );
}

// ---------------------------------------------------------------- missed words

function Missed({ page, send, t, lang, api }: { page: FamilyPage; send: Send; t: T; lang: Lang; api: string }) {
  const [open, setOpen] = useState<{ key: string; board: Text[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const show = async (key: string, qid: string) => {
    const res = await fetch(`${api}/board?q=${encodeURIComponent(qid)}`, { cache: 'no-store' }).catch(() => null);
    if (res?.ok) setOpen({ key, board: await res.json() });
    else setError(t('errGeneric'));
  };
  return (
    <section className="card">
      <h2>{t('missed')}</h2>
      <p>{page.missed.length ? t('missedHelp') : t('missedNone')}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="rows">
        {page.missed.map((m) => {
          const key = `${m.qid}|${m.text}`;
          return (
            <li key={key}>
              <p><b>“{m.text}”</b>{m.n > 1 && ` (${t('missedTimes', { n: m.n })})`}</p>
              <small>{m.q[lang]}</small>
              {open?.key === key ? (
                <>
                  <p>{t('missedSpoiler')}</p>
                  <div className="chips">
                    {open.board.map((a) => (
                      <button key={a.en} className="btn small" onClick={async () => { setError(await send({ type: 'accept', qid: m.qid, text: m.text, answer: a.en })); setOpen(null); }}>{a[lang]}</button>
                    ))}
                    <button className="btn small ghost" onClick={() => setOpen(null)}>{t('cancel')}</button>
                  </div>
                </>
              ) : (
                <div className="row">
                  <button className="btn small" onClick={() => show(key, m.qid)}>{t('missedAccept')}</button>
                  <button className="btn small ghost" onClick={() => send({ type: 'dismiss', qid: m.qid, text: m.text })}>{t('dismiss')}</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// --------------------------------------------------------------------- history

function History({ games, t, lang }: { games: GameRecord[]; t: T; lang: Lang }) {
  const { wins, fast } = useMemo(() => {
    const table = new Map<string, { name: string; w: number; g: number }>();
    const best = new Map<string, { name: string; n: number }>();
    for (const game of games) {
      if (!game.together) {
        game.players.forEach((side, team) => side.forEach((name) => {
          const row = table.get(name.toLowerCase()) ?? { name, w: 0, g: 0 };
          table.set(name.toLowerCase(), { name: row.name, w: row.w + Number(team === game.winner), g: row.g + 1 });
        }));
      }
      const pair = [...game.fastPlayers].sort().join(' + ');
      if (pair && game.fast > (best.get(pair)?.n ?? 0)) best.set(pair, { name: pair, n: game.fast });
    }
    return {
      wins: [...table.values()].sort((a, b) => b.w - a.w || a.g - b.g).slice(0, 10),
      fast: [...best.values()].sort((a, b) => b.n - a.n).slice(0, 5),
    };
  }, [games]);
  if (!games.length) return <section className="card"><h2>{t('history')}</h2><p>{t('historyNone')}</p></section>;
  const day = new Intl.DateTimeFormat(lang === 'es' ? 'es-MX' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <section className="card">
      <h2>{t('history')}</h2>
      {wins.length > 0 && (
        <>
          <h3>{t('wins')}</h3>
          <ol className="table">{wins.map((w) => <li key={w.name}><span>{w.name}</span><b>{t('winsOf', w)}</b></li>)}</ol>
        </>
      )}
      {fast.length > 0 && (
        <>
          <h3>{t('bestFast')}</h3>
          <ol className="table">{fast.map((f) => <li key={f.name}><span>{f.name}</span><b>{f.n}</b></li>)}</ol>
        </>
      )}
      <h3>{t('recent')}</h3>
      <ul className="table">
        {games.slice(0, 10).map((g) => (
          <li key={g.at}>
            <span>
              {g.together ? `${t('everyone')} ${g.scores[0]}` : [0, 1].map((i) => `${teamName(t, g.teamNames, i as 0 | 1, g.players[i])} ${g.scores[i]}`).join(', ')}
              <small>{day.format(g.at)}. {t('fastShort', { n: g.fast })}{g.jackpot && `. ${t('jackpot')}`}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
