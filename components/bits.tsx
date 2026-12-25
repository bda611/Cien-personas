'use client';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMusicOn, useMuted } from '@/lib/client';
import type { T } from '@/lib/i18n';
import { unlockAudio } from '@/lib/sound';
import { CHEERS, type Lang, type View } from '@/lib/types';

/** Papel picado banner across the top of the stage. */
export function PapelPicado() {
  const colors = ['#ffc21a', '#e5127d', '#fff6e3', '#ff7a1a', '#12a5a0'];
  return (
    <svg className="picado" viewBox="0 0 390 58" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <mask id="cut">
          <path d="M0 0H76V40Q69.7 52 63.3 40Q57 52 50.7 40Q44.3 52 38 40Q31.7 52 25.3 40Q19 52 12.7 40Q6.3 52 0 40Z" fill="#fff" />
          <g fill="#000">
            <circle cx="38" cy="20" r="5" />
            {[0, 60, 120, 180, 240, 300].map((a) => (
              <ellipse key={a} cx="38" cy="9.5" rx="3" ry="4.6" transform={`rotate(${a} 38 20)`} />
            ))}
            <path d="M10 10l6 6-6 6-6-6zM66 10l6 6-6 6-6-6zM10 26l4 4-4 4-4-4zM66 26l4 4-4 4-4-4z" />
            <circle cx="24" cy="36" r="2.4" /><circle cx="52" cy="36" r="2.4" />
          </g>
        </mask>
      </defs>
      {[-2, -1, 0, 1, 2, 3, 4, 5, 6].map((i) => (
        <g key={i} transform={`translate(${i * 78 + 1} 3)`}>
          <rect width="76" height="54" fill={colors[(i + 10) % 5]} mask="url(#cut)" />
        </g>
      ))}
      <path d="M-200 3H700" stroke="#0b1238" strokeWidth="2" />
    </svg>
  );
}

export function Logo({ small }: { small?: boolean }) {
  return (
    <h1 className={small ? 'logo small' : 'logo'} aria-label="Cien Personas Dijeron">
      <span className="logo-100" aria-hidden="true">100</span>
      <span className="logo-words" aria-hidden="true">Personas<br />Dijeron</span>
    </h1>
  );
}

/** Mexico for Spanish, the United States for English. Drawn, because Windows shows flag emoji as letters. */
export function Flag({ lang }: { lang: Lang }) {
  return (
    <svg className="flag" viewBox="0 0 30 20" aria-hidden="true">
      {lang === 'es' ? (
        <>
          <path d="M0 0h30v20H0z" fill="#fff" />
          <path d="M0 0h10v20H0z" fill="#006847" />
          <path d="M20 0h10v20H20z" fill="#ce1126" />
          <path d="M12.2 9.6a2.9 2.9 0 0 0 5.6 0" fill="none" stroke="#3f7d3a" strokeWidth="1" />
          <path d="M13 9.4c.2-1.9 1.3-2.9 2.6-2.7l1-.5.2 1c.7 1 .5 2.5-.4 3.3l-1.2.6-1.3-.5Z" fill="#8a5a2b" />
        </>
      ) : (
        <>
          <path d="M0 0h30v20H0z" fill="#fff" />
          <path d="M0 .77h30M0 3.85h30M0 6.92h30M0 10h30M0 13.08h30M0 16.15h30M0 19.23h30" stroke="#b22234" strokeWidth="1.54" />
          <path d="M0 0h13v10.77H0z" fill="#3c3b6e" />
          <g fill="#fff">
            {[2, 5.4, 8.8].flatMap((y) => [2, 5, 8, 11].map((x) => <circle key={`${x} ${y}`} cx={x} cy={y} r=".7" />))}
            {[3.7, 7.1].flatMap((y) => [3.5, 6.5, 9.5].map((x) => <circle key={`${x} ${y}`} cx={x} cy={y} r=".7" />))}
          </g>
        </>
      )}
    </svg>
  );
}

/** Music on or off, for this phone only. */
export function MusicButton({ view, t }: { view: View; t: T }) {
  const [on, setOn] = useMusicOn(view);
  const [muted, saveMuted] = useMuted();
  if (view.tv) return <p className="hint">{t('music')}: {t('musicTv')}</p>;
  const playing = on && !muted;
  return (
    <button className="btn music" aria-pressed={playing} onClick={() => { unlockAudio(); setOn(!playing); if (!playing) saveMuted(false); }}>
      {t('music')}<small>{t(playing ? 'musicOn' : 'musicOff')}</small>
    </button>
  );
}

export function LangPicker({ lang, setLang, label }: { lang: Lang; setLang: (l: Lang) => void; label: string }) {
  return (
    <div className="segmented langs" role="group" aria-label={label}>
      <button type="button" aria-pressed={lang === 'es'} onClick={() => setLang('es')}><Flag lang="es" />Español</button>
      <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}><Flag lang="en" />English</button>
    </div>
  );
}

export function QR({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 2} ${y + 2}h1v1h-1z`;
    return { path: d, size: n + 4 };
  }, [text]);
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#0b1238" />
    </svg>
  );
}

export function Confetti({ pieces = 130 }: { pieces?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const scale = Math.min(2, devicePixelRatio);
    const w = (canvas.width = innerWidth * scale);
    const h = (canvas.height = innerHeight * scale);
    const colors = ['#ffc21a', '#12a5a0', '#fff6e3', '#ff7a1a', '#5aa0ff', '#ff4f9a'];
    const bits = Array.from({ length: pieces }, (_, i) => ({
      x: Math.random() * w, y: -Math.random() * h * 0.9, s: (5 + Math.random() * 7) * scale,
      vy: (2.2 + Math.random() * 3) * scale, sway: Math.random() * 6, spin: 0.05 + Math.random() * 0.15, c: colors[i % 6],
    }));
    const began = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const age = now - began;
      g.clearRect(0, 0, w, h);
      let alive = false;
      for (const b of bits) {
        b.y += b.vy;
        b.x += Math.sin(age / 400 + b.sway) * 1.2 * scale;
        if (b.y > h && age < 5000) b.y = -20;
        if (b.y > h) continue;
        alive = true;
        g.save();
        g.translate(b.x, b.y);
        g.rotate(age * b.spin * 0.05 + b.sway);
        g.scale(1, Math.cos(age * b.spin * 0.04 + b.sway));
        g.fillStyle = b.c;
        g.fillRect(-b.s / 2, -b.s / 3, b.s, b.s * 0.66);
        g.restore();
      }
      if (alive) frame = requestAnimationFrame(draw);
      else g.clearRect(0, 0, w, h);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [pieces]);
  return <canvas ref={ref} className="confetti" aria-hidden="true" />;
}

/** Counts up to a number with a little suspense. */
export function CountUp({ to }: { to: number }) {
  const [shown, setShown] = useState(to);
  const from = useRef(to);
  useEffect(() => {
    const start = from.current;
    from.current = to;
    if (start === to) return;
    const t0 = performance.now();
    let frame = requestAnimationFrame(function run(now) {
      const p = Math.min(1, (now - t0) / 700);
      setShown(Math.round(start + (to - start) * p));
      if (p < 1) frame = requestAnimationFrame(run);
    });
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <>{shown}</>;
}

export function TwoTap({ label, sure, onConfirm, className }: { label: string; sure: string; onConfirm: () => void; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 3500);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <button type="button" className={`btn ghost ${armed ? 'armed' : ''} ${className ?? ''}`} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {armed ? sure : label}
    </button>
  );
}

export function HowTo({ t }: { t: T }) {
  return (
    <details className="howto">
      <summary>{t('howTo')}</summary>
      <ol>
        {(['how1', 'how2', 'how3', 'how4', 'how5'] as const).map((k) => <li key={k}>{t(k)}</li>)}
      </ol>
    </details>
  );
}

export function CheerBar({ cheer, t }: { cheer: (k: number) => void; t: T }) {
  const last = useRef(0);
  const send = (k: number) => {
    if (Date.now() - last.current < 750) return;
    last.current = Date.now();
    cheer(k);
  };
  return (
    <div className="cheers">
      {CHEERS.map((e, k) => <button key={e} aria-label={t('cheer', { e })} onClick={() => send(k)}>{e}</button>)}
    </div>
  );
}

/** Reactions float up the side of the screen with the sender's name. */
export function CheerLayer({ view }: { view: View }) {
  const seen = useRef(new Set<string>());
  const [shown, setShown] = useState<{ id: string; e: string; name: string; x: number }[]>([]);
  const key = view.cheers.map((c) => c.pid + c.at).join();
  const latest = useRef(view);
  latest.current = view;
  useEffect(() => {
    const v = latest.current;
    const fresh = v.cheers
      .map((c) => ({ id: `${c.pid}${c.at}`, e: CHEERS[c.k], name: v.players.find((p) => p.id === c.pid)?.name ?? '', x: c.at % 60 }))
      .filter((c) => !seen.current.has(c.id));
    if (!fresh.length) return;
    fresh.forEach((c) => seen.current.add(c.id));
    setShown((s) => [...s, ...fresh].slice(-12));
  }, [key]);
  return (
    <div className="cheer-layer" aria-hidden="true">
      {shown.map((c) => (
        <span key={c.id} style={{ right: `${4 + c.x / 2}%` }} onAnimationEnd={() => setShown((s) => s.filter((x) => x.id !== c.id))}>
          {c.e}<small>{c.name}</small>
        </span>
      ))}
    </div>
  );
}

export function Choice<V extends string>({ value, options, label, onPick, disabled }: {
  value: V; options: { value: V; label: string }[]; label: string; onPick: (v: V) => void; disabled?: boolean;
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      <span className="label">{label}</span>
      <div className="segmented" style={{ gridTemplateColumns: `repeat(${options.length > 3 ? 2 : options.length}, 1fr)` }}>
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={o.value === value} disabled={disabled} onClick={() => onPick(o.value)}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}
