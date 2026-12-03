import { useMemo, useState } from 'react';
import { addMonths, daysBetween, fmtDate, fmtDayDate, fmtMonth, fmtMonthShort, monthKey, today } from '../lib/dates';
import { allocate, deletePayment, live, monthlyTrend, monthStats, pendingLessons, registerPayment, studentCredit } from '../lib/domain';
import { euro, euroCompact, parseEuro, toCents } from '../lib/money';
import { apply, getState, useStore } from '../lib/store';
import { METHOD_LABEL, type PaymentMethod } from '../lib/types';
import { closeSheet, Dot, Empty, METHODS, openSheet, sortedStudents } from '../ui/common';
import { confirm, Field, Icon, Modal, toast } from '../ui/kit';

export function IncomeView() {
  const db = useStore((s) => s.db);
  const [month, setMonth] = useState(() => monthKey(today()));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const stats = useMemo(() => monthStats(db, month), [db, month]);
  const trend = useMemo(() => monthlyTrend(db, month, 6), [db, month]);
  const pending = useMemo(() => pendingLessons(db), [db]);
  const totalDue = pending.reduce((s, l) => s + toCents(l.due), 0) / 100;
  const isCurrent = month === monthKey(today());

  // Pendientes agrupados por alumno (los grupos ordenados por la deuda más antigua)
  const groups = useMemo(() => {
    const m = new Map<string, typeof pending>();
    for (const l of pending) m.set(l.student_id, [...(m.get(l.student_id) ?? []), l]);
    return [...m.entries()];
  }, [pending]);

  const selStudent = [...selected].map((id) => pending.find((l) => l.id === id)?.student_id).find(Boolean);
  const toggle = (id: string, studentId: string) => {
    const next = new Set(selStudent && selStudent !== studentId ? [] : selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
  };
  const selTotal = pending.filter((l) => selected.has(l.id)).reduce((s, l) => s + l.due, 0);

  return (
    <div className="income">
      <header className="page-head">
        <div className="week-nav">
          <button className="icon-btn" onClick={() => setMonth(addMonths(month, -1))} aria-label="Mes anterior"><Icon name="left" /></button>
          <h1 className="cap">{fmtMonth(month)}</h1>
          <button className="icon-btn" onClick={() => setMonth(addMonths(month, 1))} aria-label="Mes siguiente"><Icon name="right" /></button>
          {!isCurrent && <button className="btn small" onClick={() => setMonth(monthKey(today()))}>Este mes</button>}
        </div>
        <div className="kpis">
          <div className="kpi good"><span className="kpi-label">Recibido</span><span className="kpi-value">{euroCompact(stats.received)}</span></div>
          <div className="kpi"><span className="kpi-label">Generado</span><span className="kpi-value">{euroCompact(stats.generated)}<small>{stats.doneCount} {stats.doneCount === 1 ? 'clase' : 'clases'}</small></span></div>
          <div className={`kpi${totalDue > 0 ? ' warn' : ''}`}><span className="kpi-label">Por cobrar</span><span className="kpi-value">{euroCompact(totalDue)}</span></div>
        </div>
        <button className="btn primary add-btn" onClick={() => openSheet({ kind: 'payment' })}><Icon name="plus" /><span>Pago</span></button>
      </header>
      <p className="muted small explain">
        <b>Recibido</b>: dinero que te han pagado en {fmtMonth(month)} (según la fecha del pago). <b>Generado</b>: valor de las clases realizadas en {fmtMonth(month)}, las hayan pagado o no. <b>Por cobrar</b>: todo lo pendiente, de cualquier mes.
      </p>

      <div className="panels">
        <section className="panel pending-panel">
          <div className="section-head">
            <h3>Pendiente de cobro</h3>
            <span className="muted small">{pending.length} {pending.length === 1 ? 'clase' : 'clases'} · las más antiguas primero</span>
          </div>
          {groups.length === 0 ? <Empty><p>🎉 Todo cobrado</p></Empty> : (
            <div className="scroll">
              {groups.map(([sid, ls]) => {
                const st = db.students[sid];
                const sum = ls.reduce((s, l) => s + l.due, 0);
                return (
                  <div key={sid} className="pgroup">
                    <div className="pgroup-head">
                      <Dot color={st?.color} /><b>{st?.name ?? '—'}</b>
                      <span className="muted small">{euroCompact(sum)}</span>
                      <span className="grow" />
                      <button className="link small" onClick={() => setSelected(new Set(ls.map((l) => l.id)))}>Seleccionar todas</button>
                    </div>
                    <ul>
                      {ls.map((l) => {
                        const age = daysBetween(l.date, today());
                        return (
                          <li key={l.id}>
                            <label className={`prow${selected.has(l.id) ? ' on' : ''}`}>
                              <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggle(l.id, sid)} />
                              <span className="tl-date">{fmtDayDate(l.date)}</span>
                              <span className={`age${age > 30 ? ' old' : ''}`}>{age > 0 ? `hace ${age} d` : age === 0 ? 'hoy' : 'próxima'}</span>
                              <span className="grow" />
                              {l.state === 'partial' && <span className="muted small">faltan</span>}
                              <b>{euro(l.due)}</b>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
          {selected.size > 0 && selStudent && (
            <div className="selbar">
              <span>{selected.size} {selected.size === 1 ? 'clase' : 'clases'} · <b>{euro(selTotal)}</b></span>
              <button className="btn ghost small" onClick={() => setSelected(new Set())}>Quitar</button>
              <button className="btn primary" onClick={() => { openSheet({ kind: 'payment', studentId: selStudent, lessonIds: [...selected] }); setSelected(new Set()); }}>
                <Icon name="wallet" />Registrar pago
              </button>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="section-head"><h3>Evolución</h3><span className="chart-legend"><i className="c-rec" />Recibido <i className="c-gen" />Generado</span></div>
          <Chart data={trend} current={month} onPick={setMonth} />
          <div className="section-head"><h3>Por alumno</h3></div>
          {stats.byStudent.length === 0 ? <p className="muted small">Sin movimientos este mes.</p> : (
            <ul className="table-list">
              {stats.byStudent.map((r) => (
                <li key={r.student_id}>
                  <div className="row-btn static">
                    <span className="tl-main"><Dot color={db.students[r.student_id]?.color} /> {db.students[r.student_id]?.name ?? '—'}</span>
                    <span className="muted small">{r.classes} cl · {euroCompact(r.generated)}</span>
                    <span className="tl-amount ok">{euroCompact(r.received)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="section-head"><h3>Pagos recibidos</h3><span className="muted small">{stats.payments.length}</span></div>
          {stats.payments.length === 0 ? <p className="muted small">Ningún pago en {fmtMonth(month)}.</p> : (
            <ul className="table-list scroll">
              {stats.payments.map((p) => {
                const n = live(db, 'payment_allocations').filter((a) => a.payment_id === p.id).length;
                return (
                  <li key={p.id}>
                    <div className="row-btn static">
                      <span className="tl-date">{fmtDate(p.paid_on).slice(0, 5)}</span>
                      <span className="tl-main">
                        {db.students[p.student_id]?.name ?? '—'}
                        <span className="muted small"> · {METHOD_LABEL[p.method]}{n ? ` · ${n} ${n === 1 ? 'clase' : 'clases'}` : ''}{p.notes ? ` · ${p.notes}` : ''}</span>
                      </span>
                      <span className="tl-amount ok">+{euroCompact(p.amount)}</span>
                      <button className="icon-btn small" aria-label="Eliminar pago" onClick={async () => {
                        const ok = await confirm({
                          title: 'Eliminar pago',
                          message: <>Se borrará el pago de <b>{euro(p.amount)}</b> del {fmtDate(p.paid_on)} y las clases que cubría volverán a estar pendientes de cobro.</>,
                          ok: 'Eliminar', danger: true,
                        });
                        if (ok) { apply(deletePayment(getState().db, p)); toast('Pago eliminado'); }
                      }}><Icon name="trash" size={15} /></button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Chart({ data, current, onPick }: { data: { month: string; received: number; generated: number }[]; current: string; onPick: (m: string) => void }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.received, d.generated]));
  return (
    <div className="chart" role="img" aria-label="Ingresos de los últimos meses">
      {data.map((d) => (
        <button key={d.month} className={`chart-col${d.month === current ? ' on' : ''}`} onClick={() => onPick(d.month)} title={`${fmtMonth(d.month)}: recibido ${euro(d.received)}, generado ${euro(d.generated)}`}>
          <span className="chart-val">{d.received ? euroCompact(d.received) : ''}</span>
          <span className="bars">
            <i className="c-rec" style={{ height: `${(d.received / max) * 100}%` }} />
            <i className="c-gen" style={{ height: `${(d.generated / max) * 100}%` }} />
          </span>
          <span className="chart-m">{fmtMonthShort(d.month)}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Registrar pago
// ---------------------------------------------------------------------------
export function PaymentForm({ studentId: sid0, lessonIds }: { studentId?: string; lessonIds?: string[] }) {
  const db = useStore((s) => s.db);
  const students = sortedStudents(db.students, true).filter((s) => !s.archived || pendingLessons(db, s.id).length);
  const [studentId, setStudentId] = useState(sid0 ?? '');
  const pend = studentId ? pendingLessons(db, studentId) : [];
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(lessonIds ?? (sid0 ? pendingLessons(db, sid0).map((l) => l.id) : [])));
  const chosenDue = pend.filter((l) => chosen.has(l.id)).reduce((s, l) => s + toCents(l.due), 0) / 100;
  const [amountText, setAmountText] = useState<string | null>(null); // null = automático (suma de las clases)
  const amount = amountText === null ? chosenDue : parseEuro(amountText);
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState<PaymentMethod>('bizum');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const credit = studentId ? studentCredit(db, studentId) : 0;

  const preview = allocate(pend.filter((l) => chosen.has(l.id)), Number.isFinite(amount) ? amount : 0);
  const covered = new Map(preview.parts.map((p) => [p.lesson_id, p.amount]));

  const pickStudent = (id: string) => {
    setStudentId(id);
    setChosen(new Set(pendingLessons(db, id).map((l) => l.id)));
    setAmountText(null);
  };
  const toggle = (id: string) => {
    const n = new Set(chosen);
    if (n.has(id)) n.delete(id); else n.add(id);
    setChosen(n);
  };

  const save = () => {
    if (!studentId) return setError('Elige un alumno');
    if (!Number.isFinite(amount) || amount <= 0) return setError('Indica la cantidad recibida');
    if (!date) return setError('Indica la fecha del pago');
    const { changes, leftover } = registerPayment(getState().db, { student_id: studentId, amount, paid_on: date, method, notes, lessonIds: [...chosen] });
    apply(changes);
    toast(leftover > 0 ? `Pago registrado · ${euro(leftover)} quedan como saldo a favor` : 'Pago registrado');
    closeSheet();
  };

  return (
    <Modal
      title="Registrar pago"
      onClose={closeSheet}
      footer={<><button className="btn ghost" onClick={closeSheet}>Volver</button><span className="grow" /><button className="btn primary" onClick={save}>Guardar pago</button></>}
    >
      <div className="form">
        <Field label="Alumno">
          <select value={studentId} onChange={(e) => pickStudent(e.target.value)}>
            <option value="" disabled>Elige…</option>
            {students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <div className="row2">
          <Field label="Cantidad recibida (€)" hint={amountText === null && chosen.size ? 'Suma de las clases marcadas' : undefined}>
            <input inputMode="decimal" value={amountText ?? (chosenDue ? String(chosenDue).replace('.', ',') : '')} onChange={(e) => setAmountText(e.target.value)} placeholder="0" />
          </Field>
          <Field label="Fecha del pago"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="Método">
          <div className="chips">
            {METHODS.map((m) => <button key={m.value} type="button" className={`chip${method === m.value ? ' on' : ''}`} onClick={() => setMethod(m.value)}>{m.label}</button>)}
          </div>
        </Field>

        {studentId && (
          <div className="field">
            <span className="field-label">Clases que cubre</span>
            {pend.length === 0 ? <p className="muted small">No tiene clases pendientes. El pago quedará como saldo a favor.</p> : (
              <ul className="check-list">
                {pend.map((l) => {
                  const c = covered.get(l.id);
                  return (
                    <li key={l.id}>
                      <label className={`prow${chosen.has(l.id) ? ' on' : ''}`}>
                        <input type="checkbox" checked={chosen.has(l.id)} onChange={() => toggle(l.id)} />
                        <span className="tl-date">{fmtDayDate(l.date)}</span>
                        <span className="muted small">{l.start_time}{l.state === 'partial' ? ' · parcial' : ''}</span>
                        <span className="grow" />
                        {chosen.has(l.id) && c !== undefined && c < l.due && <span className="warn small">{euro(c)} de </span>}
                        {chosen.has(l.id) && c === undefined && <span className="muted small">no llega · </span>}
                        <b>{euro(l.due)}</b>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {Number.isFinite(amount) && amount > 0 && (
              <p className="small summary">
                {preview.leftover > 0
                  ? <>Sobran <b>{euro(preview.leftover)}</b>: quedarán como saldo a favor del alumno.</>
                  : amount < chosenDue
                    ? <>Pago parcial: seguirán pendientes <b>{euro(chosenDue - amount)}</b>.</>
                    : <>Cubre las clases marcadas por completo.</>}
              </p>
            )}
            {credit > 0 && <p className="small muted">Este alumno ya tiene {euro(credit)} de saldo a favor (puedes aplicarlo desde su ficha).</p>}
          </div>
        )}
        <Field label="Nota"><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opcional" /></Field>
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}
