'use client';
import { useEffect, useState } from 'react';
import type { Act } from '@/lib/client';
import { teamName, type T } from '@/lib/i18n';
import type { Lang, Team, View } from '@/lib/types';
import { HowTo, LangPicker, Logo, PapelPicado, QR, TwoTap } from './bits';
import { unlockAudio } from '@/lib/sound';

export interface Shared {
  view: View;
  act: Act;
  serverNow: () => number;
  t: T;
  lang: Lang;
  setLang: (l: Lang) => void;
}

export function Invite({ view, t }: { view: View; t: T }) {
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/j/${view.code}`;
  const share = async () => {
    const text = t('shareText', { code: view.code });
    try {
      if (navigator.share) return await navigator.share({ title: 'Cien Personas Dijeron', text, url });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };
  return (
    <section className="card invite">
      <div className="invite-main">
        <h2>{t('invite')}</h2>
        <p className="big-code" aria-label={`${t('code')} ${view.code.split('').join(' ')}`}>{view.code}</p>
        <button className="btn teal" onClick={share}>{copied ? t('copied') : t('share')}</button>
      </div>
      <div className="invite-qr">
        <QR text={url} label={t('scan')} />
        <small>{t('scan')}</small>
      </div>
    </section>
  );
}

function NameInput({ view, act, t, team }: { view: View; act: Act; t: T; team: Team }) {
  const saved = view.teamNames[team];
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== saved) void act({ type: 'teamName', team, name: draft.trim() });
  };
  useEffect(() => setDraft(null), [saved]);
  return (
    <input
      className="input team-name" id={`team-${team}`} value={draft ?? saved} maxLength={18} aria-label={t('teamNameLabel', { n: team + 1 })}
      placeholder={t('team', { n: team + 1 })} autoComplete="off" enterKeyHint="done"
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

export function Rosters({ view, act, t, editable }: { view: View; act: Act; t: T; editable: boolean }) {
  const me = view.players.find((p) => p.id === view.you);
  const creator = view.you === view.creator;
  return (
    <div className="rosters">
      {([0, 1] as Team[]).map((team) => {
        const list = view.players.filter((p) => p.team === team);
        return (
          <section key={team} className={`roster t${team}`}>
            {creator && editable ? <NameInput view={view} act={act} t={t} team={team} /> : <h3>{teamName(t, view.teamNames, team)}</h3>}
            <ul>
              {list.map((p) => (
                <li key={p.id} className={p.online ? '' : 'off'}>
                  <span>
                    {p.name}
                    {p.id === view.you && <em> ({t('you')})</em>}
                    {!p.online && <em> ({t('offline')})</em>}
                  </span>
                  {creator && editable && p.id !== view.you && (
                    <button className="x" aria-label={t('remove', { name: p.name })} onClick={() => act({ type: 'remove', pid: p.id })}>×</button>
                  )}
                </li>
              ))}
              {!list.length && <li className="off">{t('nobodyYet')}</li>}
            </ul>
            {editable && me && me.team !== team && (
              <button className="btn small" onClick={() => act({ type: 'setTeam', team })}>{t('switchTeam')}</button>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function Lobby({ view, act, t, lang, setLang }: Shared) {
  const ready = [0, 1].every((team) => view.players.some((p) => p.team === team));
  const host = view.players.find((p) => p.id === view.creator);
  return (
    <main className="page lobby" onClick={unlockAudio}>
      <PapelPicado />
      <Logo small />
      <Invite view={view} t={t} />
      <Rosters view={view} act={act} t={t} editable />
      <LangPicker lang={lang} setLang={setLang} label={t('language')} />
      <HowTo t={t} />
      <TwoTap label={t('leave')} sure={t('leaveSure')} onConfirm={() => act({ type: 'leave' }).then(() => location.assign('/'))} />
      <div className="dock">
        {view.isHost ? (
          <>
            {!ready && <p>{t('needTeams')}</p>}
            <button className="btn primary big" disabled={!ready} onClick={() => act({ type: 'start' })}>{t('startGame')}</button>
          </>
        ) : (
          <p role="status">{t('waitingStart', { name: host?.name ?? '' })}</p>
        )}
      </div>
    </main>
  );
}
