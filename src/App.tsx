import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { clearError, signIn, signOut, start, sync, useStore } from './lib/store';
import { useSheet } from './ui/common';
import { ConfirmHost, confirm, Icon, ToastHost } from './ui/kit';
import { PaymentForm, IncomeView } from './views/Income';
import { LessonForm, LessonSheet } from './views/LessonSheet';
import { SeriesForm, StudentForm, StudentsView } from './views/Students';
import { WeekView } from './views/Week';

type Route = 'semana' | 'alumnos' | 'ingresos';
const ROUTES: { id: Route; label: string; icon: string }[] = [
  { id: 'semana', label: 'Semana', icon: 'week' },
  { id: 'alumnos', label: 'Alumnos', icon: 'users' },
  { id: 'ingresos', label: 'Ingresos', icon: 'euro' },
];

function useRoute(): Route {
  const get = () => (ROUTES.find((r) => `#${r.id}` === location.hash)?.id ?? 'semana');
  const [r, setR] = useState<Route>(get);
  useEffect(() => {
    const on = () => setR(get());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

export default function App() {
  const ready = useStore((s) => s.ready);
  const userId = useStore((s) => s.userId);
  useEffect(() => { void start(); }, []);
  useRegisterSW({ immediate: true });

  if (!ready) return <div className="splash"><Logo /></div>;
  if (!userId) return <Login />;
  return <Shell />;
}

function Shell() {
  const route = useRoute();
  const sheet = useSheet();
  return (
    <div className="app">
      <nav className="nav">
        <div className="nav-logo"><Logo /></div>
        {ROUTES.map((r) => (
          <a key={r.id} href={`#${r.id}`} className={`nav-item${route === r.id ? ' on' : ''}`}>
            <Icon name={r.icon} size={22} /><span>{r.label}</span>
          </a>
        ))}
      </nav>
      <SyncStatus />
      <main className="main" key={route}>
        {route === 'semana' && <WeekView />}
        {route === 'alumnos' && <StudentsView />}
        {route === 'ingresos' && <IncomeView />}
      </main>
      <ErrorBar />
      {sheet?.kind === 'lesson' && <LessonSheet key={sheet.occ.id} occ={sheet.occ} edit={sheet.edit} />}
      {sheet?.kind === 'newLesson' && <LessonForm prefill={sheet} />}
      {sheet?.kind === 'payment' && <PaymentForm studentId={sheet.studentId} lessonIds={sheet.lessonIds} />}
      {sheet?.kind === 'student' && <StudentForm studentId={sheet.studentId} />}
      {sheet?.kind === 'series' && <SeriesForm studentId={sheet.studentId} seriesId={sheet.seriesId} />}
      <ConfirmHost />
      <ToastHost />
    </div>
  );
}

function SyncStatus() {
  const { mode, online, syncing, pending, email } = useStore((s) => s);
  const [open, setOpen] = useState(false);
  const label = mode === 'local' ? 'Solo en este dispositivo'
    : !online ? (pending ? `Sin conexión · ${pending} cambios por enviar` : 'Sin conexión')
      : syncing || pending ? 'Sincronizando…' : 'Sincronizado';
  const tone = mode === 'local' ? 'warn' : !online ? 'off' : syncing || pending ? 'busy' : 'ok';
  return (
    <div className="sync">
      <button className={`sync-btn ${tone}`} onClick={() => setOpen(!open)} title={label} aria-label={label}>
        <Icon name={online || mode === 'local' ? 'cloud' : 'offline'} size={20} />
        <span className="sync-dot" />
      </button>
      {open && (
        <div className="sync-pop" onMouseLeave={() => setOpen(false)}>
          <b>{label}</b>
          {email && <span className="muted small">{email}</span>}
          {mode === 'local' && <span className="muted small">Configura Supabase para sincronizar entre dispositivos (ver README).</span>}
          {mode === 'cloud' && online && <button className="btn small" onClick={() => void sync()}>Sincronizar ahora</button>}
          {mode === 'cloud' && (
            <button className="btn small ghost" onClick={async () => {
              if (!(await signOut())) {
                const ok = await confirm({
                  title: 'Hay cambios sin enviar',
                  message: `Hay ${pending} cambios que aún no se han guardado en la nube. Si cierras sesión ahora se perderán. Conéctate a internet y espera a que se sincronicen.`,
                  ok: 'Cerrar sesión igualmente', danger: true,
                });
                if (ok) await signOut(true);
              }
            }}><Icon name="logout" size={16} />Cerrar sesión</button>
          )}
        </div>
      )}
    </div>
  );
}

function ErrorBar() {
  const error = useStore((s) => s.error);
  if (!error) return null;
  return <div className="errorbar"><span>{error}</span><button onClick={clearError}><Icon name="x" size={16} /></button></div>;
}

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const online = useStore((s) => s.online);
  return (
    <div className="login">
      <form
        className="login-card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true); setError('');
          try { await signIn(email.trim(), password); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
        }}
      >
        <Logo big />
        <p className="muted">Tu centro de control de clases particulares</p>
        <label className="field"><span className="field-label">Correo</span><input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field"><span className="field-label">Contraseña</span><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p className="error">{error}</p>}
        {!online && <p className="error">Sin conexión: necesitas internet para iniciar sesión la primera vez.</p>}
        <button className="btn primary big" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </div>
  );
}

function Logo({ big }: { big?: boolean }) {
  return (
    <span className={`logo${big ? ' big' : ''}`}>
      <svg viewBox="0 0 32 32" width={big ? 40 : 28} height={big ? 40 : 28} aria-hidden="true">
        <rect x="2" y="2" width="28" height="28" rx="8" fill="var(--accent)" />
        <path d="M9 12h14M9 16h9M9 20h11" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      <span className="logo-text">Classio</span>
    </span>
  );
}
