import { describe, expect, it } from 'vitest';
import {
  applyCredit, createLesson, deleteOccurrence, deletePayment, editSeriesFrom, emptyDB, endSeriesFrom, lessonMoney, monthStats,
  occurrencesInRange, paidByLesson, pendingLessons, registerPayment, setStatus, studentCredit, totalPending, updateOccurrence,
  type Change,
} from './domain';
import { addDays, fmtDate, weekStart } from './dates';
import { euro, parseEuro } from './money';
import type { DB, Student } from './types';

const applyTo = (db: DB, changes: Change[]) => {
  for (const c of changes) (db[c.table] as Record<string, unknown>)[c.row.id] = { ...c.row };
  return db;
};

function setup() {
  const db = emptyDB();
  const ana: Student = { id: 'ana', name: 'Ana', subjects: ['Mates'], price: 15, duration_min: 60, color: '#000', notes: '', archived: false };
  db.students.ana = ana;
  return db;
}

// Martes 1 de diciembre de 2026
const TUE = '2026-12-01';

describe('clases recurrentes', () => {
  it('genera una sesión por semana sin guardar filas', () => {
    const db = setup();
    applyTo(db, createLesson({ student_id: 'ana', date: TUE, start_time: '17:00', duration_min: 60, subject: 'Mates', price: 15, notes: '', repeatWeekly: true }));
    const occ = occurrencesInRange(db, '2026-11-30', '2026-12-27');
    expect(occ.map((o) => o.date)).toEqual(['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22']);
    expect(occ.every((o) => o.virtual)).toBe(true);
    expect(Object.keys(db.lessons)).toHaveLength(0);
  });

  it('marcar una sesión como realizada no la duplica y genera pendiente de cobro', () => {
    const db = setup();
    applyTo(db, createLesson({ student_id: 'ana', date: TUE, start_time: '17:00', duration_min: 60, subject: 'Mates', price: 15, notes: '', repeatWeekly: true }));
    const [first] = occurrencesInRange(db, TUE, TUE);
    applyTo(db, setStatus(db, first, 'done'));
    const occ = occurrencesInRange(db, TUE, TUE);
    expect(occ).toHaveLength(1);
    expect(occ[0].status).toBe('done');
    expect(occ[0].virtual).toBe(false);
    expect(totalPending(db)).toBe(15);
  });

  it('el id de una sesión es el mismo en dos dispositivos (no se duplica offline)', () => {
    const a = setup(), b = setup();
    const ch = createLesson({ student_id: 'ana', date: TUE, start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: true });
    applyTo(a, ch); applyTo(b, ch);
    expect(occurrencesInRange(a, TUE, TUE)[0].id).toBe(occurrencesInRange(b, TUE, TUE)[0].id);
  });

  it('modificar "esta y las siguientes" no duplica ni toca las pasadas', () => {
    const db = setup();
    applyTo(db, createLesson({ student_id: 'ana', date: TUE, start_time: '17:00', duration_min: 60, subject: 'Mates', price: 15, notes: '', repeatWeekly: true }));
    // sesión del 1/12 realizada; la del 15/12 guardada con una nota
    applyTo(db, setStatus(db, occurrencesInRange(db, TUE, TUE)[0], 'done'));
    const dec15 = occurrencesInRange(db, '2026-12-15', '2026-12-15')[0];
    applyTo(db, updateOccurrence(db, dec15, { notes: 'examen' }));
    // desde el 8/12 pasa a jueves 18:00 y 20 €
    const series = Object.values(db.series)[0];
    applyTo(db, editSeriesFrom(db, series, '2026-12-08', { weekday: 4, start_time: '18:00', price: 20 }));
    const occ = occurrencesInRange(db, '2026-11-30', '2026-12-27');
    expect(occ.map((o) => `${o.date} ${o.start_time} ${o.price}`)).toEqual([
      '2026-12-01 17:00 15', // realizada, intacta
      '2026-12-10 18:00 20',
      '2026-12-17 18:00 20', // la que tenía nota: movida, sin duplicado
      '2026-12-24 18:00 20',
    ]);
    expect(occ.find((o) => o.date === '2026-12-17')!.notes).toBe('examen');
  });

  it('terminar una serie conserva las realizadas', () => {
    const db = setup();
    applyTo(db, createLesson({ student_id: 'ana', date: TUE, start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: true }));
    applyTo(db, setStatus(db, occurrencesInRange(db, TUE, TUE)[0], 'done'));
    applyTo(db, endSeriesFrom(db, Object.values(db.series)[0], '2026-12-08'));
    const occ = occurrencesInRange(db, '2026-11-30', '2027-01-31');
    expect(occ).toHaveLength(1);
    expect(occ[0].status).toBe('done');
  });

  it('borrar una sesión de serie no hace que reaparezca', () => {
    const db = setup();
    applyTo(db, createLesson({ student_id: 'ana', date: TUE, start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: true }));
    applyTo(db, deleteOccurrence(db, occurrencesInRange(db, TUE, TUE)[0]));
    expect(occurrencesInRange(db, TUE, TUE)).toHaveLength(0);
    expect(occurrencesInRange(db, '2026-12-08', '2026-12-08')).toHaveLength(1);
  });
});

describe('reprogramar y cancelar', () => {
  it('cambiar de fecha conserva la fecha original', () => {
    const db = setup();
    applyTo(db, createLesson({ student_id: 'ana', date: TUE, start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: false }));
    const l = Object.values(db.lessons)[0];
    applyTo(db, updateOccurrence(db, l, { date: '2026-12-03', start_time: '18:30' }));
    const moved = db.lessons[l.id];
    expect(moved.status).toBe('rescheduled');
    expect(moved.original_date).toBe(TUE);
    expect(moved.original_start_time).toBe('17:00');
    // se mueve otra vez: la original sigue siendo la primera
    applyTo(db, updateOccurrence(db, moved, { date: '2026-12-04' }));
    expect(db.lessons[l.id].original_date).toBe(TUE);
    // una reprogramada se puede marcar como realizada
    applyTo(db, setStatus(db, db.lessons[l.id], 'done'));
    expect(db.lessons[l.id].status).toBe('done');
  });

  it('una clase cancelada no cuenta como realizada ni genera cobro', () => {
    const db = setup();
    applyTo(db, createLesson({ student_id: 'ana', date: TUE, start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: false }));
    applyTo(db, setStatus(db, Object.values(db.lessons)[0], 'cancelled'));
    expect(totalPending(db)).toBe(0);
    expect(monthStats(db, '2026-12').doneCount).toBe(0);
    expect(monthStats(db, '2026-12').generated).toBe(0);
  });
});

function threeDone(db: DB) {
  for (const d of ['2026-11-03', '2026-11-10', '2026-11-17']) {
    applyTo(db, createLesson({ student_id: 'ana', date: d, start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: false }));
  }
  for (const l of Object.values(db.lessons)) applyTo(db, setStatus(db, l, 'done'));
  return Object.values(db.lessons).map((l) => l.id);
}

describe('pagos', () => {
  it('un Bizum de 45 € cubre tres clases de 15 €', () => {
    const db = setup();
    const ids = threeDone(db);
    expect(totalPending(db)).toBe(45);
    const { changes, leftover } = registerPayment(db, { student_id: 'ana', amount: 45, paid_on: '2026-11-24', method: 'bizum', notes: '', lessonIds: ids });
    applyTo(db, changes);
    expect(leftover).toBe(0);
    expect(totalPending(db)).toBe(0);
    expect(pendingLessons(db)).toHaveLength(0);
    const paid = paidByLesson(db);
    for (const id of ids) expect(lessonMoney(db.lessons[id], paid).state).toBe('paid');
  });

  it('pago parcial: se reparte de la más antigua a la más reciente', () => {
    const db = setup();
    const ids = threeDone(db);
    applyTo(db, registerPayment(db, { student_id: 'ana', amount: 20, paid_on: '2026-11-24', method: 'cash', notes: '', lessonIds: ids }).changes);
    const paid = paidByLesson(db);
    const states = Object.values(db.lessons).sort((a, b) => a.date.localeCompare(b.date)).map((l) => lessonMoney(l, paid));
    expect(states.map((s) => s.state)).toEqual(['paid', 'partial', 'unpaid']);
    expect(states[1].due).toBe(10);
    expect(totalPending(db)).toBe(25);
    expect(pendingLessons(db)[0].date).toBe('2026-11-10'); // ordenadas por antigüedad
  });

  it('el dinero sobrante queda como saldo a favor y se puede aplicar', () => {
    const db = setup();
    const ids = threeDone(db);
    const r = registerPayment(db, { student_id: 'ana', amount: 20, paid_on: '2026-11-24', method: 'bizum', notes: '', lessonIds: [ids[0]] });
    expect(r.leftover).toBe(5);
    applyTo(db, r.changes);
    expect(studentCredit(db, 'ana')).toBe(5);
    applyTo(db, applyCredit(db, 'ana'));
    expect(studentCredit(db, 'ana')).toBe(0);
    expect(totalPending(db)).toBe(25);
  });

  it('borrar una clase pagada no borra el pago: pasa a saldo a favor', () => {
    const db = setup();
    const ids = threeDone(db);
    applyTo(db, registerPayment(db, { student_id: 'ana', amount: 45, paid_on: '2026-11-24', method: 'bizum', notes: '', lessonIds: ids }).changes);
    applyTo(db, deleteOccurrence(db, db.lessons[ids[0]]));
    expect(Object.values(db.payments).filter((p) => !p.deleted_at)).toHaveLength(1);
    expect(studentCredit(db, 'ana')).toBe(15);
    expect(monthStats(db, '2026-11').received).toBe(45);
  });

  it('cancelar una clase ya pagada libera el dinero como saldo a favor', () => {
    const db = setup();
    const ids = threeDone(db);
    applyTo(db, registerPayment(db, { student_id: 'ana', amount: 15, paid_on: '2026-11-24', method: 'bizum', notes: '', lessonIds: [ids[0]] }).changes);
    applyTo(db, setStatus(db, db.lessons[ids[0]], 'cancelled'));
    expect(studentCredit(db, 'ana')).toBe(15);
  });

  it('bajar el precio por debajo de lo cobrado deja el exceso como saldo', () => {
    const db = setup();
    const ids = threeDone(db);
    applyTo(db, registerPayment(db, { student_id: 'ana', amount: 15, paid_on: '2026-11-24', method: 'bizum', notes: '', lessonIds: [ids[0]] }).changes);
    applyTo(db, updateOccurrence(db, db.lessons[ids[0]], { price: 10 }));
    expect(studentCredit(db, 'ana')).toBe(5);
    expect(lessonMoney(db.lessons[ids[0]], paidByLesson(db)).state).toBe('paid');
  });

  it('eliminar un pago devuelve las clases a pendientes', () => {
    const db = setup();
    const ids = threeDone(db);
    const { changes } = registerPayment(db, { student_id: 'ana', amount: 45, paid_on: '2026-11-24', method: 'bizum', notes: '', lessonIds: ids });
    applyTo(db, changes);
    applyTo(db, deletePayment(db, changes[0].row as never));
    expect(totalPending(db)).toBe(45);
  });

  it('céntimos sin errores de redondeo', () => {
    const db = setup();
    for (let i = 0; i < 3; i++) {
      applyTo(db, createLesson({ student_id: 'ana', date: addDays('2026-11-02', i), start_time: '17:00', duration_min: 60, subject: '', price: 0.1 + 0.2, notes: '', repeatWeekly: false }));
    }
    for (const l of Object.values(db.lessons)) applyTo(db, setStatus(db, l, 'done'));
    expect(totalPending(db)).toBe(0.9);
  });
});

describe('ingresos', () => {
  it('clase en noviembre pagada en diciembre: generado en nov, recibido en dic', () => {
    const db = setup();
    const ids = threeDone(db);
    applyTo(db, registerPayment(db, { student_id: 'ana', amount: 45, paid_on: '2026-12-02', method: 'bizum', notes: '', lessonIds: ids }).changes);
    const nov = monthStats(db, '2026-11');
    const dec = monthStats(db, '2026-12');
    expect(nov.generated).toBe(45);
    expect(nov.doneCount).toBe(3);
    expect(nov.received).toBe(0);
    expect(dec.received).toBe(45);
    expect(dec.generated).toBe(0);
    expect(dec.byStudent[0]).toMatchObject({ student_id: 'ana', received: 45 });
  });
});

describe('formatos', () => {
  it('fechas y euros en formato español', () => {
    expect(fmtDate('2026-12-03')).toBe('03/12/2026');
    expect(weekStart('2026-12-06')).toBe('2026-11-30');
    expect(euro(15)).toMatch(/^15,00\s€$/);
    expect(parseEuro('12,5')).toBe(12.5);
    expect(parseEuro('12.50')).toBe(12.5);
    expect(parseEuro('1.234,50 €')).toBe(1234.5);
    expect(parseEuro('abc')).toBeNaN();
  });
});
