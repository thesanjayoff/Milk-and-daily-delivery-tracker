/**
 * Timezone-safe ISO date helpers (YYYY-MM-DD and YYYY-MM) operating purely on calendar parts.
 */

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidYearMonth(value: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(value)) return false;
  const m = Number(value.slice(5, 7));
  return m >= 1 && m <= 12;
}

export function todayIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentYearMonth(now = new Date()): string {
  return todayIsoDate(now).slice(0, 7);
}

export function parseIsoDateUTC(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatUTCDateIso(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr: string, days: number): string {
  const dt = parseIsoDateUTC(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatUTCDateIso(dt);
}

export function diffDays(fromDate: string, toDate: string): number {
  const a = parseIsoDateUTC(fromDate).getTime();
  const b = parseIsoDateUTC(toDate).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function getDayOfWeek(dateStr: string): number {
  return parseIsoDateUTC(dateStr).getUTCDay(); // 0=Sun..6=Sat
}

export function getDayOfMonth(dateStr: string): number {
  return Number(dateStr.slice(8, 10));
}

export function daysInMonth(yearMonth: string): number {
  const [y, m] = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function listDatesInRange(startDate: string, endDate: string): string[] {
  if (startDate > endDate) return [];
  const out: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

export function listDatesInMonth(yearMonth: string): string[] {
  const count = daysInMonth(yearMonth);
  const start = `${yearMonth}-01`;
  const end = `${yearMonth}-${String(count).padStart(2, '0')}`;
  return listDatesInRange(start, end);
}

export function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isDateInRange(dateStr: string, startDate: string, endDate?: string): boolean {
  if (dateStr < startDate) return false;
  if (endDate && dateStr > endDate) return false;
  return true;
}

export function parseHHMMToMinutes(hhmm: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return 0;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return Math.min(23, Math.max(0, h)) * 60 + Math.min(59, Math.max(0, m));
}

export function isWithinQuietHours(nowHHMM: string, startHHMM: string, endHHMM: string): boolean {
  const now = parseHHMMToMinutes(nowHHMM);
  const start = parseHHMMToMinutes(startHHMM);
  const end = parseHHMMToMinutes(endHHMM);
  if (start === end) return false;
  if (start < end) {
    return now >= start && now < end;
  }
  // Wraps midnight, e.g., 21:30 to 05:30
  return now >= start || now < end;
}

/**
 * Check whether a pause/order request for targetDate made at requestedAt exceeds the vendor's previous-evening cutoff.
 */
export function isAfterPreviousDayCutoff(targetDate: string, cutoffHHMM: string, requestedAtIso: string): boolean {
  const requested = new Date(requestedAtIso);
  const reqDate = todayIsoDate(requested);
  const prevDay = addDays(targetDate, -1);
  if (reqDate < prevDay) return false;
  if (reqDate > prevDay) return true;
  const reqMinutes = requested.getHours() * 60 + requested.getMinutes();
  const cutoffMinutes = parseHHMMToMinutes(cutoffHHMM);
  return reqMinutes > cutoffMinutes;
}

export function formatMonthLabel(yearMonth: string, locale: 'ta' | 'en'): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, 15));
  return new Intl.DateTimeFormat(locale === 'ta' ? 'ta-IN' : 'en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatShortDate(dateStr: string, locale: 'ta' | 'en'): string {
  const dt = parseIsoDateUTC(dateStr);
  return new Intl.DateTimeFormat(locale === 'ta' ? 'ta-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}
