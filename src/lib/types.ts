export type ISODate = string; // 'YYYY-MM-DD'
export type HHMM = string; // 'HH:MM'

interface Base {
  id: string;
  user_id?: string;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}

export interface Student extends Base {
  name: string;
  subjects: string[];
  price: number;
  duration_min: number;
  color: string;
  notes: string;
  archived: boolean;
}

/** Clase recurrente semanal. weekday: 1 = lunes ... 7 = domingo */
export interface Series extends Base {
  student_id: string;
  weekday: number;
  start_time: HHMM;
  duration_min: number;
  subject: string;
  price: number;
  start_date: ISODate;
  end_date: ISODate | null;
}

export type LessonStatus = 'scheduled' | 'done' | 'cancelled' | 'rescheduled';

export interface Lesson extends Base {
  student_id: string;
  series_id: string | null;
  series_date: ISODate | null;
  date: ISODate;
  start_time: HHMM;
  duration_min: number;
  subject: string;
  price: number;
  status: LessonStatus;
  original_date: ISODate | null;
  original_start_time: HHMM | null;
  notes: string;
}

export type PaymentMethod = 'bizum' | 'cash' | 'transfer' | 'other';

export interface Payment extends Base {
  student_id: string;
  amount: number;
  paid_on: ISODate;
  method: PaymentMethod;
  notes: string;
}

export interface Allocation extends Base {
  payment_id: string;
  lesson_id: string;
  amount: number;
}

export interface Tables {
  students: Student;
  series: Series;
  lessons: Lesson;
  payments: Payment;
  payment_allocations: Allocation;
}
export type TableName = keyof Tables;
export const TABLES: TableName[] = ['students', 'series', 'lessons', 'payments', 'payment_allocations'];

export type DB = { [K in TableName]: Record<string, Tables[K]> };

/** Una sesión que se muestra en el calendario: real (guardada) o virtual (calculada de una serie). */
export interface Occurrence extends Lesson {
  virtual: boolean;
}

export type PayState = 'unpaid' | 'partial' | 'paid';

export const STATUS_LABEL: Record<LessonStatus, string> = {
  scheduled: 'Programada',
  done: 'Realizada',
  cancelled: 'Cancelada',
  rescheduled: 'Reprogramada',
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  bizum: 'Bizum',
  cash: 'Efectivo',
  transfer: 'Transferencia',
  other: 'Otro',
};
