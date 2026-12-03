/**
 * Simula dos dispositivos (móvil y ordenador) conectados a un "Supabase" en memoria
 * para comprobar la sincronización, el modo sin conexión y que no se duplica nada.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown> & { id: string; updated_at?: string };
const server = {
  tables: {} as Record<string, Map<string, Row>>,
  clock: 0,
  online: true,
  listeners: [] as { table: string; cb: (p: { new: Row }) => void }[],
  reset() { this.tables = {}; this.clock = 0; this.online = true; this.listeners = []; },
};
const ts = () => new Date(Date.UTC(2026, 0, 1) + ++server.clock).toISOString();

function query(table: string) {
  let gt: string | undefined;
  let limit = Infinity;
  const q = {
    select: () => q,
    order: () => q,
    limit: (n: number) => { limit = n; return q; },
    gt: (_c: string, v: string) => { gt = v; return q; },
    then(res: (v: unknown) => void) {
      if (!server.online) return res({ data: null, error: { message: 'Failed to fetch' } });
      const rows = [...(server.tables[table]?.values() ?? [])]
        .filter((r) => !gt || r.updated_at! > gt)
        .sort((a, b) => a.updated_at!.localeCompare(b.updated_at!))
        .slice(0, limit);
      res({ data: rows.map((r) => ({ ...r })), error: null });
    },
    upsert(rows: Row[]) {
      return {
        select: () => ({
          then(res: (v: unknown) => void) {
            if (!server.online) return res({ data: null, error: { message: 'Failed to fetch' } });
            const t = (server.tables[table] ??= new Map());
            const out = rows.map((r) => {
              const row = { ...t.get(r.id), ...r, updated_at: ts() };
              t.set(r.id, row);
              server.listeners.filter((l) => l.table === table).forEach((l) => l.cb({ new: { ...row } }));
              return { id: row.id, updated_at: row.updated_at };
            });
            res({ data: out, error: null });
          },
        }),
      };
    },
  };
  return q;
}

const fakeClient = {
  from: (t: string) => query(t),
  auth: {
    getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'yo@ejemplo.es' } } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  },
  channel() {
    const ch = {
      on: (_e: string, f: { table: string }, cb: (p: { new: Row }) => void) => { server.listeners.push({ table: f.table, cb }); return ch; },
      subscribe: (cb: (s: string) => void) => { cb('SUBSCRIBED'); return ch; },
    };
    return ch;
  },
  removeChannel: async () => {},
};

vi.mock('./supabase', () => ({ supabase: fakeClient }));
vi.mock('idb-keyval', () => {
  return {
    createStore: () => new Map(), // cada "dispositivo" tiene su propio almacenamiento
    get: async (k: string, s: Map<string, unknown>) => structuredClone(s.get(k)),
    set: async (k: string, v: unknown, s: Map<string, unknown>) => { s.set(k, structuredClone(v)); },
    del: async (k: string, s: Map<string, unknown>) => { s.delete(k); },
  };
});
vi.stubGlobal('navigator', { onLine: true });

async function device() {
  vi.resetModules();
  const store = await import('./store');
  const domain = await import('./domain');
  await store.start();
  await flushAll();
  return { ...store, ...domain };
}
const flushAll = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => server.reset());

describe('sincronización entre dispositivos', () => {
  it('lo que creo en el móvil aparece en el ordenador al instante', async () => {
    const movil = await device();
    const pc = await device();
    movil.apply([{ table: 'students', row: { id: 's1', name: 'Ana', subjects: [], price: 15, duration_min: 60, color: '#000', notes: '', archived: false } }]);
    movil.apply(movil.createLesson({ student_id: 's1', date: '2026-12-01', start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: true }));
    await flushAll();
    expect(movil.getState().pending).toBe(0);
    expect(pc.getState().db.students.s1?.name).toBe('Ana');
    expect(pc.occurrencesInRange(pc.getState().db, '2026-12-01', '2026-12-31')).toHaveLength(5);
  });

  it('sin conexión: guarda en local, envía al volver y el otro lo recibe', async () => {
    const movil = await device();
    const pc = await device();
    movil.apply([{ table: 'students', row: { id: 's1', name: 'Ana', subjects: [], price: 15, duration_min: 60, color: '#000', notes: '', archived: false } }]);
    await flushAll();
    server.online = false;
    movil.apply([{ table: 'students', row: { ...movil.getState().db.students.s1, name: 'Ana María' } }]);
    await flushAll();
    expect(movil.getState().pending).toBe(1);
    expect(movil.getState().db.students.s1.name).toBe('Ana María'); // visible en local
    expect(pc.getState().db.students.s1.name).toBe('Ana');
    server.online = true;
    await movil.sync();
    await flushAll();
    expect(movil.getState().pending).toBe(0);
    expect(pc.getState().db.students.s1.name).toBe('Ana María');
  });

  it('dos dispositivos marcan la misma clase recurrente offline: no se duplica', async () => {
    const movil = await device();
    const pc = await device();
    movil.apply([{ table: 'students', row: { id: 's1', name: 'Ana', subjects: [], price: 15, duration_min: 60, color: '#000', notes: '', archived: false } }]);
    movil.apply(movil.createLesson({ student_id: 's1', date: '2026-12-01', start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: true }));
    await flushAll();
    server.online = false;
    const occM = movil.occurrencesInRange(movil.getState().db, '2026-12-01', '2026-12-01')[0];
    const occP = pc.occurrencesInRange(pc.getState().db, '2026-12-01', '2026-12-01')[0];
    movil.apply(movil.setStatus(movil.getState().db, occM, 'done'));
    pc.apply(pc.updateOccurrence(pc.getState().db, occP, { notes: 'repasar fracciones' }));
    server.online = true;
    await movil.sync();
    await pc.sync();
    await movil.sync();
    await flushAll();
    expect(server.tables.lessons.size).toBe(1);
    for (const d of [movil, pc]) {
      expect(d.occurrencesInRange(d.getState().db, '2026-12-01', '2026-12-01')).toHaveLength(1);
    }
  });

  it('un pago registrado en el ordenador deja la clase cobrada en el móvil', async () => {
    const movil = await device();
    const pc = await device();
    movil.apply([{ table: 'students', row: { id: 's1', name: 'Ana', subjects: [], price: 15, duration_min: 60, color: '#000', notes: '', archived: false } }]);
    movil.apply(movil.createLesson({ student_id: 's1', date: '2026-12-01', start_time: '17:00', duration_min: 60, subject: '', price: 15, notes: '', repeatWeekly: false }));
    const lesson = Object.values(movil.getState().db.lessons)[0];
    movil.apply(movil.setStatus(movil.getState().db, lesson, 'done'));
    await flushAll();
    expect(pc.totalPending(pc.getState().db)).toBe(15);
    pc.apply(pc.registerPayment(pc.getState().db, { student_id: 's1', amount: 15, paid_on: '2026-12-08', method: 'bizum', notes: '', lessonIds: [lesson.id] }).changes);
    await flushAll();
    expect(movil.totalPending(movil.getState().db)).toBe(0);
  });

  it('un dispositivo nuevo descarga todos los datos al iniciar sesión', async () => {
    const movil = await device();
    movil.apply([{ table: 'students', row: { id: 's1', name: 'Ana', subjects: [], price: 15, duration_min: 60, color: '#000', notes: '', archived: false } }]);
    await flushAll();
    const pc = await device();
    expect(pc.getState().db.students.s1).toBeTruthy();
  });
});
