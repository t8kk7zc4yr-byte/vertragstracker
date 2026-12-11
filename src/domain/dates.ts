import type { ISODate, Notice } from './types';

const DAY = 86_400_000;
const toUTC = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromUTC = (ms: number): ISODate => new Date(ms).toISOString().slice(0, 10);

/** Prüft auch, ob es den Tag wirklich gibt (kein 31.02.). */
export function isDate(s: unknown): s is ISODate {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toUTC(s)) && fromUTC(toUTC(s)) === s;
}

/** Heutiger Tag nach der Uhr des Geräts. */
export function localToday(now = new Date()): ISODate {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const longFormat = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** Zum Beispiel „3. Februar 2027“. */
export const longDate = (d: ISODate): string => longFormat.format(new Date(toUTC(d)));

export const addDays = (d: ISODate, n: number): ISODate => fromUTC(toUTC(d) + n * DAY);
export const daysBetween = (from: ISODate, to: ISODate): number => Math.round((toUTC(to) - toUTC(from)) / DAY);
export const maxDate = (a: ISODate, b: ISODate): ISODate => (a > b ? a : b);

/** Fehlt der Tag im Zielmonat, gilt dessen letzter Tag (§ 188 Abs. 3 BGB). */
export function addMonths(d: ISODate, n: number): ISODate {
  const months = +d.slice(0, 4) * 12 + (+d.slice(5, 7) - 1) + n;
  const y = Math.floor(months / 12);
  const m = months - y * 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fromUTC(Date.UTC(y, m, Math.min(+d.slice(8, 10), last)));
}

/** Letzter Tag einer Laufzeit, die am Tag `start` beginnt (§§ 187 II, 188 II BGB). */
export const termEnd = (start: ISODate, months: number): ISODate => addDays(addMonths(start, months), -1);

/** Tag, an dem die Frist abläuft, wenn die Kündigung am Tag `received` eingeht (§§ 187 I, 188 II BGB). */
export function endAfterNotice(received: ISODate, notice: Notice): ISODate {
  if (notice.unit === 'months') return addMonths(received, notice.n);
  return addDays(received, notice.unit === 'weeks' ? notice.n * 7 : notice.n);
}

/** Letzter Eingangstag, mit dem die Frist spätestens am Tag `end` abgelaufen ist. */
export function latestReceipt(end: ISODate, notice: Notice): ISODate {
  let day = endAfterNotice(end, { n: -notice.n, unit: notice.unit });
  while (endAfterNotice(addDays(day, 1), notice) <= end) day = addDays(day, 1);
  return day;
}

export const quarterStart = (d: ISODate): ISODate => {
  const m = +d.slice(5, 7);
  return `${d.slice(0, 4)}-${String(m - ((m - 1) % 3)).padStart(2, '0')}-01`;
};

/** Letzter Tag des Monats, Quartals oder Jahres, in dem `d` liegt. */
export function periodEnd(d: ISODate, period: 'month' | 'quarter' | 'year'): ISODate {
  if (period === 'year') return `${d.slice(0, 4)}-12-31`;
  const first = period === 'month' ? `${d.slice(0, 7)}-01` : quarterStart(d);
  return termEnd(first, period === 'month' ? 1 : 3);
}

function easterSunday(y: number): ISODate {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return fromUTC(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1));
}

/** Nur bundesweite Feiertage; regionale hängen vom Bundesland ab. */
function isHoliday(d: ISODate): boolean {
  if (['01-01', '05-01', '10-03', '12-25', '12-26'].includes(d.slice(5))) return true;
  return [-2, 1, 39, 50].includes(daysBetween(easterSunday(+d.slice(0, 4)), d));
}

/** Letzter Werktag (Mo–Fr) an oder vor dem Tag. */
export function workdayOnOrBefore(d: ISODate): ISODate {
  let day = d;
  while ([0, 6].includes(new Date(toUTC(day)).getUTCDay()) || isHoliday(day)) day = addDays(day, -1);
  return day;
}
