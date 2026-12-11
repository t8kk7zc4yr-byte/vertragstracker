import { addDays, addMonths, maxDate, periodEnd } from './dates';
import { status } from './outlook';
import type { Contract, Interval, ISODate, Price } from './types';

/**
 * Preisverlauf. `amountCents`, `ownShareCents` und `interval` am Vertrag sind immer der heute gültige
 * Preis; angekündigte Preise stehen in `prices` und gelten ab ihrem Tag von selbst.
 */

const PER_YEAR: Record<Interval, number> = { weekly: 52, monthly: 12, quarterly: 4, halfyearly: 2, yearly: 1, once: 0 };
/** Eigene Kosten im Jahr, in Cent. */
export const yearlyOf = (p: Pick<Contract, 'amountCents' | 'ownShareCents' | 'interval'>): number => (p.ownShareCents ?? p.amountCents ?? 0) * PER_YEAR[p.interval];

const byDate = (a: Price, b: Price) => (a.from ?? '').localeCompare(b.from ?? '');

/** Alle Preise von alt nach neu; der erste gilt seit Vertragsbeginn. */
export function priceList(c: Contract): Price[] {
  if (c.prices?.length) return [...c.prices].sort(byDate);
  return c.amountCents === null ? [] : [{ from: null, amountCents: c.amountCents, ownShareCents: c.ownShareCents, interval: c.interval }];
}

export const priceAt = (list: Price[], day: ISODate): Price | undefined => list.findLast((p) => !p.from || p.from <= day);

/** Setzt den am Tag `today` gültigen Preis ein. */
export function withCurrentPrice(c: Contract, today: ISODate): Contract {
  if (!c.prices?.length) return c;
  const p = priceAt(priceList(c), today);
  return p ? { ...c, amountCents: p.amountCents, ownShareCents: p.ownShareCents, interval: p.interval } : c;
}

/** Trägt einen neuen Preis ein; ein vorhandener mit demselben Tag wird ersetzt. */
export const addPrice = (c: Contract, price: Price, today: ISODate): Contract =>
  withCurrentPrice({ ...c, prices: [...priceList(c).filter((p) => p.from !== price.from), price].sort(byDate) }, today);

export function removePrice(c: Contract, from: ISODate, today: ISODate): Contract {
  const left = priceList(c).filter((p) => p.from !== from);
  const next = withCurrentPrice({ ...c, prices: left }, today);
  return left.length > 1 ? next : { ...next, prices: [] };
}

/** Nach einer Korrektur im Formular gilt der neue Betrag auch im Verlauf. */
export function correctCurrentPrice(c: Contract, today: ISODate): Contract {
  if (!c.prices?.length || c.amountCents === null) return c;
  const list = priceList(c);
  const now = priceAt(list, today);
  return { ...c, prices: list.map((p) => (p === now ? { ...p, amountCents: c.amountCents!, ownShareCents: c.ownShareCents, interval: c.interval } : p)) };
}

export interface PriceChange {
  price: Price & { from: ISODate };
  before: Price;
  /** Unterschied im Jahr, in Cent. */
  yearly: number;
}

export function priceChanges(c: Contract): PriceChange[] {
  const list = priceList(c);
  return list.slice(1).map((p, i) => ({ price: p as PriceChange['price'], before: list[i], yearly: yearlyOf(p) - yearlyOf(list[i]) }));
}

/** Gesetzliches Sonderkündigungsrecht nach einer Preiserhöhung des Anbieters. */
export interface SpecialRight {
  /** Letzter Tag für den Eingang der Kündigung. */
  deadline: ISODate;
  norm: string;
  url: string;
  /** Wofür das Recht nicht gilt. */
  limits: string;
}

type RightKind = 'telecom' | 'energy' | 'insurance' | 'rent';
export const rightKind = (c: Contract): RightKind | null =>
  c.lawKind === 'telecom' || c.lawKind === 'insurance' || c.lawKind === 'rent' ? c.lawKind : c.category === 'Energie' && c.lawKind === 'general' ? 'energy' : null;

/** Bei Strom und Gas zählt nur der Tag der Erhöhung, sonst der Zugang der Mitteilung. */
export const needsAnnouncement = (c: Contract): boolean => ![null, 'energy'].includes(rightKind(c));

const law = (path: string) => `https://www.gesetze-im-internet.de/${path}.html`;

/** Stand der Vorschriften: gesetze-im-internet.de, abgerufen am 11.12.2026. */
export function specialRight(c: Contract, p: Pick<Price, 'from' | 'announcedOn'>): SpecialRight | null {
  const kind = rightKind(c);
  if (!kind || !p.from) return null;
  if (kind === 'energy') {
    return { deadline: addDays(p.from, -1), norm: '§ 41 Abs. 5 EnWG', url: law('enwg_2005/__41'), limits: 'Das Recht gilt nicht, wenn der Versorger nur eine geänderte Umsatzsteuer weitergibt.' };
  }
  if (!p.announcedOn) return null;
  if (kind === 'telecom') {
    return { deadline: addMonths(p.announcedOn, 3), norm: '§ 57 Abs. 1 TKG', url: law('tkg_2021/__57'), limits: 'Das Recht gilt nicht, wenn ein Gesetz die Änderung vorschreibt.' };
  }
  if (kind === 'insurance') {
    return { deadline: addMonths(p.announcedOn, 1), norm: '§ 40 Abs. 1 VVG', url: law('vvg_2008/__40'), limits: 'Das Recht gilt nicht, wenn der Schutz im Gegenzug steigt. Für private Krankenversicherungen gelten eigene Regeln.' };
  }
  return { deadline: periodEnd(addMonths(p.announcedOn, 2), 'month'), norm: '§ 561 Abs. 1 BGB', url: law('bgb/__561'), limits: 'Das Recht gilt für Erhöhungen auf die ortsübliche Miete und nach Modernisierung, nicht für Staffel- oder Indexmiete. Kündigst du, tritt die Erhöhung nicht ein.' };
}

/** Vertragsende, wenn die Sonderkündigung am Tag `received` eingeht. */
export function specialEnd(c: Contract, p: Pick<Price, 'from' | 'announcedOn'>, received: ISODate): ISODate {
  // Übliche Lesart: zwei volle Monate nach Ablauf der Überlegungsfrist.
  if (rightKind(c) === 'rent') return periodEnd(addMonths(addDays(periodEnd(addMonths(p.announcedOn!, 2), 'month'), 1), 1), 'month');
  return maxDate(addDays(p.from!, -1), received);
}

export interface IncreaseNotice extends PriceChange {
  right: SpecialRight | null;
}

/** Ohne gesetzliches Recht bleibt der Hinweis so lange nach der Erhöhung stehen. */
const VISIBLE_DAYS = 30;

/** Letzte Erhöhung durch den Anbieter, über die noch zu entscheiden ist. */
export function openIncrease(c: Contract, today: ISODate): IncreaseNotice | null {
  if (status(c, today) !== 'active') return null;
  const change = priceChanges(c).findLast((x) => x.price.byProvider && x.yearly > 0);
  if (!change || change.price.kept) return null;
  const right = specialRight(c, change.price);
  const until = right ? right.deadline : addDays(change.price.from, VISIBLE_DAYS);
  return until >= today ? { ...change, right } : null;
}

export const keepDespiteIncrease = (c: Contract, from: ISODate): Contract => ({ ...c, prices: priceList(c).map((p) => (p.from === from ? { ...p, kept: true } : p)) });
