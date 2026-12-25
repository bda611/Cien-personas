'use client';
import { useState } from 'react';
import { useSavedName } from '@/lib/client';
import type { T } from '@/lib/i18n';
import type { Lang, Team } from '@/lib/types';
import { LangPicker } from './bits';

export function JoinForm(props: {
  t: T;
  lang: Lang;
  setLang: (l: Lang) => void;
  teams: { name: string; players: string[] }[];
  submitLabel: string;
  error: string | null;
  noTeams?: boolean;
  onSubmit: (name: string, team: Team) => Promise<void>;
}) {
  const { t, teams } = props;
  const [savedName, saveName] = useSavedName();
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? savedName ?? '';
  const [team, setTeam] = useState<Team>(teams[1].players.length < teams[0].players.length ? 1 : 0);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) return setMissing(true);
    setBusy(true);
    saveName(name.trim());
    await props.onSubmit(name.trim(), team);
    setBusy(false);
  };

  const error = missing ? t('errName') : props.error;
  return (
    <form className="card form" onSubmit={submit}>
      <div className="field">
        <span className="label">{t('language')}</span>
        <LangPicker lang={props.lang} setLang={props.setLang} label={t('language')} />
      </div>
      <div className="field">
        <label className="label" htmlFor="name">{t('yourName')}</label>
        <input
          id="name" className="input" value={name} maxLength={16} placeholder={t('namePlaceholder')}
          autoComplete="given-name" autoCapitalize="words" enterKeyHint="done"
          onChange={(e) => { setTyped(e.target.value); setMissing(false); }}
        />
      </div>
      {!props.noTeams && <fieldset className="field">
        <legend className="label">{t('yourTeam')}</legend>
        <div className="team-pick">
          {teams.map((x, i) => (
            <button key={i} type="button" className={`team-choice t${i}`} aria-pressed={team === i} onClick={() => setTeam(i as Team)}>
              <b>{x.name}</b>
              <small>{x.players.length ? x.players.join(', ') : t('nobodyYet')}</small>
            </button>
          ))}
        </div>
      </fieldset>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary big" disabled={busy}>{busy ? t('loading') : props.submitLabel}</button>
    </form>
  );
}
