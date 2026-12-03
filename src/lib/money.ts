// Los importes se calculan en céntimos enteros para evitar errores de redondeo.

export const toCents = (n: number) => Math.round(Number(n) * 100);
export const fromCents = (c: number) => c / 100;

const fmt = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const fmtShort = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0 });

/** 1.234,50 € */
export function euro(n: number): string {
  return fmt.format(n);
}

/** Sin decimales cuando el importe es entero: 15 € / 12,50 € */
export function euroCompact(n: number): string {
  return toCents(n) % 100 === 0 ? fmtShort.format(n) : fmt.format(n);
}

/** Admite "12,5", "12.50", "12 €" */
export function parseEuro(s: string): number {
  let t = s.replace(/[€\s]/g, '');
  // "1.234,50" → miles con punto y decimales con coma
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return t !== '' && Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
