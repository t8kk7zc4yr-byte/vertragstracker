import { daysBetween } from '../domain/dates';
import { yearlyOf } from '../domain/price';
import type { CancelVia, Contract, Importance, Interval, ISODate, Notice, Price } from '../domain/types';

const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const wholeMoney = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
export const euro = (cents: number) => money.format(cents / 100);
export const euroRound = (cents: number) => wholeMoney.format(cents / 100);

const asDate = (d: ISODate) => new Date(`${d}T00:00:00Z`);
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', ...o });
const short = fmt({ day: '2-digit', month: '2-digit', year: 'numeric' });
const long = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const day = (d: ISODate) => short.format(asDate(d));
export const dayLong = (d: ISODate) => long.format(asDate(d));

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function inDays(today: ISODate, d: ISODate): string {
  const n = daysBetween(today, d);
  if (n === 0) return 'heute';
  if (n === 1) return 'morgen';
  return n > 0 ? `in ${n} Tagen` : `vor ${plural(-n, 'Tag', 'Tagen')}`;
}

/** Liest deutsche und englische Schreibweise; null, wenn es kein Betrag ist. */
export function parseEuro(input: string): number | null {
  let s = input.replace(/[\s€]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return /^\d{1,7}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null;
}
export const euroInput = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2).replace('.', ','));

export const INTERVALS: Record<Interval, string> = {
  weekly: 'pro Woche', monthly: 'pro Monat', quarterly: 'pro Quartal', halfyearly: 'pro Halbjahr', yearly: 'pro Jahr', once: 'einmalig',
};
/** „59,99 € pro Jahr“, dein eigener Anteil; null ohne Betrag. */
export function priceText(c: Pick<Contract, 'amountCents' | 'ownShareCents' | 'interval'>): string | null {
  const cents = c.ownShareCents ?? c.amountCents;
  return cents === null ? null : `${euro(cents)} ${INTERVALS[c.interval]}`;
}

/** Veränderung gegenüber dem früheren Preis, zum Beispiel „+8,1 %“. */
export function percent(yearlyDiff: number, before: Price): string {
  const old = yearlyOf(before);
  return old === 0 ? 'neu' : `${yearlyDiff > 0 ? '+' : ''}${((yearlyDiff / old) * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;
}

export const VIA: Record<CancelVia, { label: string; by: string }> = {
  online: { label: 'Online', by: 'online' }, email: { label: 'E-Mail', by: 'per E-Mail' }, letter: { label: 'Brief', by: 'per Brief' },
};
export const IMPORTANCE: Record<Importance, string> = { necessary: 'Notwendig', useful: 'Nützlich', dispensable: 'Verzichtbar' };

export function noticeText(n: Notice): string {
  if (n.n === 0) return 'ohne Frist';
  const [one, many] = { days: ['Tag', 'Tage'], weeks: ['Woche', 'Wochen'], months: ['Monat', 'Monate'] }[n.unit];
  return plural(n.n, one, many);
}

export function termText(c: Contract): string {
  const t = c.term;
  if (t.kind === 'fixed') return t.endDate ? `Befristet bis ${day(t.endDate)}` : 'Befristet';
  if (t.kind === 'open') return { any: 'Unbefristet, jederzeit kündbar', month: 'Unbefristet, kündbar zum Monatsende', quarter: 'Unbefristet, kündbar zum Quartalsende', year: 'Unbefristet, kündbar zum Jahresende' }[t.endsAt];
  const first = t.firstEnd ? `Laufzeit bis ${day(t.firstEnd)}` : t.firstMonths ? plural(t.firstMonths, 'Monat', 'Monate') : 'Laufzeit offen';
  const then = t.renewal.kind === 'open' ? `danach unbefristet mit ${noticeText(t.renewal.notice)} Frist` : `danach je ${plural(t.renewal.n, 'Monat', 'Monate')} länger`;
  return `${first}, ${then}`;
}
