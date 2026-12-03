import { v4 as uuid, v5 as uuidv5 } from 'uuid';
import { addDays, addMonths, monthKey, weekday, weekStart } from './dates';
import { fromCents, toCents } from './money';
import type {
  DB, ISODate, Lesson, LessonStatus, Occurrence, Payment, PaymentMethod, PayState, Series, Student, TableName, Tables,
} from './types';

export { uuid };

/** Un cambio que hay que guardar (en local y en la nube). */
export type Change = { [K in TableName]: { table: K; row: Tables[K] } }[TableName];

const NS = '6f1d6a8e-3b0b-4f5e-9a51-0c1a55105e55';
/** Id determinista de la sesión de una serie: dos dispositivos offline generan el mismo id → nunca se duplica. */
export const occurrenceId = (seriesId: string, date: ISODate) => uuidv5(`${seriesId}/${date}`, NS);

const nowISO = () => new Date().toISOString();

export function live<K extends TableName>(db: DB, table: K): Tables[K][] {
  return Object.values(db[table]).filter((r) => !r.deleted_at) as Tables[K][];
}

// ---------------------------------------------------------------------------
// Calendario
// ---------------------------------------------------------------------------

export function seriesOccursOn(s: Series, date: ISODate): boolean {
  return weekday(date) === s.weekday && date >= s.start_date && (!s.end_date || date <= s.end_date);
}

function virtualFromSeries(s: Series, date: ISODate): Occurrence {
  return {
    id: occurrenceId(s.id, date),
    student_id: s.student_id,
    series_id: s.id,
    series_date: date,
    date,
    start_time: s.start_time,
    duration_min: s.duration_min,
    subject: s.subject,
    price: s.price,
    status: 'scheduled',
    original_date: null,
    original_start_time: null,
    notes: '',
    virtual: true,
  };
}

/** Todas las sesiones (guardadas + calculadas de series) con fecha entre from y to, ambas incluidas. */
export function occurrencesInRange(db: DB, from: ISODate, to: ISODate): Occurrence[] {
  const all = Object.values(db.lessons);
  // Sesiones de serie ya materializadas (incluidas las borradas: si se borró, no debe reaparecer).
  const taken = new Set(all.filter((l) => l.series_id && l.series_date).map((l) => `${l.series_id}/${l.series_date}`));
  const out: Occurrence[] = all
    .filter((l) => !l.deleted_at && l.date >= from && l.date <= to)
    .map((l) => ({ ...l, virtual: false }));
  const students = db.students;
  for (const s of live(db, 'series')) {
    const st = students[s.student_id];
    if (!st || st.deleted_at) continue;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (seriesOccursOn(s, d) && !taken.has(`${s.id}/${d}`)) out.push(virtualFromSeries(s, d));
    }
  }
  return out.sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
}

// ---------------------------------------------------------------------------
// Pagos
// ---------------------------------------------------------------------------

/** Céntimos cobrados de cada clase. */
export function paidByLesson(db: DB): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of live(db, 'payment_allocations')) {
    const p = db.payments[a.payment_id];
    if (!p || p.deleted_at) continue;
    m.set(a.lesson_id, (m.get(a.lesson_id) ?? 0) + toCents(a.amount));
  }
  return m;
}

export interface LessonMoney {
  price: number;
  paid: number;
  due: number;
  state: PayState;
}

export function lessonMoney(lesson: Pick<Lesson, 'id' | 'price'>, paid: Map<string, number>): LessonMoney {
  const priceC = toCents(lesson.price);
  const paidC = Math.min(paid.get(lesson.id) ?? 0, priceC);
  const dueC = priceC - paidC;
  const state: PayState = dueC <= 0 ? 'paid' : paidC > 0 ? 'partial' : 'unpaid';
  return { price: fromCents(priceC), paid: fromCents(paidC), due: fromCents(dueC), state };
}

/** Clases realizadas con algo pendiente de cobro, de la más antigua a la más reciente. */
export function pendingLessons(db: DB, studentId?: string): (Lesson & LessonMoney)[] {
  const paid = paidByLesson(db);
  return live(db, 'lessons')
    .filter((l) => l.status === 'done' && (!studentId || l.student_id === studentId))
    .map((l) => ({ ...l, ...lessonMoney(l, paid) }))
    .filter((l) => l.due > 0)
    .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
}

export function totalPending(db: DB, studentId?: string): number {
  return fromCents(pendingLessons(db, studentId).reduce((s, l) => s + toCents(l.due), 0));
}

/** Dinero recibido de un alumno que aún no está asignado a ninguna clase (saldo a favor). */
export function studentCredit(db: DB, studentId: string): number {
  return fromCents(unallocatedByPayment(db, studentId).reduce((s, x) => s + x.cents, 0));
}

function unallocatedByPayment(db: DB, studentId: string): { payment: Payment; cents: number }[] {
  const allocs = live(db, 'payment_allocations');
  return live(db, 'payments')
    .filter((p) => p.student_id === studentId)
    .sort((a, b) => a.paid_on.localeCompare(b.paid_on))
    .map((p) => {
      const used = allocs.filter((a) => a.payment_id === p.id).reduce((s, a) => s + toCents(a.amount), 0);
      return { payment: p, cents: toCents(p.amount) - used };
    })
    .filter((x) => x.cents > 0);
}

/** Reparte un importe entre clases, de la más antigua a la más reciente. */
export function allocate(lessons: { id: string; due: number; date: string; start_time: string }[], amount: number) {
  let left = toCents(amount);
  const parts: { lesson_id: string; amount: number }[] = [];
  const sorted = [...lessons].sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time));
  for (const l of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, toCents(l.due));
    if (take > 0) {
      parts.push({ lesson_id: l.id, amount: fromCents(take) });
      left -= take;
    }
  }
  return { parts, leftover: fromCents(left) };
}

export interface PaymentInput {
  student_id: string;
  amount: number;
  paid_on: ISODate;
  method: PaymentMethod;
  notes: string;
  lessonIds: string[];
}

export function registerPayment(db: DB, input: PaymentInput): { changes: Change[]; leftover: number } {
  const payment: Payment = {
    id: uuid(),
    student_id: input.student_id,
    amount: input.amount,
    paid_on: input.paid_on,
    method: input.method,
    notes: input.notes,
  };
  const pend = pendingLessons(db, input.student_id).filter((l) => input.lessonIds.includes(l.id));
  const { parts, leftover } = allocate(pend, input.amount);
  const changes: Change[] = [{ table: 'payments', row: payment }];
  for (const p of parts) {
    changes.push({ table: 'payment_allocations', row: { id: uuid(), payment_id: payment.id, lesson_id: p.lesson_id, amount: p.amount } });
  }
  return { changes, leftover };
}

/** Asigna el saldo a favor de un alumno a sus clases pendientes más antiguas. */
export function applyCredit(db: DB, studentId: string): Change[] {
  const pending = pendingLessons(db, studentId).map((l) => ({ ...l }));
  const changes: Change[] = [];
  for (const { payment, cents } of unallocatedByPayment(db, studentId)) {
    const open = pending.filter((l) => l.due > 0);
    if (!open.length) break;
    const { parts } = allocate(open, fromCents(cents));
    for (const p of parts) {
      changes.push({ table: 'payment_allocations', row: { id: uuid(), payment_id: payment.id, lesson_id: p.lesson_id, amount: p.amount } });
      const l = pending.find((x) => x.id === p.lesson_id)!;
      l.due = fromCents(toCents(l.due) - toCents(p.amount));
    }
  }
  return changes;
}

export function deletePayment(db: DB, payment: Payment): Change[] {
  const t = nowISO();
  const changes: Change[] = [{ table: 'payments', row: { ...payment, deleted_at: t } }];
  for (const a of live(db, 'payment_allocations')) {
    if (a.payment_id === payment.id) changes.push({ table: 'payment_allocations', row: { ...a, deleted_at: t } });
  }
  return changes;
}

/** Libera el dinero asignado a una clase (queda como saldo a favor del alumno, nunca se pierde). */
function releaseAllocations(db: DB, lessonId: string, keepCents = 0): Change[] {
  const allocs = live(db, 'payment_allocations')
    .filter((a) => a.lesson_id === lessonId && db.payments[a.payment_id] && !db.payments[a.payment_id].deleted_at)
    .sort((a, b) => (db.payments[a.payment_id].paid_on).localeCompare(db.payments[b.payment_id].paid_on));
  const changes: Change[] = [];
  let keep = keepCents;
  for (const a of allocs) {
    const c = toCents(a.amount);
    if (keep >= c) { keep -= c; continue; }
    if (keep > 0) {
      changes.push({ table: 'payment_allocations', row: { ...a, amount: fromCents(keep) } });
      keep = 0;
    } else {
      changes.push({ table: 'payment_allocations', row: { ...a, deleted_at: nowISO() } });
    }
  }
  return changes;
}

export function lessonPaid(db: DB, lessonId: string): number {
  return fromCents(paidByLesson(db).get(lessonId) ?? 0);
}

// ---------------------------------------------------------------------------
// Clases
// ---------------------------------------------------------------------------

function asLesson(o: Occurrence | Lesson): Lesson {
  const { virtual: _v, ...rest } = o as Occurrence;
  return rest;
}

export type LessonPatch = Partial<Pick<Lesson, 'student_id' | 'date' | 'start_time' | 'duration_min' | 'subject' | 'price' | 'status' | 'notes'>>;

/**
 * Modifica una sesión concreta (la guarda si era una sesión calculada de una serie).
 * - Si cambia fecha/hora de una clase no realizada pasa a "Reprogramada" y conserva la fecha original.
 * - Si deja de estar realizada, lo cobrado pasa a saldo a favor del alumno.
 * - Si baja el precio por debajo de lo cobrado, el exceso pasa a saldo a favor.
 */
export function updateOccurrence(db: DB, occ: Occurrence | Lesson, patch: LessonPatch): Change[] {
  const before = asLesson(occ);
  const next: Lesson = { ...before, ...patch };
  const moved = next.date !== before.date || next.start_time !== before.start_time;
  if (moved && !before.original_date) {
    next.original_date = before.date;
    next.original_start_time = before.start_time;
  }
  // Si vuelve a su fecha original deja de estar reprogramada
  if (next.original_date === next.date && next.original_start_time === next.start_time) {
    next.original_date = null;
    next.original_start_time = null;
    if (next.status === 'rescheduled') next.status = 'scheduled';
  } else if (moved && patch.status === undefined && (next.status === 'scheduled' || next.status === 'rescheduled')) {
    next.status = 'rescheduled';
  }
  const changes: Change[] = [{ table: 'lessons', row: next }];
  if (before.status === 'done' && next.status !== 'done') {
    changes.push(...releaseAllocations(db, next.id));
  } else if (next.status === 'done' && toCents(next.price) < toCents(lessonPaid(db, next.id))) {
    changes.push(...releaseAllocations(db, next.id, toCents(next.price)));
  }
  return changes;
}

export function setStatus(db: DB, occ: Occurrence | Lesson, status: LessonStatus): Change[] {
  return updateOccurrence(db, occ, { status });
}

/** Borra una sesión. Lo que ya se hubiera cobrado de ella queda como saldo a favor del alumno. */
export function deleteOccurrence(db: DB, occ: Occurrence | Lesson): Change[] {
  const l = asLesson(occ);
  return [{ table: 'lessons', row: { ...l, deleted_at: nowISO() } }, ...releaseAllocations(db, l.id)];
}

export interface LessonInput {
  student_id: string;
  date: ISODate;
  start_time: string;
  duration_min: number;
  subject: string;
  price: number;
  notes: string;
  repeatWeekly: boolean;
}

export function createLesson(input: LessonInput): Change[] {
  if (input.repeatWeekly) {
    const s: Series = {
      id: uuid(),
      student_id: input.student_id,
      weekday: weekday(input.date),
      start_time: input.start_time,
      duration_min: input.duration_min,
      subject: input.subject,
      price: input.price,
      start_date: input.date,
      end_date: null,
    };
    const changes: Change[] = [{ table: 'series', row: s }];
    if (input.notes) {
      changes.push({ table: 'lessons', row: { ...asLesson(virtualFromSeries(s, input.date)), notes: input.notes } });
    }
    return changes;
  }
  return [{
    table: 'lessons',
    row: {
      id: uuid(),
      student_id: input.student_id,
      series_id: null,
      series_date: null,
      date: input.date,
      start_time: input.start_time,
      duration_min: input.duration_min,
      subject: input.subject,
      price: input.price,
      status: 'scheduled',
      original_date: null,
      original_start_time: null,
      notes: input.notes,
    },
  }];
}

export type SeriesPatch = Partial<Pick<Series, 'weekday' | 'start_time' | 'duration_min' | 'subject' | 'price'>>;

/**
 * Cambia una serie desde una fecha en adelante. Las sesiones anteriores no se tocan
 * (se conserva el historial). Las sesiones futuras ya guardadas se reasignan a la nueva
 * pauta, así nunca aparecen duplicadas.
 */
export function editSeriesFrom(db: DB, series: Series, fromDate: ISODate, patch: SeriesPatch): Change[] {
  const changes: Change[] = [];
  const split = fromDate > series.start_date;
  let target: Series;
  if (split) {
    changes.push({ table: 'series', row: { ...series, end_date: addDays(fromDate, -1) } });
    // La nueva pauta empieza el lunes de esa semana (la sesión antigua de esa semana ya queda excluida),
    // así si el día cambia a uno anterior, la clase de esta semana no se pierde.
    target = { ...series, ...patch, id: uuid(), start_date: weekStart(fromDate), created_at: undefined, updated_at: undefined };
  } else {
    target = { ...series, ...patch };
  }
  changes.push({ table: 'series', row: target });

  const future = Object.values(db.lessons).filter((l) => l.series_id === series.id && l.series_date && l.series_date >= fromDate);
  for (const l of future) {
    const newSeriesDate = addDays(weekStart(l.series_date!), target.weekday - 1);
    const row: Lesson = { ...l, series_id: target.id, series_date: newSeriesDate };
    if (!l.deleted_at && l.status === 'scheduled') {
      Object.assign(row, {
        date: newSeriesDate,
        start_time: target.start_time,
        duration_min: target.duration_min,
        subject: target.subject,
        price: target.price,
      });
    }
    changes.push({ table: 'lessons', row });
  }
  return changes;
}

/** Termina una serie: no habrá más sesiones desde fromDate (incluida). Las realizadas se conservan. */
export function endSeriesFrom(db: DB, series: Series, fromDate: ISODate): Change[] {
  const t = nowISO();
  const changes: Change[] = [];
  if (fromDate <= series.start_date) changes.push({ table: 'series', row: { ...series, deleted_at: t } });
  else changes.push({ table: 'series', row: { ...series, end_date: addDays(fromDate, -1) } });
  const paid = paidByLesson(db);
  for (const l of live(db, 'lessons')) {
    if (l.series_id === series.id && l.series_date && l.series_date >= fromDate && l.status !== 'done' && !paid.get(l.id)) {
      changes.push({ table: 'lessons', row: { ...l, deleted_at: t } });
    }
  }
  return changes;
}

// ---------------------------------------------------------------------------
// Alumnos
// ---------------------------------------------------------------------------

export const STUDENT_COLORS = ['#5b7cfa', '#e0795b', '#3aa68d', '#b46ad9', '#d9a43a', '#4fa3d1', '#d15f8a', '#7a8b3d'];

export function studentHasMoney(db: DB, studentId: string): boolean {
  return live(db, 'payments').some((p) => p.student_id === studentId) ||
    live(db, 'lessons').some((l) => l.student_id === studentId && l.status === 'done');
}

/** Archivar: deja de aparecer y se terminan sus clases fijas, pero se conserva todo su historial. */
export function archiveStudent(db: DB, st: Student, from: ISODate): Change[] {
  const changes: Change[] = [{ table: 'students', row: { ...st, archived: true } }];
  for (const s of live(db, 'series')) if (s.student_id === st.id && (!s.end_date || s.end_date >= from)) changes.push(...endSeriesFrom(db, s, from));
  return changes;
}

/** Borrar del todo (solo se permite si no tiene clases realizadas ni pagos). */
export function deleteStudent(db: DB, st: Student): Change[] {
  const t = nowISO();
  const changes: Change[] = [{ table: 'students', row: { ...st, deleted_at: t } }];
  for (const s of live(db, 'series')) if (s.student_id === st.id) changes.push({ table: 'series', row: { ...s, deleted_at: t } });
  for (const l of live(db, 'lessons')) if (l.student_id === st.id) changes.push({ table: 'lessons', row: { ...l, deleted_at: t } });
  return changes;
}

// ---------------------------------------------------------------------------
// Ingresos
// ---------------------------------------------------------------------------

export interface MonthStats {
  received: number; // dinero realmente recibido (por fecha de pago)
  generated: number; // valor de las clases realizadas ese mes (por fecha de clase)
  doneCount: number;
  payments: Payment[];
  byStudent: { student_id: string; received: number; generated: number; classes: number }[];
}

export function monthStats(db: DB, month: string): MonthStats {
  const payments = live(db, 'payments').filter((p) => monthKey(p.paid_on) === month)
    .sort((a, b) => b.paid_on.localeCompare(a.paid_on));
  const done = live(db, 'lessons').filter((l) => l.status === 'done' && monthKey(l.date) === month);
  const map = new Map<string, { received: number; generated: number; classes: number }>();
  const get = (id: string) => map.get(id) ?? (map.set(id, { received: 0, generated: 0, classes: 0 }), map.get(id)!);
  for (const p of payments) get(p.student_id).received += toCents(p.amount);
  for (const l of done) { const e = get(l.student_id); e.generated += toCents(l.price); e.classes++; }
  return {
    received: fromCents(payments.reduce((s, p) => s + toCents(p.amount), 0)),
    generated: fromCents(done.reduce((s, l) => s + toCents(l.price), 0)),
    doneCount: done.length,
    payments,
    byStudent: [...map.entries()]
      .map(([student_id, e]) => ({ student_id, received: fromCents(e.received), generated: fromCents(e.generated), classes: e.classes }))
      .sort((a, b) => b.received - a.received || b.generated - a.generated),
  };
}

export function monthlyTrend(db: DB, lastMonth: string, count: number) {
  const out: { month: string; received: number; generated: number }[] = [];
  const payments = live(db, 'payments');
  const done = live(db, 'lessons').filter((l) => l.status === 'done');
  for (let i = count - 1; i >= 0; i--) {
    const m = addMonths(lastMonth, -i);
    out.push({
      month: m,
      received: fromCents(payments.filter((p) => monthKey(p.paid_on) === m).reduce((s, p) => s + toCents(p.amount), 0)),
      generated: fromCents(done.filter((l) => monthKey(l.date) === m).reduce((s, l) => s + toCents(l.price), 0)),
    });
  }
  return out;
}

export function emptyDB(): DB {
  return { students: {}, series: {}, lessons: {}, payments: {}, payment_allocations: {} };
}
