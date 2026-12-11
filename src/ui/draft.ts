import { isDate } from '../domain/dates';
import { DEFAULT_REMINDER_DAYS, type Contract, type Importance, type Interval, type LawKind, type Notice, type Term, type Unit } from '../domain/types';
import { euroInput, parseEuro } from './format';

/** Formularstand: Zahlen und Daten als Text, damit Zwischenstände beim Tippen erhalten bleiben. */
export interface Draft {
  name: string; provider: string; category: string;
  amount: string; interval: Interval; shared: boolean; share: string; payment: string;
  start: string; signedOn: string;
  termKind: Term['kind'];
  firstBy: 'months' | 'date'; firstMonths: string; firstEnd: string;
  noticeN: string; noticeUnit: Unit;
  renewalKind: 'open' | 'months'; renewalMonths: string; laterNoticeN: string; laterNoticeUnit: Unit;
  endsAt: 'any' | 'month' | 'quarter' | 'year';
  endDate: string;
  trial: boolean; trialEnd: string; trialNotice: string;
  customerNo: string; contractNo: string; cancelVia: string; notes: string; providerAddress: string; providerEmail: string;
  taxRelevant: boolean; importance: Importance | ''; lawKind: LawKind;
  ownReminders: boolean; reminderDays: string; quarterlyCheck: boolean;
}

export function toDraft(c: Contract): Draft {
  const t = c.term;
  const notice = t.kind === 'fixed' ? null : t.notice;
  const renewal = t.kind === 'renewing' ? t.renewal : null;
  return {
    name: c.name, provider: c.provider, category: c.category,
    amount: euroInput(c.amountCents), interval: c.interval, shared: c.ownShareCents !== null, share: euroInput(c.ownShareCents), payment: c.payment,
    start: c.start ?? '', signedOn: c.signedOn ?? '',
    termKind: t.kind,
    firstBy: t.kind === 'renewing' && t.firstEnd ? 'date' : 'months',
    firstMonths: t.kind === 'renewing' && t.firstMonths ? String(t.firstMonths) : '',
    firstEnd: t.kind === 'renewing' ? (t.firstEnd ?? '') : '',
    noticeN: notice ? String(notice.n) : '', noticeUnit: notice?.unit ?? 'months',
    renewalKind: renewal?.kind ?? 'open',
    renewalMonths: renewal?.kind === 'months' ? String(renewal.n) : '12',
    laterNoticeN: renewal?.kind === 'open' ? String(renewal.notice.n) : '1', laterNoticeUnit: renewal?.kind === 'open' ? renewal.notice.unit : 'months',
    endsAt: t.kind === 'open' ? t.endsAt : 'month',
    endDate: t.kind === 'fixed' ? (t.endDate ?? '') : '',
    trial: !!c.trial, trialEnd: c.trial?.end ?? '', trialNotice: String(c.trial?.noticeDays ?? 1),
    customerNo: c.customerNo, contractNo: c.contractNo, cancelVia: c.cancelVia, notes: c.notes, providerAddress: c.providerAddress ?? '', providerEmail: c.providerEmail ?? '',
    taxRelevant: c.taxRelevant, importance: c.importance ?? '', lawKind: c.lawKind,
    ownReminders: c.reminderDays !== null, reminderDays: (c.reminderDays ?? DEFAULT_REMINDER_DAYS).join(', '), quarterlyCheck: c.quarterlyCheck,
  };
}

const whole = (s: string, min: number, max: number): number | null => {
  const n = /^\d{1,4}$/.test(s.trim()) ? Number(s) : NaN;
  return n >= min && n <= max ? n : null;
};
const date = (s: string) => (isDate(s) ? s : null);

export function parseDays(s: string): number[] | null {
  const parts = s.split(/[\s,;]+/).filter(Boolean).map((p) => whole(p, 0, 365));
  return parts.length > 0 && parts.length <= 6 && parts.every((p) => p !== null) ? (parts as number[]) : null;
}

export type Errors = Partial<Record<keyof Draft, string>>;

/** Leere Laufzeitangaben sind erlaubt (dann gibt es keine Erinnerung), unlesbare nicht. */
export function fromDraft(d: Draft, base: Contract): { contract: Contract; errors: Errors } {
  const errors: Errors = {};
  const number = (field: keyof Draft, min: number, max: number): number | null => {
    const text = String(d[field]).trim();
    if (!text) return null;
    const n = whole(text, min, max);
    if (n === null) errors[field] = `Ganze Zahl zwischen ${min} und ${max}.`;
    return n;
  };
  const notice = (n: keyof Draft, unit: Unit): Notice | null => {
    const value = number(n, 0, 400);
    return value === null ? null : { n: value, unit };
  };

  if (!d.name.trim()) errors.name = 'Gib dem Vertrag einen Namen.';
  const amountCents = parseEuro(d.amount);
  if (amountCents === null) errors.amount = d.amount.trim() ? 'Betrag wie 34,90 eingeben.' : 'Trag die Kosten ein, notfalls 0.';
  const ownShareCents = d.shared ? parseEuro(d.share) : null;
  if (d.shared && ownShareCents === null) errors.share = 'Betrag wie 17,45 eingeben.';
  else if (ownShareCents !== null && amountCents !== null && ownShareCents > amountCents) errors.share = 'Dein Anteil ist höher als der Gesamtbetrag.';

  let term: Term;
  if (d.termKind === 'fixed') {
    term = { kind: 'fixed', endDate: date(d.endDate) };
    if (term.endDate && d.start && term.endDate < d.start) errors.endDate = 'Das Ende liegt vor dem Beginn.';
  } else if (d.termKind === 'open') {
    term = { kind: 'open', notice: notice('noticeN', d.noticeUnit), endsAt: d.endsAt };
  } else {
    const byDate = d.firstBy === 'date';
    const firstEnd = byDate ? date(d.firstEnd) : null;
    if (firstEnd && d.start && firstEnd < d.start) errors.firstEnd = 'Das Ende liegt vor dem Beginn.';
    let renewal: Extract<Term, { kind: 'renewing' }>['renewal'];
    if (d.renewalKind === 'months') {
      const n = number('renewalMonths', 1, 120);
      if (n === null) errors.renewalMonths ??= 'Um wie viele Monate verlängert er sich?';
      renewal = { kind: 'months', n: n ?? 12 };
    } else {
      const later = notice('laterNoticeN', d.laterNoticeUnit);
      if (!later) errors.laterNoticeN ??= 'Welche Frist gilt danach?';
      renewal = { kind: 'open', notice: later ?? { n: 1, unit: 'months' } };
    }
    term = { kind: 'renewing', firstMonths: byDate ? null : number('firstMonths', 1, 600), firstEnd, notice: notice('noticeN', d.noticeUnit), renewal };
  }

  const trialEnd = d.trial ? date(d.trialEnd) : null;
  const trialNotice = d.trial ? number('trialNotice', 0, 60) : null;
  if (d.trial && !trialEnd) errors.trialEnd = 'Bis wann ist es kostenlos?';
  if (trialEnd && d.start && trialEnd < d.start) errors.trialEnd = 'Das Ende liegt vor dem Beginn.';
  if (trialEnd && term.kind === 'fixed' && term.endDate && term.endDate <= trialEnd) errors.endDate ??= 'Das Ende liegt noch in der Probezeit.';
  if (trialEnd && term.kind === 'renewing' && term.firstEnd && term.firstEnd <= trialEnd) errors.firstEnd ??= 'Das Ende liegt noch in der Probezeit.';

  const reminderDays = d.ownReminders ? parseDays(d.reminderDays) : null;
  if (d.ownReminders && !reminderDays) errors.reminderDays = 'Tage mit Komma trennen, zum Beispiel 60, 30, 7.';

  return {
    errors,
    contract: {
      ...base,
      name: d.name.trim(), provider: d.provider.trim(), category: d.category.trim() || 'Sonstiges',
      amountCents, interval: d.interval, ownShareCents, payment: d.payment.trim(),
      start: date(d.start), signedOn: date(d.signedOn), term, trial: trialEnd ? { end: trialEnd, noticeDays: trialNotice ?? 1 } : null,
      customerNo: d.customerNo.trim(), contractNo: d.contractNo.trim(), cancelVia: d.cancelVia.trim(), notes: d.notes.trim(),
      providerAddress: d.providerAddress.trim(), providerEmail: d.providerEmail.trim(),
      taxRelevant: d.taxRelevant, importance: d.importance || null, lawKind: d.lawKind,
      reminderDays, quarterlyCheck: d.quarterlyCheck,
    },
  };
}

export function lawKindFor(category: string): LawKind {
  if (category === 'Versicherung') return 'insurance';
  if (category === 'Mobilfunk & Internet') return 'telecom';
  return ['Wohnen', 'Finanzen'].includes(category) ? 'none' : 'general';
}
