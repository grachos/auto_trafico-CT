/**
 * Fechas y horas que ve el usuario: siempre en hora de Colombia (America/Bogota, UTC−5).
 * El servidor (Vercel) y MySQL trabajan en UTC; formatear sin zona horaria muestra la hora 5 h adelantada.
 */
export const ZONA_HORARIA = 'America/Bogota';

/** «14:05:09» en hora de Colombia. */
export function horaCO(d: Date | string | number = new Date()): string {
  const f = d instanceof Date ? d : new Date(d);
  if (isNaN(f.getTime())) return '';
  return f.toLocaleTimeString('es-CO', { timeZone: ZONA_HORARIA, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

/** «03/12/2026 14:05» en hora de Colombia. */
export function fechaHoraCO(d: Date | string | number = new Date()): string {
  const f = d instanceof Date ? d : new Date(d);
  if (isNaN(f.getTime())) return '';
  return f.toLocaleString('es-CO', {
    timeZone: ZONA_HORARIA,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).replace(',', '');
}

/** Fecha «2026-12-03» en Colombia (para nombres de archivo). */
export function fechaArchivoCO(d: Date = new Date()): string {
  return new Date(d.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}

/** Expresión SQL que pasa una columna TIMESTAMP/NOW() a hora de Colombia, sea cual sea la zona de MySQL. */
export const sqlHoraCO = (columna: string) => `CONVERT_TZ(${columna}, @@session.time_zone, '-05:00')`;
