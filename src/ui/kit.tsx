import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// ---------------------------------------------------------------------------
// Modal / hoja inferior (en móvil sube desde abajo)
// ---------------------------------------------------------------------------
export function Modal({ title, onClose, children, footer, wide }: {
  title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => { window.removeEventListener('keydown', onKey); document.body.classList.remove('modal-open'); };
  }, [onClose]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true">
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar"><Icon name="x" /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Confirmación (await confirm({...}))
// ---------------------------------------------------------------------------
type ConfirmOpts = { title: string; message?: ReactNode; ok?: string; danger?: boolean; choices?: { label: string; value: string; danger?: boolean }[] };
type Pending = ConfirmOpts & { resolve: (v: string | null) => void };
let pushConfirm: ((p: Pending) => void) | null = null;

/** Devuelve true si se acepta. */
export function confirm(o: ConfirmOpts): Promise<boolean> {
  return new Promise((resolve) => pushConfirm?.({ ...o, resolve: (v) => resolve(v === 'ok') }));
}
/** Pregunta con varias opciones; devuelve el value elegido o null. */
export function choose(o: ConfirmOpts & { choices: { label: string; value: string; danger?: boolean }[] }): Promise<string | null> {
  return new Promise((resolve) => pushConfirm?.({ ...o, resolve }));
}

export function ConfirmHost() {
  const [p, setP] = useState<Pending | null>(null);
  useEffect(() => { pushConfirm = setP; return () => { pushConfirm = null; }; }, []);
  if (!p) return null;
  const done = (v: string | null) => { p.resolve(v); setP(null); };
  return createPortal(
    <div className="overlay center" onMouseDown={(e) => e.target === e.currentTarget && done(null)}>
      <div className="dialog" role="alertdialog">
        <h3>{p.title}</h3>
        {p.message && <div className="dialog-msg">{p.message}</div>}
        <div className="dialog-actions">
          <button className="btn ghost" onClick={() => done(null)}>Volver</button>
          {p.choices
            ? p.choices.map((c) => <button key={c.value} className={`btn ${c.danger ? 'danger' : 'primary'}`} onClick={() => done(c.value)}>{c.label}</button>)
            : <button className={`btn ${p.danger ? 'danger' : 'primary'}`} autoFocus onClick={() => done('ok')}>{p.ok ?? 'Aceptar'}</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Avisos breves
// ---------------------------------------------------------------------------
let pushToast: ((t: { text: string; undo?: () => void }) => void) | null = null;
export const toast = (text: string, undo?: () => void) => pushToast?.({ text, undo });

export function ToastHost() {
  const [t, setT] = useState<{ text: string; undo?: () => void; key: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    pushToast = (x) => {
      clearTimeout(timer.current);
      setT({ ...x, key: Date.now() });
      timer.current = setTimeout(() => setT(null), x.undo ? 5000 : 2600);
    };
    return () => { pushToast = null; };
  }, []);
  if (!t) return null;
  return (
    <div className="toast" key={t.key} role="status">
      <span>{t.text}</span>
      {t.undo && <button onClick={() => { t.undo!(); setT(null); }}>Deshacer</button>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Iconos (trazos simples, sin dependencias)
// ---------------------------------------------------------------------------
const PATHS: Record<string, string> = {
  week: 'M4 6h16M4 6v13h16V6M4 10h16M9 3v4M15 3v4',
  users: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M21 19v-1a4 4 0 0 0-3-3.9M15.5 4.1a3 3 0 0 1 0 5.8',
  euro: 'M17 6.5A6.5 6.5 0 0 0 7.5 12 6.5 6.5 0 0 0 17 17.5M4.5 10h9M4.5 14h9',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M5.6 5.6l12.8 12.8',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2',
  edit: 'M4 20h4L19 9l-4-4L4 16v4M13.5 6.5l4 4',
  trash: 'M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  repeat: 'M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4',
  cloud: 'M7 18a4 4 0 0 1-.6-8 6 6 0 0 1 11.6 1.5A3.5 3.5 0 0 1 17.5 18z',
  offline: 'M3 3l18 18M7 18a4 4 0 0 1-.6-8M10 6.3A6 6 0 0 1 18 11.5 3.5 3.5 0 0 1 19.8 17.3',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  wallet: 'M4 7h15v12H4zM4 7l11-3v3M15 13h1',
  back: 'M10 6l-6 6 6 6M4 12h16',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}
