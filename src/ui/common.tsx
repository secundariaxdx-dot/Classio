import { useSyncExternalStore } from 'react';
import type { LessonMoney } from '../lib/domain';
import { euroCompact } from '../lib/money';
import { useStore } from '../lib/store';
import { STATUS_LABEL, type LessonStatus, type Occurrence, type PaymentMethod, type Student } from '../lib/types';

// ---------------------------------------------------------------------------
// Ventanas abiertas (una a la vez, accesibles desde cualquier pantalla)
// ---------------------------------------------------------------------------
export type Sheet =
  | { kind: 'lesson'; occ: Occurrence; edit?: boolean }
  | { kind: 'newLesson'; date?: string; time?: string; studentId?: string }
  | { kind: 'payment'; studentId?: string; lessonIds?: string[] }
  | { kind: 'student'; studentId?: string }
  | { kind: 'series'; studentId: string; seriesId?: string };

let sheet: Sheet | null = null;
const subs = new Set<() => void>();
export const openSheet = (s: Sheet | null) => { sheet = s; subs.forEach((f) => f()); };
export const closeSheet = () => openSheet(null);
export const useSheet = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => sheet);

// ---------------------------------------------------------------------------
export function useStudents() {
  return useStore((s) => s.db.students);
}

export function sortedStudents(map: Record<string, Student>, includeArchived = false) {
  return Object.values(map)
    .filter((s) => !s.deleted_at && (includeArchived || !s.archived))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export function Dot({ color }: { color?: string }) {
  return <span className="dot" style={{ background: color ?? 'var(--muted)' }} />;
}

/** Estado visual de una clase en el calendario/listas */
export type Visual = 'scheduled' | 'rescheduled' | 'cancelled' | 'due' | 'partial' | 'paid';
export function visualOf(status: LessonStatus, money?: LessonMoney): Visual {
  if (status !== 'done') return status;
  if (!money || money.state === 'unpaid') return 'due';
  return money.state === 'partial' ? 'partial' : 'paid';
}

export const VISUAL_LABEL: Record<Visual, string> = {
  scheduled: 'Programada',
  rescheduled: 'Reprogramada',
  cancelled: 'Cancelada',
  due: 'Pendiente de cobro',
  partial: 'Cobro parcial',
  paid: 'Cobrada',
};

export function StatusPill({ status, money }: { status: LessonStatus; money?: LessonMoney }) {
  const v = visualOf(status, money);
  const text = status === 'done'
    ? (v === 'paid' ? 'Realizada · cobrada' : v === 'partial' ? `Realizada · faltan ${euroCompact(money!.due)}` : 'Realizada · sin cobrar')
    : STATUS_LABEL[status];
  return <span className={`pill v-${v}`}>{text}</span>;
}

export const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'bizum', label: 'Bizum' },
  { value: 'cash', label: 'Efectivo' },
  { value: 'transfer', label: 'Transferencia' },
  { value: 'other', label: 'Otro' },
];

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}
