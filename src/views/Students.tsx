import { useMemo, useState } from 'react';
import { addDays, dayLong, endTime, fmtDate, fmtDayDate, today, weekday } from '../lib/dates';
import {
  applyCredit, archiveStudent, createLesson, deleteStudent, editSeriesFrom, endSeriesFrom, lessonMoney, live, occurrencesInRange,
  paidByLesson, pendingLessons, STUDENT_COLORS, studentCredit, studentHasMoney, uuid,
} from '../lib/domain';
import { euro, euroCompact, parseEuro } from '../lib/money';
import { apply, getState, useStore } from '../lib/store';
import { METHOD_LABEL, type Student } from '../lib/types';
import { closeSheet, Dot, Empty, openSheet, sortedStudents, StatusPill } from '../ui/common';
import { choose, confirm, Field, Icon, Modal, toast } from '../ui/kit';

export function StudentsView() {
  const db = useStore((s) => s.db);
  const [selected, setSelected] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [q, setQ] = useState('');
  const all = sortedStudents(db.students, true);
  const list = all.filter((s) => (showArchived ? s.archived : !s.archived) && s.name.toLowerCase().includes(q.toLowerCase()));
  const archivedCount = all.filter((s) => s.archived).length;
  const current = selected ? db.students[selected] : undefined;
  const pendingBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of pendingLessons(db)) m.set(l.student_id, (m.get(l.student_id) ?? 0) + l.due);
    return m;
  }, [db]);
  const seriesBy = useMemo(() => {
    const m = new Map<string, string[]>();
    const t = today();
    for (const s of live(db, 'series')) {
      if (s.end_date && s.end_date < t) continue;
      m.set(s.student_id, [...(m.get(s.student_id) ?? []), `${dayLong(s.weekday).slice(0, 3)} ${s.start_time}`]);
    }
    return m;
  }, [db]);

  return (
    <div className={`split${current && !current.deleted_at ? ' has-detail' : ''}`}>
      <section className="split-list">
        <header className="page-head compact">
          <h1>Alumnos</h1>
          <button className="btn primary" onClick={() => openSheet({ kind: 'student' })}><Icon name="plus" /><span>Nuevo</span></button>
        </header>
        {all.length > 6 && (
          <div className="search"><Icon name="search" size={16} /><input placeholder="Buscar alumno" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        )}
        {list.length === 0 && !showArchived && (
          <Empty>
            <p>Aún no tienes alumnos.</p>
            <p className="muted small">Añade su nombre, precio y, si viene cada semana, su día y hora fijos.</p>
          </Empty>
        )}
        <ul className="student-list">
          {list.map((s) => (
            <li key={s.id}>
              <button className={`student-row${s.id === selected ? ' active' : ''}`} onClick={() => setSelected(s.id)}>
                <Dot color={s.color} />
                <span className="sr-main">
                  <span className="sr-name">{s.name}</span>
                  <span className="sr-sub">{[s.subjects.join(', '), ...(seriesBy.get(s.id) ?? [])].filter(Boolean).join(' · ') || 'Sin clase fija'}</span>
                </span>
                {pendingBy.get(s.id) ? <span className="pill v-due">{euroCompact(pendingBy.get(s.id)!)}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {archivedCount > 0 && (
          <button className="link small" onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? '← Volver a alumnos activos' : `Ver archivados (${archivedCount})`}
          </button>
        )}
      </section>
      <section className="split-detail">
        {current && !current.deleted_at
          ? <StudentDetail key={current.id} s={current} onBack={() => setSelected(null)} />
          : <Empty><p className="muted">Elige un alumno para ver su ficha</p></Empty>}
      </section>
    </div>
  );
}

function StudentDetail({ s, onBack }: { s: Student; onBack: () => void }) {
  const db = useStore((st) => st.db);
  const t = today();
  const paid = useMemo(() => paidByLesson(db), [db]);
  const pending = pendingLessons(db, s.id);
  const due = pending.reduce((a, l) => a + l.due, 0);
  const credit = studentCredit(db, s.id);
  const series = live(db, 'series').filter((x) => x.student_id === s.id && (!x.end_date || x.end_date >= t));
  const history = live(db, 'lessons').filter((l) => l.student_id === s.id && (l.date <= t || l.status === 'done' || l.status === 'cancelled')).sort((a, b) => (b.date + b.start_time).localeCompare(a.date + a.start_time));
  const upcoming = occurrencesInRange(db, addDays(t, 1), addDays(t, 28)).filter((o) => o.student_id === s.id && o.status !== 'cancelled').slice(0, 4);
  const todayOcc = occurrencesInRange(db, t, t).filter((o) => o.student_id === s.id && !history.some((h) => h.id === o.id));
  const payments = live(db, 'payments').filter((p) => p.student_id === s.id).sort((a, b) => b.paid_on.localeCompare(a.paid_on));
  const doneCount = history.filter((l) => l.status === 'done').length;
  const [tab, setTab] = useState<'history' | 'payments'>('history');

  return (
    <div className="detail">
      <header className="detail-head">
        <button className="icon-btn only-mobile" onClick={onBack} aria-label="Volver"><Icon name="back" /></button>
        <Dot color={s.color} />
        <div className="grow">
          <h2>{s.name}{s.archived && <span className="pill v-cancelled">Archivado</span>}</h2>
          <p className="muted small">{[s.subjects.join(', '), `${euroCompact(s.price)} / ${s.duration_min} min`].filter(Boolean).join(' · ')}</p>
        </div>
        <button className="btn ghost" onClick={() => openSheet({ kind: 'student', studentId: s.id })}><Icon name="edit" /><span className="hide-mobile">Editar</span></button>
      </header>

      <div className="kpis">
        <div className={`kpi${due > 0 ? ' warn' : ''}`}><span className="kpi-label">Pendiente</span><span className="kpi-value">{euroCompact(due)}<small>{pending.length} {pending.length === 1 ? 'clase' : 'clases'}</small></span></div>
        <div className="kpi"><span className="kpi-label">Realizadas</span><span className="kpi-value">{doneCount}</span></div>
        {credit > 0 && <div className="kpi good"><span className="kpi-label">Saldo a favor</span><span className="kpi-value">{euroCompact(credit)}</span></div>}
      </div>

      <div className="detail-actions">
        {due > 0 && <button className="btn primary" onClick={() => openSheet({ kind: 'payment', studentId: s.id })}><Icon name="wallet" />Registrar pago</button>}
        {credit > 0 && due > 0 && (
          <button className="btn" onClick={() => { const ch = applyCredit(getState().db, s.id); apply(ch); toast('Saldo aplicado a las clases pendientes'); }}>
            Aplicar saldo a favor
          </button>
        )}
        {!s.archived && <button className="btn" onClick={() => openSheet({ kind: 'newLesson', studentId: s.id })}><Icon name="plus" />Clase</button>}
      </div>

      {s.notes && <p className="notes">{s.notes}</p>}

      {!s.archived && (
        <section className="block-section">
          <div className="section-head">
            <h3>Clases fijas</h3>
            <button className="link small" onClick={() => openSheet({ kind: 'series', studentId: s.id })}>+ Añadir horario</button>
          </div>
          {series.length === 0 ? <p className="muted small">Sin clase semanal fija.</p> : (
            <ul className="mini-list">
              {series.map((x) => (
                <li key={x.id}>
                  <button className="row-btn" onClick={() => openSheet({ kind: 'series', studentId: s.id, seriesId: x.id })}>
                    <span><Icon name="repeat" size={14} /> Cada <b>{dayLong(x.weekday)}</b> {x.start_time}–{endTime(x.start_time, x.duration_min)}</span>
                    <span className="muted">{euroCompact(x.price)}{x.start_date > t ? ` · desde ${fmtDate(x.start_date)}` : ''}{x.end_date ? ` · hasta ${fmtDate(x.end_date)}` : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {upcoming.length > 0 && (
            <p className="muted small upcoming">Próximas: {upcoming.map((o) => `${fmtDayDate(o.date)} ${o.start_time}`).join(' · ')}</p>
          )}
        </section>
      )}

      <section className="block-section">
        <div className="tabs">
          <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>Historial de clases</button>
          <button className={tab === 'payments' ? 'on' : ''} onClick={() => setTab('payments')}>Pagos ({payments.length})</button>
        </div>
        {tab === 'history' ? (
          history.length + todayOcc.length === 0 ? <p className="muted small">Todavía no hay clases pasadas.</p> : (
            <ul className="table-list">
              {[...todayOcc, ...history.map((h) => ({ ...h, virtual: false }))].map((l) => {
                const m = lessonMoney(l, paid);
                return (
                  <li key={l.id}>
                    <button className="row-btn" onClick={() => openSheet({ kind: 'lesson', occ: { ...l, virtual: 'virtual' in l ? l.virtual : false } })}>
                      <span className="tl-date">{fmtDayDate(l.date)}</span>
                      <span className="tl-main">{l.start_time}{l.subject && ` · ${l.subject}`}</span>
                      <StatusPill status={l.status} money={l.status === 'done' ? m : undefined} />
                      <span className="tl-amount">{l.status === 'cancelled' ? '—' : euroCompact(l.price)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : (
          payments.length === 0 ? <p className="muted small">Sin pagos registrados.</p> : (
            <ul className="table-list">
              {payments.map((p) => (
                <li key={p.id}>
                  <div className="row-btn static">
                    <span className="tl-date">{fmtDate(p.paid_on)}</span>
                    <span className="tl-main">{METHOD_LABEL[p.method]}{p.notes && <span className="muted"> · {p.notes}</span>}</span>
                    <span className="tl-amount ok">+{euro(p.amount)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Formulario de alumno
// ---------------------------------------------------------------------------
export function StudentForm({ studentId }: { studentId?: string }) {
  const db = useStore((st) => st.db);
  const s = studentId ? db.students[studentId] : undefined;
  const usedColors = new Set(live(db, 'students').map((x) => x.color));
  const [name, setName] = useState(s?.name ?? '');
  const [subjects, setSubjects] = useState(s?.subjects.join(', ') ?? '');
  const [price, setPrice] = useState(s ? String(s.price).replace('.', ',') : '');
  const [duration, setDuration] = useState(String(s?.duration_min ?? 60));
  const [color, setColor] = useState(s?.color ?? STUDENT_COLORS.find((c) => !usedColors.has(c)) ?? STUDENT_COLORS[0]);
  const [notes, setNotes] = useState(s?.notes ?? '');
  const [fixed, setFixed] = useState(false);
  const [wd, setWd] = useState(weekday(today()));
  const [time, setTime] = useState('17:00');
  const [error, setError] = useState('');

  const save = () => {
    const p = parseEuro(price || '0');
    const dur = Number(duration);
    if (!name.trim()) return setError('Escribe el nombre');
    if (!Number.isFinite(p) || p < 0) return setError('Precio no válido');
    if (!Number.isFinite(dur) || dur <= 0) return setError('Duración no válida');
    const row: Student = {
      ...(s ?? { id: uuid(), archived: false }),
      name: name.trim(),
      subjects: subjects.split(',').map((x) => x.trim()).filter(Boolean),
      price: p,
      duration_min: dur,
      color,
      notes,
    } as Student;
    const changes = [{ table: 'students' as const, row }];
    apply(changes);
    if (!s && fixed) {
      // primera fecha con ese día de la semana, desde hoy
      let d = today();
      while (weekday(d) !== wd) d = addDays(d, 1);
      apply(createLesson({ student_id: row.id, date: d, start_time: time, duration_min: dur, subject: row.subjects[0] ?? '', price: p, notes: '', repeatWeekly: true }));
    }
    toast(s ? 'Alumno actualizado' : 'Alumno creado');
    closeSheet();
  };

  const onRemove = async () => {
    if (!s) return;
    const d = getState().db;
    if (studentHasMoney(d, s.id)) {
      const ok = await confirm({
        title: `Archivar a ${s.name}`,
        message: 'Tiene clases realizadas o pagos, así que no se borra: se archiva. Dejará de aparecer, se terminarán sus clases fijas y su historial y pagos se conservan en Ingresos.',
        ok: 'Archivar',
      });
      if (ok) { apply(archiveStudent(d, s, today())); toast('Alumno archivado'); closeSheet(); }
    } else {
      const ok = await confirm({ title: `Eliminar a ${s.name}`, message: 'Se borrarán también sus clases programadas. Esta acción no se puede deshacer.', ok: 'Eliminar', danger: true });
      if (ok) { apply(deleteStudent(d, s)); toast('Alumno eliminado'); closeSheet(); }
    }
  };

  return (
    <Modal
      title={s ? 'Editar alumno' : 'Nuevo alumno'}
      onClose={closeSheet}
      footer={
        <>
          {s && !s.archived && <button className="btn ghost danger-text" onClick={onRemove}><Icon name="trash" />{studentHasMoney(db, s.id) ? 'Archivar' : 'Eliminar'}</button>}
          {s?.archived && <button className="btn ghost" onClick={() => { apply([{ table: 'students', row: { ...s, archived: false } }]); toast('Alumno recuperado'); closeSheet(); }}>Recuperar</button>}
          <span className="grow" />
          <button className="btn primary" onClick={save}>Guardar</button>
        </>
      }
    >
      <div className="form">
        <Field label="Nombre"><input autoFocus={!s} value={name} onChange={(e) => setName(e.target.value)} placeholder="Lucía García" /></Field>
        <Field label="Asignaturas" hint="Separadas por comas"><input value={subjects} onChange={(e) => setSubjects(e.target.value)} placeholder="Matemáticas, Física" /></Field>
        <div className="row2">
          <Field label="Precio por clase (€)"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="15" /></Field>
          <Field label="Duración (min)"><input type="number" inputMode="numeric" min={5} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
        </div>
        <Field label="Color">
          <div className="swatches">
            {STUDENT_COLORS.map((c) => (
              <button key={c} type="button" className={`swatch${c === color ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Color ${c}`} />
            ))}
          </div>
        </Field>
        {!s && (
          <>
            <label className="toggle">
              <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
              <span>Tiene una clase fija cada semana</span>
            </label>
            {fixed && (
              <div className="row2">
                <Field label="Día">
                  <select value={wd} onChange={(e) => setWd(Number(e.target.value))}>
                    {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{dayLong(n)}</option>)}
                  </select>
                </Field>
                <Field label="Hora"><input type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
              </div>
            )}
          </>
        )}
        {s && <p className="muted small">Los horarios fijos se gestionan desde la ficha del alumno. Cambiar el precio aquí no modifica las clases ya creadas.</p>}
        <Field label="Notas"><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opcional: curso, contacto de los padres…" /></Field>
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Horario fijo (serie semanal)
// ---------------------------------------------------------------------------
export function SeriesForm({ studentId, seriesId }: { studentId: string; seriesId?: string }) {
  const db = useStore((st) => st.db);
  const st = db.students[studentId];
  const x = seriesId ? db.series[seriesId] : undefined;
  const t = today();
  const [wd, setWd] = useState(x?.weekday ?? weekday(t));
  const [time, setTime] = useState(x?.start_time ?? '17:00');
  const [duration, setDuration] = useState(String(x?.duration_min ?? st?.duration_min ?? 60));
  const [price, setPrice] = useState(String(x?.price ?? st?.price ?? '').replace('.', ','));
  const [subject, setSubject] = useState(x?.subject ?? st?.subjects[0] ?? '');
  const [from, setFrom] = useState(x && x.start_date > t ? x.start_date : t);
  const [error, setError] = useState('');

  const save = () => {
    const p = parseEuro(price || '0');
    const dur = Number(duration);
    if (!Number.isFinite(p) || p < 0) return setError('Precio no válido');
    if (!Number.isFinite(dur) || dur <= 0) return setError('Duración no válida');
    const d = getState().db;
    if (!x) {
      let first = from;
      while (weekday(first) !== wd) first = addDays(first, 1);
      apply(createLesson({ student_id: studentId, date: first, start_time: time, duration_min: dur, subject, price: p, notes: '', repeatWeekly: true }));
      toast(`Clase fija: cada ${dayLong(wd)} a las ${time}`);
    } else {
      apply(editSeriesFrom(d, x, from, { weekday: wd, start_time: time, duration_min: dur, subject, price: p }));
      toast(`Horario actualizado desde el ${fmtDate(from)}`);
    }
    closeSheet();
  };

  const end = async () => {
    if (!x) return;
    const which = await choose({
      title: 'Terminar clase fija',
      message: <>No habrá más clases de este horario a partir del <b>{fmtDate(from)}</b>. Las clases ya realizadas y sus pagos se conservan.</>,
      choices: [{ label: 'Terminar', value: 'end', danger: true }],
    });
    if (which !== 'end') return;
    apply(endSeriesFrom(getState().db, x, from));
    toast('Clase fija terminada');
    closeSheet();
  };

  return (
    <Modal
      title={x ? 'Editar clase fija' : 'Nueva clase fija'}
      onClose={closeSheet}
      footer={<>{x && <button className="btn ghost danger-text" onClick={end}>Terminar serie</button>}<span className="grow" /><button className="btn primary" onClick={save}>Guardar</button></>}
    >
      <div className="form">
        <div className="row2">
          <Field label="Día">
            <select value={wd} onChange={(e) => setWd(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{dayLong(n)}</option>)}
            </select>
          </Field>
          <Field label="Hora"><input type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
        <div className="row2">
          <Field label="Duración (min)"><input type="number" inputMode="numeric" min={5} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
          <Field label="Precio (€)"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        </div>
        <Field label="Asignatura"><input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
        <Field label={x ? 'Aplicar cambios desde' : 'Empieza el'} hint={x ? 'Las clases anteriores a esta fecha no cambian.' : undefined}>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}
