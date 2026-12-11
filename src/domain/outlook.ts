import { addDays, addMonths, daysBetween, endAfterNotice, latestReceipt, maxDate, periodEnd, quarterStart, termEnd } from './dates';
import { DEFAULT_REMINDER_DAYS, TRIAL_REMINDER_DAYS, type Contract, type ISODate, type Notice } from './types';

/** Was als Nächstes ansteht. */
export type Outlook =
  | { kind: 'incomplete'; missing: string[] }
  /** Befristeter Vertrag läuft aus. */
  | { kind: 'ends'; end: ISODate }
  /** Kündigung muss bis `deadline` eingehen, sonst läuft der Vertrag weiter bis `renewsUntil` (null = unbefristet). */
  | {
      kind: 'deadline';
      deadline: ISODate;
      end: ISODate;
      renewsUntil: ISODate | null;
      missed: Missed | null;
      /** Die Frist beendet eine Probezeit; danach kostet der Vertrag. */
      trial?: true;
    }
  /** Laufend kündbar; `end` ist das frühestmögliche Ende bei Kündigung heute. */
  | { kind: 'anytime'; end: ISODate; missed: Missed | null };

export interface Missed {
  deadline: ISODate;
  end: ISODate;
}

/** Ab dieser Zykluslänge lohnt eine Fristwarnung; kürzere Zyklen laufen über den Quartals-Check. */
const SHORT_CYCLE_MONTHS = 3;

export function outlook(c: Contract, today: ISODate): Outlook {
  if (!c.trial) return paidOutlook(c, today);
  const { end, noticeDays } = c.trial;
  const deadline = addDays(end, -noticeDays);
  const start = addDays(end, 1);
  if (today <= deadline) {
    const t = c.term;
    const renewsUntil = t.kind === 'fixed' ? t.endDate : t.kind === 'open' ? null : (t.firstEnd ?? (t.firstMonths ? termEnd(start, t.firstMonths) : null));
    return { kind: 'deadline', deadline, end, renewsUntil, missed: null, trial: true };
  }
  const o = paidOutlook({ ...c, start }, today);
  return (o.kind === 'deadline' || o.kind === 'anytime') && !o.missed ? { ...o, missed: { deadline, end } } : o;
}

/** In der Probezeit fallen keine Kosten an. */
export const inTrial = (c: Contract, today: ISODate): boolean => !!c.trial && today <= c.trial.end;

function paidOutlook(c: Contract, today: ISODate): Outlook {
  const t = c.term;

  if (t.kind === 'fixed') {
    return t.endDate ? { kind: 'ends', end: t.endDate } : { kind: 'incomplete', missing: ['Vertragsende'] };
  }

  if (t.kind === 'open') {
    if (!t.notice) return { kind: 'incomplete', missing: ['Kündigungsfrist'] };
    const from = c.start ? maxDate(today, c.start) : today;
    if (t.endsAt === 'any') return { kind: 'anytime', end: endAfterNotice(from, t.notice), missed: null };
    const end = periodEnd(endAfterNotice(from, t.notice), t.endsAt);
    if (t.endsAt === 'month') return { kind: 'anytime', end, missed: null };
    const previousEnd = addDays(addMonths(addDays(end, 1), t.endsAt === 'quarter' ? -3 : -12), -1);
    const previous = { deadline: latestReceipt(previousEnd, t.notice), end: previousEnd };
    return {
      kind: 'deadline',
      deadline: latestReceipt(end, t.notice),
      end,
      renewsUntil: periodEnd(addDays(end, 1), t.endsAt),
      missed: c.start && previous.end < c.start ? null : previous,
    };
  }

  const firstEnd = t.firstEnd ?? (c.start && t.firstMonths ? termEnd(c.start, t.firstMonths) : null);
  const missing: string[] = [];
  if (!firstEnd) missing.push(c.start ? 'Laufzeit' : 'Vertragsbeginn oder Ende der Laufzeit');
  if (!t.notice) missing.push('Kündigungsfrist');
  if (!firstEnd || !t.notice) return { kind: 'incomplete', missing };

  const notice: Notice = t.notice;
  const firstDeadline = latestReceipt(firstEnd, notice);
  const firstIsShort = !t.firstEnd && (t.firstMonths ?? 0) < SHORT_CYCLE_MONTHS;

  if (t.renewal.kind === 'open') {
    if (firstDeadline >= today) {
      return firstIsShort
        ? { kind: 'anytime', end: firstEnd, missed: null }
        : { kind: 'deadline', deadline: firstDeadline, end: firstEnd, renewsUntil: null, missed: null };
    }
    return {
      kind: 'anytime',
      end: maxDate(firstEnd, endAfterNotice(today, t.renewal.notice)),
      missed: firstIsShort ? null : { deadline: firstDeadline, end: firstEnd },
    };
  }

  const step = Math.max(1, Math.round(t.renewal.n));
  const endOf = (k: number) => addDays(addMonths(addDays(firstEnd, 1), k * step), -1);
  let k = 0;
  while (latestReceipt(endOf(k), notice) < today) k++;
  const end = endOf(k);
  const shortNow = k === 0 ? firstIsShort : step < SHORT_CYCLE_MONTHS;
  const previousShort = k === 1 ? firstIsShort : step < SHORT_CYCLE_MONTHS;
  const missed = k === 0 || previousShort ? null : { deadline: latestReceipt(endOf(k - 1), notice), end: endOf(k - 1) };
  return shortNow
    ? { kind: 'anytime', end, missed }
    : { kind: 'deadline', deadline: latestReceipt(end, notice), end, renewsUntil: endOf(k + 1), missed };
}

export type Status = 'active' | 'cancelled' | 'ended';

export function status(c: Contract, today: ISODate): Status {
  if (c.cancellation) return c.cancellation.endsOn < today ? 'ended' : 'cancelled';
  if (c.term.kind === 'fixed' && c.term.endDate && c.term.endDate < today) return 'ended';
  return 'active';
}

/** In der Probezeit gelten eigene, kurze Abstände. */
export function reminderDays(c: Contract, today: ISODate): number[] {
  const o = outlook(c, today);
  const days = o.kind === 'deadline' && o.trial ? TRIAL_REMINDER_DAYS : (c.reminderDays ?? DEFAULT_REMINDER_DAYS);
  return [...new Set(days)].sort((a, b) => b - a);
}

/** Der Tag, an dem Erinnerungen und Kalendereintrag hängen, oder null. */
export function keyDate(c: Contract, today: ISODate): { date: ISODate; kind: 'deadline' | 'trial' | 'ends' } | null {
  if (status(c, today) !== 'active') return null;
  const o = outlook(c, today);
  if (o.kind === 'deadline') return { date: o.deadline, kind: o.trial ? 'trial' : 'deadline' };
  if (o.kind === 'ends') return { date: o.end, kind: 'ends' };
  return null;
}

export interface Reminder {
  date: ISODate;
  daysBefore: number | null;
}

/** Künftige Erinnerungstage; nach „Behalten“ keine mehr für diese Frist. */
export function reminders(c: Contract, today: ISODate): Reminder[] {
  if (status(c, today) !== 'active') return [];
  const key = keyDate(c, today);
  if (key) {
    if (c.keptDeadline === key.date) return [];
    return reminderDays(c, today)
      .map((d) => ({ date: addDays(key.date, -d), daysBefore: d }))
      .filter((r) => r.date >= today);
  }
  if (outlook(c, today).kind === 'anytime' && c.quarterlyCheck) {
    return [{ date: addMonths(quarterStart(today), 3), daysBefore: null }];
  }
  return [];
}

/** Laufend kündbar und in diesem Quartal noch nicht geprüft. */
export function quarterlyCheckDue(c: Contract, today: ISODate): boolean {
  return (
    status(c, today) === 'active' &&
    c.quarterlyCheck &&
    outlook(c, today).kind === 'anytime' &&
    (c.reviewedOn ?? c.createdOn) < quarterStart(today)
  );
}

const MISSED_VISIBLE_DAYS = 30;

/** Kürzlich ohne Entscheidung verstrichene Frist. */
export function recentlyMissed(c: Contract, today: ISODate): Missed | null {
  if (status(c, today) !== 'active') return null;
  const o = outlook(c, today);
  const missed = o.kind === 'deadline' || o.kind === 'anytime' ? o.missed : null;
  if (!missed || missed.deadline < c.createdOn) return null;
  if (c.keptDeadline && missed.deadline <= c.keptDeadline) return null;
  return daysBetween(missed.deadline, today) <= MISSED_VISIBLE_DAYS ? missed : null;
}
