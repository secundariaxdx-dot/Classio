import { createStore, del, get, set } from 'idb-keyval';
import { useSyncExternalStore } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { emptyDB, type Change } from './domain';
import { supabase } from './supabase';
import { TABLES, type DB, type TableName } from './types';

/*
 * Estrategia "local primero":
 *  1. Todos los datos se guardan en IndexedDB → la app abre y funciona sin conexión.
 *  2. Cada cambio se aplica al instante en local y se apunta en una cola (outbox).
 *  3. La cola se envía a Supabase en orden en cuanto hay conexión (upsert por id → idempotente:
 *     reenviar un cambio nunca duplica nada).
 *  4. Se descargan los cambios de otros dispositivos de forma incremental (updated_at > cursor)
 *     y además se reciben al momento por Realtime.
 *  5. Conflictos: gana la última escritura. Mientras un cambio local está pendiente de enviar,
 *     la versión local tiene prioridad sobre la remota.
 *  Los borrados son lógicos (deleted_at) para que también se sincronicen.
 */

export interface State {
  ready: boolean;
  mode: 'cloud' | 'local';
  userId: string | null;
  email: string | null;
  db: DB;
  online: boolean;
  syncing: boolean;
  pending: number;
  lastSync: number | null;
  error: string | null;
}

type OutboxItem = { table: TableName; id: string };

const idb = createStore('classio', 'kv');
let state: State = {
  ready: false,
  mode: supabase ? 'cloud' : 'local',
  userId: null,
  email: null,
  db: emptyDB(),
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  syncing: false,
  pending: 0,
  lastSync: null,
  error: null,
};
let outbox: OutboxItem[] = [];
let cursors: Partial<Record<TableName, string>> = {};
const listeners = new Set<() => void>();
let channel: RealtimeChannel | null = null;
let flushing = false;
let pulling = false;

function emit(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => sel(state),
  );
}
export const getState = () => state;

// ---------------------------------------------------------------------------
// Persistencia local
// ---------------------------------------------------------------------------
const k = (name: string) => `${name}:${state.userId}`;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** Guarda ya (cambios hechos por ti: no deben perderse aunque cierres la app al instante). */
function persistNow() {
  clearTimeout(saveTimer);
  if (!state.userId) return;
  void set(k('db'), state.db, idb);
  void set(k('outbox'), outbox, idb);
  void set(k('cursors'), cursors, idb);
}
/** Guarda en breve (agrupa muchos cambios llegados de la nube). */
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void set(k('db'), state.db, idb);
    void set(k('outbox'), outbox, idb);
    void set(k('cursors'), cursors, idb);
  }, 150);
}
// Guarda inmediatamente al ocultar la app (cerrar pestaña, cambiar de app en el móvil)
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistNow();
    else if (document.visibilityState === 'visible') {
      void sync();
    }
  });
  window.addEventListener('online', () => { emit({ online: true }); void sync(); });
  window.addEventListener('offline', () => emit({ online: false }));
}

async function loadUser(userId: string, email: string | null) {
  state = { ...state, userId, email };
  const [db, ob, cur] = await Promise.all([
    get<DB>(k('db'), idb), get<OutboxItem[]>(k('outbox'), idb), get<typeof cursors>(k('cursors'), idb),
  ]);
  outbox = ob ?? [];
  cursors = cur ?? {};
  emit({ db: { ...emptyDB(), ...(db ?? {}) }, ready: true, pending: outbox.length });
}

// ---------------------------------------------------------------------------
// Cambios locales
// ---------------------------------------------------------------------------

/** Aplica cambios en local al instante y los pone en cola para la nube. */
export function apply(changes: Change[]) {
  if (!changes.length) return;
  const db = { ...state.db };
  const touched = new Set<TableName>();
  for (const c of changes) {
    if (!touched.has(c.table)) { (db as Record<string, unknown>)[c.table] = { ...db[c.table] }; touched.add(c.table); }
    const row = { ...c.row, user_id: state.userId ?? undefined };
    (db[c.table] as Record<string, unknown>)[row.id] = row;
    if (state.mode === 'cloud' && !outbox.some((o) => o.table === c.table && o.id === row.id)) {
      outbox.push({ table: c.table, id: row.id });
    }
  }
  emit({ db, pending: outbox.length });
  persistNow();
  void flush();
}

// ---------------------------------------------------------------------------
// Sincronización
// ---------------------------------------------------------------------------
const isNetworkError = (e: unknown) => {
  const msg = String((e as { message?: string })?.message ?? e);
  return !navigator.onLine || /fetch|network|Failed to|Load failed|timeout/i.test(msg);
};

function clean(row: Record<string, unknown>) {
  // created_at y updated_at los gestiona el servidor
  const { updated_at: _u, created_at: _c, ...rest } = row;
  return { deleted_at: null, ...rest };
}

async function flush() {
  if (!supabase || state.mode !== 'cloud' || flushing || !outbox.length || !state.userId) return;
  flushing = true;
  emit({ syncing: true });
  try {
    while (outbox.length) {
      // Agrupa elementos consecutivos de la misma tabla (respeta el orden → claves foráneas OK)
      const table = outbox[0].table;
      let n = 0;
      while (n < outbox.length && n < 200 && outbox[n].table === table) n++;
      const batch = outbox.slice(0, n);
      const sent = batch.map((o) => state.db[table][o.id]).filter(Boolean);
      const { data, error } = await supabase.from(table).upsert(sent.map((r) => clean(r as never)), { defaultToNull: false }).select('id, updated_at');
      if (error) {
        if (isNetworkError(error)) throw error;
        // Error de datos (no de red): no bloqueamos la cola para siempre.
        console.error('Sync rechazado', table, error, sent);
        emit({ error: `No se pudo guardar un cambio en la nube (${error.message}).` });
        outbox.splice(0, n);
        continue;
      }
      // Quita de la cola solo lo enviado que no ha vuelto a cambiar mientras tanto
      const db = { ...state.db, [table]: { ...state.db[table] } } as DB;
      for (const r of data ?? []) {
        const local = state.db[table][r.id];
        const wasSent = sent.find((s) => s.id === r.id);
        if (local && local === wasSent) (db[table] as Record<string, unknown>)[r.id] = { ...local, updated_at: r.updated_at };
      }
      const stillSame = new Set(batch.filter((o) => state.db[table][o.id] === sent.find((s) => s.id === o.id)).map((o) => o.id));
      outbox = outbox.filter((o, i) => !(i < n && stillSame.has(o.id)));
      // Lo que cambió durante el envío sigue en la cola y se reenvía
      emit({ db, pending: outbox.length });
      persist();
    }
    emit({ lastSync: Date.now() });
  } catch (e) {
    if (!isNetworkError(e)) emit({ error: String((e as Error).message ?? e) });
  } finally {
    flushing = false;
    emit({ syncing: false });
  }
}

async function pull() {
  if (!supabase || state.mode !== 'cloud' || pulling || !state.userId) return;
  pulling = true;
  emit({ syncing: true });
  try {
    for (const table of TABLES) {
      for (;;) {
        let q = supabase.from(table).select('*').order('updated_at', { ascending: true }).limit(1000);
        if (cursors[table]) q = q.gt('updated_at', cursors[table]!);
        const { data, error } = await q;
        if (error) throw error;
        if (!data?.length) break;
        merge(table, data);
        cursors[table] = data[data.length - 1].updated_at;
        if (data.length < 1000) break;
      }
    }
    persist();
    emit({ lastSync: Date.now(), error: null });
  } catch (e) {
    if (!isNetworkError(e)) emit({ error: `Error al descargar datos: ${(e as Error).message ?? e}` });
  } finally {
    pulling = false;
    emit({ syncing: false });
  }
}

function merge(table: TableName, rows: Record<string, unknown>[]) {
  const pendingIds = new Set(outbox.filter((o) => o.table === table).map((o) => o.id));
  const t = { ...state.db[table] } as Record<string, unknown>;
  let changed = false;
  for (const r of rows) {
    const id = r.id as string;
    if (pendingIds.has(id)) continue; // el cambio local aún no enviado tiene prioridad
    const cur = t[id] as { updated_at?: string } | undefined;
    if (cur?.updated_at && (r.updated_at as string) < cur.updated_at) continue;
    t[id] = normalize(r);
    changed = true;
  }
  if (changed) emit({ db: { ...state.db, [table]: t } as DB });
}

/** Postgres devuelve numeric a veces como texto */
function normalize(r: Record<string, unknown>) {
  for (const f of ['price', 'amount']) if (typeof r[f] === 'string') r[f] = Number(r[f]);
  return r;
}

export async function sync() {
  if (state.mode !== 'cloud' || !state.userId) return;
  await flush();
  await pull();
}

function subscribeRealtime(userId: string) {
  if (!supabase) return;
  if (channel) void supabase.removeChannel(channel);
  let ch = supabase.channel(`classio-${userId}`);
  for (const table of TABLES) {
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `user_id=eq.${userId}` }, (p) => {
      if (p.new && (p.new as { id?: string }).id) { merge(table, [p.new as Record<string, unknown>]); persist(); }
    });
  }
  // Al (re)conectar hacemos una descarga completa por si se perdió algún evento
  channel = ch.subscribe((status) => { if (status === 'SUBSCRIBED') void pull(); });
}

// ---------------------------------------------------------------------------
// Sesión
// ---------------------------------------------------------------------------
let started = false;
export async function start() {
  if (started) return;
  started = true;
  if (!supabase) {
    await loadUser('local', null);
    return;
  }
  const { data } = await supabase.auth.getSession();
  if (data.session) await onSignedIn(data.session.user.id, data.session.user.email ?? null);
  else emit({ ready: true });
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' && session && session.user.id !== state.userId) void onSignedIn(session.user.id, session.user.email ?? null);
    if (event === 'SIGNED_OUT') { state = { ...state, userId: null, email: null, db: emptyDB() }; emit({}); }
  });
  setInterval(() => { if (navigator.onLine) void sync(); }, 60_000);
}

async function onSignedIn(userId: string, email: string | null) {
  await loadUser(userId, email);
  subscribeRealtime(userId);
  void sync();
}

export async function signIn(email: string, password: string) {
  if (!supabase) return;
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Correo o contraseña incorrectos' : error.message);
}

/** Cierra sesión. Si quedan cambios sin enviar devuelve false (no se cierra para no perderlos). */
export async function signOut(force = false): Promise<boolean> {
  if (!supabase) return true;
  if (outbox.length && !force) return false;
  const uid = state.userId;
  if (channel) await supabase.removeChannel(channel);
  channel = null;
  await supabase.auth.signOut();
  if (uid) await Promise.all(['db', 'outbox', 'cursors'].map((n) => del(`${n}:${uid}`, idb)));
  outbox = [];
  cursors = {};
  return true;
}

export const clearError = () => emit({ error: null });
