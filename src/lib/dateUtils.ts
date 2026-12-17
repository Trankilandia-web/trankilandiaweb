/**
 * TRANKILANDIA GYM · UTILIDADES DE FECHA LOCAL (ZONA HORARIA PERÚ UTC-5)
 * ==============================================================================
 * Garantiza que todos los cálculos de vigencia, vencimientos diarios, asistencias
 * y registros operen estrictamente en la zona horaria oficial 'America/Lima' (UTC-5).
 * Resuelve el bug donde después de las 19:00 horas (medianoche UTC) se restaba 1 día
 * de vigencia a los socios.
 * ==============================================================================
 */

/**
 * Retorna la fecha local en Perú en formato estándar 'YYYY-MM-DD'.
 */
export function getLocalPeruDateString(date: Date = new Date()): string {
  // Formateador estricto IANA con zona horaria de Perú
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

/**
 * Calcula la diferencia en días enteros entre una fecha objetivo y la fecha actual en Perú.
 * Retorna un número positivo si la fecha está en el futuro, 0 si vence hoy, y negativo si ya venció.
 */
export function calculateDaysRemaining(targetDateStr: string, baseDateStr?: string): number {
  if (!targetDateStr) return 0;

  // Extraer partes YYYY-MM-DD limpias
  const cleanTarget = targetDateStr.slice(0, 10);
  const cleanBase = baseDateStr ? baseDateStr.slice(0, 10) : getLocalPeruDateString();

  const [tY, tM, tD] = cleanTarget.split('-').map(Number);
  const [bY, bM, bD] = cleanBase.split('-').map(Number);

  if (!tY || !tM || !tD || !bY || !bM || !bD) return 0;

  // Comparación en UTC para evitar anomalías por cambios de horario de verano
  const targetUtc = Date.UTC(tY, tM - 1, tD);
  const baseUtc = Date.UTC(bY, bM - 1, bD);

  return Math.round((targetUtc - baseUtc) / (1000 * 60 * 60 * 24));
}

/**
 * Añade una cantidad de días a una fecha base (por defecto hoy en Perú) y retorna 'YYYY-MM-DD'.
 */
export function addDaysToLocalPeruDate(days: number, baseDateStr?: string): string {
  const base = baseDateStr ? baseDateStr.slice(0, 10) : getLocalPeruDateString();
  const [y, m, d] = base.split('-').map(Number);
  const dateObj = new Date(Date.UTC(y, m - 1, d + days));
  const newYear = dateObj.getUTCFullYear();
  const newMonth = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const newDay = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${newYear}-${newMonth}-${newDay}`;
}

/**
 * Suma meses a una fecha base en Perú ('YYYY-MM-DD') sin desbordar fin de mes
 * (ej: 2026-01-31 + 1 mes = 2026-02-28). Si months === 0, retorna la fecha base.
 */
export function addMonthsToPeruDate(baseISO: string, months: number): string {
  const cleanBase = baseISO ? baseISO.slice(0, 10) : getLocalPeruDateString();
  const [y, m, d] = cleanBase.split('-').map(Number);
  if (!y || !m || !d) return getLocalPeruDateString();
  if (months === 0) return cleanBase;

  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(d, daysInTargetMonth);

  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

/**
 * Inicio del día en hora de Perú (UTC-5) para consultas sobre timestamps en Supabase.
 */
export function peruDayStartUTC(dateISO: string): string {
  const clean = (dateISO || getLocalPeruDateString()).slice(0, 10);
  return `${clean}T00:00:00-05:00`;
}

/**
 * Fin del día en hora de Perú (UTC-5) para consultas sobre timestamps en Supabase.
 */
export function peruDayEndUTC(dateISO: string): string {
  const clean = (dateISO || getLocalPeruDateString()).slice(0, 10);
  return `${clean}T23:59:59.999-05:00`;
}
