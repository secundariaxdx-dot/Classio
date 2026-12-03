import { useMemo, useState } from 'react';
import { dayLong, endTime, fmtDate, today, weekday } from '../lib/dates';
import {
  createLesson, deleteOccurrence, editSeriesFrom, endSeriesFrom, lessonMoney, live, paidByLesson, setStatus, updateOccurrence,
  type LessonPatch,
} from '../lib/domain';
import { euro, euroCompact, parseEuro } from '../lib/money';
import { apply, getState, useStore } from '../lib/store';
import { METHOD_LABEL, type Occurrence } from '../lib/types';
import { closeSheet, Dot, openSheet, sortedStudents, StatusPill } from '../ui/common';
import { choose, confirm, Field, Icon, Modal, toast } from '../ui/kit';

// ---------------------------------------------------------------------------
// Detalle de una clase
// ---------------------------------------------------------------------------
export function LessonSheet({ occ: initial, edit }: { occ: Occurrence; edit?: boolean }) {
  const db = useStore((s) => s.db);
  // Siempre la versión más reciente (puede cambiar desde otro dispositivo)
  const occ: Occurrence = db.lessons[initial.id] && !db.lessons[initial.id].deleted_at
    ? { ...db.lessons[initial.id], virtual: false }
    : initial;
  const [editing, setEditing] = useState(!!edit);
  const student = db.students[occ.student_id];
  const series = occ.series_id ? db.series[occ.series_id] : undefined;
  const paidMap = useMemo(() => paidByLesson(db), [db]);
  const money = lessonMoney(occ, paidMap);
  const allocs = live(db, 'payment_allocations').filter((a) => a.lesson_id === occ.id && db.payments[a.payment_id] && !db.payments[a.payment_id].deleted_at);

  if (editing) return <LessonForm occ={occ} onDone={() => setEditing(false)} />;

  const doStatus = async (status: Occurrence['status'], msg: string) => {
    if (occ.status === 'done' && status !== 'done' && money.paid > 0) {
      const ok = await confirm({
        title: '¿Seguro?',
        message: <>Esta clase ya tiene <b>{euro(money.paid)}</b> cobrados. El dinero no se pierde: quedará como saldo a favor de {student?.name} y podrás asignarlo a otra clase.</>,
        ok: 'Continuar',
      });
      if (!ok) return;
    }
    const before = occ.status;
    apply(setStatus(getState().db, occ, status));
    toast(msg, () => apply(setStatus(getState().db, { ...occ, ...getState().db.lessons[occ.id] }, before)));
    if (status === 'done' || status === 'cancelled') closeSheet();
  };

  const onDelete = async () => {
    let which: string | null = 'one';
    if (series && occ.series_date) {
      which = await choose({
        title: 'Eliminar clase',
        message: 'Esta clase forma parte de una serie semanal.',
        choices: [
          { label: 'Solo esta', value: 'one', danger: true },
          { label: 'Esta y las siguientes', value: 'following', danger: true },
        ],
      });
    } else {
      const ok = await confirm({
        title: 'Eliminar clase',
        message: money.paid > 0
          ? <>Lo cobrado (<b>{euro(money.paid)}</b>) no se borra: quedará como saldo a favor de {student?.name}.</>
          : 'La clase desaparecerá del calendario.',
        ok: 'Eliminar', danger: true,
      });
      which = ok ? 'one' : null;
    }
    if (!which) return;
    const d = getState().db;
    apply(which === 'following' ? endSeriesFrom(d, series!, occ.series_date!) : deleteOccurrence(d, occ));
    toast(which === 'following' ? 'Serie terminada' : 'Clase eliminada');
    closeSheet();
  };

  return (
    <Modal
      title={<span className="title-with-dot"><Dot color={student?.color} />{student?.name ?? 'Alumno eliminado'}</span>}
      onClose={closeSheet}
      footer={
        <>
          <button className="btn ghost danger-text" onClick={onDelete}><Icon name="trash" />Eliminar</button>
          <span className="grow" />
          <button className="btn ghost" onClick={() => setEditing(true)}><Icon name="edit" />Editar</button>
        </>
      }
    >
      <div className="lesson-head">
        <StatusPill status={occ.status} money={occ.status === 'done' ? money : undefined} />
        {series && <span className="muted small"><Icon name="repeat" size={14} /> Cada {dayLong(series.weekday)}</span>}
      </div>

      <dl className="facts">
        <div><dt>Fecha</dt><dd>{dayLong(weekday(occ.date))}, {fmtDate(occ.date)}</dd></div>
        <div><dt>Hora</dt><dd>{occ.start_time} – {endTime(occ.start_time, occ.duration_min)} <span className="muted">({occ.duration_min} min)</span></dd></div>
        {occ.subject && <div><dt>Asignatura</dt><dd>{occ.subject}</dd></div>}
        <div><dt>Precio</dt><dd>{euro(occ.price)}</dd></div>
        {occ.original_date && (
          <div><dt>Fecha original</dt><dd className="muted">{fmtDate(occ.original_date)} a las {occ.original_start_time}</dd></div>
        )}
      </dl>
      {occ.notes && <p className="notes">{occ.notes}</p>}

      <div className="quick-actions">
        {occ.status !== 'done' && occ.status !== 'cancelled' && (
          <>
            <button className="btn big success" onClick={() => doStatus('done', 'Marcada como realizada · pendiente de cobro')}><Icon name="check" />Realizada</button>
            <button className="btn big" onClick={() => setEditing(true)}><Icon name="clock" />Cambiar fecha</button>
            <button className="btn big" onClick={() => doStatus('cancelled', 'Clase cancelada')}><Icon name="ban" />Cancelar</button>
          </>
        )}
        {occ.status === 'cancelled' && (
          <button className="btn big" onClick={() => doStatus(occ.original_date ? 'rescheduled' : 'scheduled', 'Clase reactivada')}><Icon name="repeat" />Reactivar clase</button>
        )}
        {occ.status === 'done' && (
          <>
            {money.due > 0 && (
              <button className="btn big primary" onClick={() => openSheet({ kind: 'payment', studentId: occ.student_id, lessonIds: [occ.id] })}>
                <Icon name="wallet" />Registrar pago
              </button>
            )}
            <button className="btn big" onClick={() => doStatus(occ.original_date ? 'rescheduled' : 'scheduled', 'Vuelve a estar programada')}>Desmarcar realizada</button>
          </>
        )}
      </div>

      {occ.status === 'done' && (
        <section className="money-box">
          <div className="money-row"><span>Precio</span><b>{euro(money.price)}</b></div>
          <div className="money-row"><span>Cobrado</span><b className="ok">{euro(money.paid)}</b></div>
          <div className="money-row"><span>Pendiente</span><b className={money.due > 0 ? 'warn' : ''}>{euro(money.due)}</b></div>
          {allocs.length > 0 && (
            <ul className="mini-list">
              {allocs.map((a) => {
                const p = db.payments[a.payment_id];
                return <li key={a.id}><span>{fmtDate(p.paid_on)} · {METHOD_LABEL[p.method]}</span><span>{euro(a.amount)}{a.amount !== p.amount && <span className="muted"> de {euroCompact(p.amount)}</span>}</span></li>;
              })}
            </ul>
          )}
        </section>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Formulario de clase (nueva o edición)
// ---------------------------------------------------------------------------
export function LessonForm({ occ, prefill, onDone }: {
  occ?: Occurrence;
  prefill?: { date?: string; time?: string; studentId?: string };
  onDone?: () => void;
}) {
  const studentsMap = useStore((s) => s.db.students);
  const students = sortedStudents(studentsMap);
  const first = occ ? studentsMap[occ.student_id] : studentsMap[prefill?.studentId ?? ''] ?? (students.length === 1 ? students[0] : undefined);
  const [studentId, setStudentId] = useState(occ?.student_id ?? first?.id ?? '');
  const [date, setDate] = useState(occ?.date ?? prefill?.date ?? today());
  const [time, setTime] = useState(occ?.start_time ?? prefill?.time ?? '17:00');
  const [duration, setDuration] = useState(String(occ?.duration_min ?? first?.duration_min ?? 60));
  const [subject, setSubject] = useState(occ?.subject ?? first?.subjects[0] ?? '');
  const [price, setPrice] = useState(String(occ?.price ?? first?.price ?? '').replace('.', ','));
  const [notes, setNotes] = useState(occ?.notes ?? '');
  const [repeat, setRepeat] = useState(false);
  const [error, setError] = useState('');
  const close = onDone ?? closeSheet;
  const st = studentsMap[studentId];

  const pickStudent = (id: string) => {
    setStudentId(id);
    const s = studentsMap[id];
    if (s && !occ) {
      setDuration(String(s.duration_min));
      setPrice(String(s.price).replace('.', ','));
      setSubject(s.subjects[0] ?? '');
    }
  };

  const save = async () => {
    const p = parseEuro(price || '0');
    const dur = Number(duration);
    if (!studentId) return setError('Elige un alumno');
    if (!date || !/^\d\d:\d\d$/.test(time)) return setError('Indica fecha y hora');
    if (!Number.isFinite(p) || p < 0) return setError('Precio no válido');
    if (!Number.isFinite(dur) || dur <= 0) return setError('Duración no válida');
    const db = getState().db;

    if (!occ) {
      apply(createLesson({ student_id: studentId, date, start_time: time, duration_min: dur, subject, price: p, notes, repeatWeekly: repeat }));
      toast(repeat ? `Clase semanal creada: cada ${dayLong(weekday(date))} a las ${time}` : 'Clase creada');
      return closeSheet();
    }

    const patch: LessonPatch = { student_id: studentId, date, start_time: time, duration_min: dur, subject, price: p, notes };
    const series = occ.series_id ? db.series[occ.series_id] : undefined;
    const scheduleChanged = time !== occ.start_time || dur !== occ.duration_min || subject !== occ.subject || p !== occ.price || weekday(date) !== weekday(occ.date);
    if (series && !series.deleted_at && occ.series_date && scheduleChanged && occ.status !== 'done' && studentId === occ.student_id) {
      const which = await choose({
        title: 'Clase semanal',
        message: 'Esta clase se repite cada semana. ¿A qué sesiones aplicas el cambio?',
        choices: [
          { label: 'Solo a esta', value: 'one' },
          { label: 'A esta y las siguientes', value: 'following' },
        ],
      });
      if (!which) return;
      if (which === 'following') {
        apply(editSeriesFrom(db, series, occ.series_date, { weekday: weekday(date), start_time: time, duration_min: dur, subject, price: p }));
        toast(`Horario actualizado desde el ${fmtDate(occ.series_date)}`);
        return closeSheet();
      }
    }
    apply(updateOccurrence(db, occ, patch));
    toast(date !== occ.date || time !== occ.start_time ? `Clase movida al ${fmtDate(date)} a las ${time}` : 'Cambios guardados');
    closeSheet();
  };

  return (
    <Modal
      title={occ ? 'Editar clase' : 'Nueva clase'}
      onClose={close}
      footer={<><button className="btn ghost" onClick={close}>Volver</button><span className="grow" /><button className="btn primary" onClick={save}>Guardar</button></>}
    >
      {students.length === 0 ? (
        <div className="empty">
          <p>Primero añade un alumno.</p>
          <button className="btn primary" onClick={() => openSheet({ kind: 'student' })}><Icon name="plus" />Nuevo alumno</button>
        </div>
      ) : (
        <div className="form">
          <Field label="Alumno">
            <select value={studentId} onChange={(e) => pickStudent(e.target.value)}>
              <option value="" disabled>Elige…</option>
              {students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              {occ && st?.archived && <option value={st.id}>{st.name} (archivado)</option>}
            </select>
          </Field>
          <div className="row2">
            <Field label="Fecha"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Hora"><input type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          </div>
          <div className="row2">
            <Field label="Duración (min)">
              <input type="number" inputMode="numeric" min={5} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} list="durations" />
              <datalist id="durations"><option value="30" /><option value="45" /><option value="60" /><option value="90" /><option value="120" /></datalist>
            </Field>
            <Field label="Precio (€)"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="15" /></Field>
          </div>
          <Field label="Asignatura">
            <input value={subject} onChange={(e) => setSubject(e.target.value)} list="subjects" placeholder="Matemáticas" />
            <datalist id="subjects">{st?.subjects.map((s) => <option key={s} value={s} />)}</datalist>
          </Field>
          <Field label="Notas"><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opcional" /></Field>
          {!occ && (
            <label className="toggle">
              <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
              <span>Repetir cada semana {date && <b>· cada {dayLong(weekday(date))} a las {time}</b>}</span>
            </label>
          )}
          {occ?.original_date && <p className="muted small">Fecha original: {fmtDate(occ.original_date)} a las {occ.original_start_time}</p>}
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
