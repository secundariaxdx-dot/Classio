import type { HHMM, ISODate } from './types';

// Todas las fechas se manejan como 'YYYY-MM-DD' en hora local, sin zonas horarias.

const pad = (n: number) => String(n).padStart(2, '0');

export function toISO(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromISO(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // mediodía: evita saltos por cambio de hora
}

export function today(): ISODate {
  return toISO(new Date());
}

export function addDays(s: ISODate, n: number): ISODate {
  const d = fromISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

/** 1 = lunes ... 7 = domingo */
export function weekday(s: ISODate): number {
  const w = fromISO(s).getDay();
  return w === 0 ? 7 : w;
}

/** Lunes de la semana de la fecha dada */
export function weekStart(s: ISODate): ISODate {
  return addDays(s, 1 - weekday(s));
}

export function weekDays(monday: ISODate): ISODate[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((fromISO(b).getTime() - fromISO(a).getTime()) / 86400000);
}

export function monthKey(s: ISODate): string {
  return s.slice(0, 7);
}

export function addMonths(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function toMinutes(t: HHMM): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(min: number): HHMM {
  const m = ((min % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

export function endTime(start: HHMM, duration: number): HHMM {
  return fromMinutes(toMinutes(start) + duration);
}

// ---------- Formato español ----------

const DAY_SHORT = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const DAY_LONG = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export const dayShort = (wd: number) => DAY_SHORT[wd - 1];
export const dayLong = (wd: number) => DAY_LONG[wd - 1];

/** 03/12/2026 */
export function fmtDate(s: ISODate): string {
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
}

/** 03/12 */
export function fmtDateShort(s: ISODate): string {
  const [, m, d] = s.split('-');
  return `${d}/${m}`;
}

/** jue 03/12 */
export function fmtDayDate(s: ISODate): string {
  return `${dayShort(weekday(s))} ${fmtDateShort(s)}`;
}

/** diciembre 2026 */
export function fmtMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function fmtMonthShort(key: string): string {
  const m = Number(key.split('-')[1]);
  return MONTHS_SHORT[m - 1];
}

/** "30 nov – 6 dic 2026" */
export function fmtWeekRange(monday: ISODate): string {
  const a = fromISO(monday);
  const b = fromISO(addDays(monday, 6));
  const left = a.getMonth() === b.getMonth() ? `${a.getDate()}` : `${a.getDate()} ${MONTHS_SHORT[a.getMonth()]}`;
  return `${left} – ${b.getDate()} ${MONTHS_SHORT[b.getMonth()]} ${b.getFullYear()}`;
}
