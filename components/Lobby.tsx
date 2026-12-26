'use client';
import { useEffect, useState } from 'react';
import { savedFamily, shareLink, type Act } from '@/lib/client';
import { teamName, type T } from '@/lib/i18n';
import { SETTING_OPTIONS, type Lang, type Settings, type Team, type View } from '@/lib/types';
import { Choice, HowTo, LangPicker, Logo, MusicButton, PapelPicado, QR, TwoTap } from './bits';

export interface Shared {
  view: View;
  act: Act;
  cheer: (k: number) => void;
  linkFamily: (family: string | null) => Promise<unknown>;
  serverNow: () => number;
  t: T;
  lang: Lang;
  setLang: (l: Lang) => void;
}

export function Invite({ view, t }: { view: View; t: T }) {
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/j/${view.code}`;
  const share = async () => {
    if (!(await shareLink(t('shareText', { code: view.code }), url))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
  const together = view.settings.mode === 'together';
  return (
    <div className={together ? 'rosters one' : 'rosters'}>
      {((together ? [0] : [0, 1]) as Team[]).map((team) => {
        const list = view.players.filter((p) => p.team === team);
        return (
          <section key={team} className={`roster t${team}`}>
            {together ? <h3>{t('everyone')}</h3> : creator && editable ? <NameInput view={view} act={act} t={t} team={team} /> : <h3>{teamName(t, view.teamNames, team, [])}</h3>}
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

function SettingsCard({ view, act, t, linkFamily }: Shared) {
  const s = view.settings;
  const pick = <K extends keyof Settings>(key: K) => (value: Settings[K]) => void act({ type: 'settings', patch: { [key]: value } });
  const row = <K extends keyof Settings>(key: K, label: string, options: Settings[K][] = SETTING_OPTIONS[key]) => (
    <Choice<Settings[K]>
      label={label} value={s[key]} onPick={pick(key)}
      options={options.map((value) => ({ value, label: t(`${key}_${value}` as Parameters<T>[0]) }))}
    />
  );
  const mine = savedFamily();
  const creator = view.you === view.creator;
  return (
    <details className="card settings">
      <summary>
        <b>{t('settings')}</b>
        <small>{[t(`mode_${s.mode}`), t(`length_${s.length}`), t(`topics_${s.topics}`)].join(' · ')}</small>
      </summary>
      {row('mode', t('setMode'))}
      {s.mode === 'together' && <p>{t('togetherHelp')}</p>}
      {row('length', t('setLength'))}
      {row('pace', t('setPace'))}
      {row('topics', t('setTopics'), SETTING_OPTIONS.topics.filter((x) => x !== 'family' || view.family !== null))}
      {creator && view.family !== null && <button className="btn small" onClick={() => linkFamily(null)}>{t('familyUnlink')}</button>}
      {creator && view.family === null && mine && <button className="btn small teal" onClick={() => linkFamily(mine)}>{t('familyLink')}</button>}
    </details>
  );
}

export function Lobby(props: Shared) {
  const { view, act, t, lang, setLang } = props;
  const together = view.settings.mode === 'together';
  const ready = together ? view.players.length > 0 : [0, 1].every((team) => view.players.some((p) => p.team === team));
  const host = view.players.find((p) => p.id === view.creator);
  return (
    <main className="page lobby">
      <PapelPicado />
      <Logo small />
      <Invite view={view} t={t} />
      <Rosters view={view} act={act} t={t} editable />
      {view.isHost && !together && view.players.length > 2 && (
        <button className="btn" onClick={() => act({ type: 'shuffleTeams' })}>{t('shuffleTeams')}</button>
      )}
      {view.family !== null && <p className="card family-note"><b>{t('familyLinked', { name: view.family })}</b> {t('familyLinkedHelp')}</p>}
      {view.isHost && <SettingsCard {...props} />}
      <LangPicker lang={lang} setLang={setLang} label={t('language')} />
      <MusicButton view={view} t={t} />
      <HowTo t={t} />
      <p className="hint">{t('tvAddress', { url: `${location.host}/tv` })}</p>
      <TwoTap label={t('leave')} sure={t('leaveSure')} onConfirm={() => act({ type: 'leave' }).then(() => location.assign('/'))} />
      <div className="dock">
        {view.isHost ? (
          <>
            {!ready && <p>{t(together ? 'needOne' : 'needTeams')}</p>}
            <button className="btn primary big" disabled={!ready} onClick={() => act({ type: 'start' })}>{t('startGame')}</button>
          </>
        ) : (
          <p role="status">{t('waitingStart', { name: host?.name ?? '' })}</p>
        )}
      </div>
    </main>
  );
}
