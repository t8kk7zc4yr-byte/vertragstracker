import { addDays, daysBetween, longDate } from './dates';
import { outlook, status } from './outlook';
import type { CancelVia, Contract, ISODate } from './types';

/** Tage bis zur ersten Nachfrage. Nach der Kündigungsschaltfläche muss die Bestätigung sofort kommen (§ 312k Abs. 4 BGB). */
const WAIT_DAYS: Record<CancelVia, number> = { online: 2, email: 7, letter: 10 };
const REPEAT_DAYS = 7;

/** Frist, die am Tag der Kündigung galt: Bis dahin lässt sich eine verlorene Kündigung noch ersetzen. */
export function deadlineOfCancellation(c: Contract): ISODate | null {
  if (!c.cancellation?.sentOn) return null;
  if (c.cancellation.specialDeadline) return c.cancellation.specialDeadline;
  const o = outlook(c, c.cancellation.sentOn);
  return o.kind === 'deadline' ? o.deadline : null;
}

export const awaitsConfirmation = (c: Contract, today: ISODate): boolean => status(c, today) === 'cancelled' && !c.cancellation?.confirmedOn;

/** Tage, an denen die App nach der Bestätigung fragt. */
export function confirmationDates(c: Contract): ISODate[] {
  const x = c.cancellation;
  if (!x?.sentOn || x.confirmedOn) return [];
  const from = x.askedOn ?? x.sentOn;
  const first = addDays(from, x.askedOn ? REPEAT_DAYS : WAIT_DAYS[x.via ?? 'letter']);
  const dates = [first, addDays(first, REPEAT_DAYS), addDays(first, 2 * REPEAT_DAYS)];
  const deadline = deadlineOfCancellation(c);
  // Eine Nachfrage muss vor Fristablauf kommen, solange eine zweite Kündigung noch hilft.
  if (deadline) dates.push(daysBetween(from, deadline) > 3 ? addDays(deadline, -3) : deadline);
  const open = [...new Set(dates)].filter((d) => d > from && d <= x.endsOn).sort();
  // Endet der Vertrag schon vorher, etwa nach einer Probezeit, fragt die App wenigstens am letzten Tag.
  return open.length === 0 && x.endsOn > from ? [x.endsOn] : open;
}

export const confirmationDue = (c: Contract, today: ISODate): boolean => awaitsConfirmation(c, today) && confirmationDates(c).some((d) => d <= today);

/** Vorauswahl nach Vertragsart und eingetragenem Kündigungsweg. */
export function guessVia(c: Contract): CancelVia {
  if (c.cancellation?.via) return c.cancellation.via;
  if (c.lawKind === 'rent') return 'letter';
  if (/mail/i.test(c.cancelVia)) return 'email';
  if (/brief|post|schriftlich/i.test(c.cancelVia)) return 'letter';
  return ['general', 'telecom'].includes(c.lawKind) ? 'online' : 'letter';
}

export interface Letter {
  subject: string;
  body: string;
}

const numbers = (c: Contract) =>
  [c.contractNo && `Vertragsnummer ${c.contractNo}`, c.customerNo && `Kundennummer ${c.customerNo}`].filter(Boolean).join(', ');
const subject = (start: string, c: Contract) => `${start}: ${[c.name, numbers(c)].filter(Boolean).join(', ')}`;

/** `endsOn: null` kündigt zum nächstmöglichen Zeitpunkt. */
export function cancelLetter(c: Contract, endsOn: ISODate | null): Letter {
  const when = endsOn ? `zum ${longDate(endsOn)}, hilfsweise zum nächstmöglichen Zeitpunkt` : 'fristgerecht zum nächstmöglichen Zeitpunkt';
  return {
    subject: subject('Kündigung', c),
    body: `Sehr geehrte Damen und Herren,

hiermit kündige ich den oben genannten Vertrag ${when}.

Bitte bestätigen Sie mir den Eingang dieser Kündigung und das Datum, an dem der Vertrag endet, in Textform.`,
  };
}

/** Sonderkündigung, weil der Anbieter zum Tag `from` den Preis erhöht. */
export function specialLetter(c: Contract, from: ISODate, norm: string, endsOn: ISODate): Letter {
  const when = endsOn < from ? `zum Zeitpunkt, an dem die Erhöhung wirksam wird, also mit Ablauf des ${longDate(endsOn)}` : `zum ${longDate(endsOn)}`;
  return {
    subject: subject('Sonderkündigung wegen Preiserhöhung', c),
    body: `Sehr geehrte Damen und Herren,

Sie haben mir eine Preiserhöhung zum ${longDate(from)} mitgeteilt. Deshalb kündige ich den oben genannten Vertrag außerordentlich nach ${norm} ${when}, hilfsweise ordentlich zum nächstmöglichen Zeitpunkt.

Bitte bestätigen Sie mir den Eingang dieser Kündigung und das Datum, an dem der Vertrag endet, in Textform.`,
  };
}

export function followUpLetter(c: Contract, today: ISODate): Letter {
  const sent = c.cancellation?.sentOn;
  return {
    subject: subject('Fehlende Kündigungsbestätigung', c),
    body: `Sehr geehrte Damen und Herren,

${sent ? `am ${longDate(sent)} habe ich` : 'ich habe'} den oben genannten Vertrag gekündigt. Eine Bestätigung habe ich bisher nicht erhalten.

Bitte bestätigen Sie mir bis zum ${longDate(addDays(today, 7))} in Textform, dass meine Kündigung eingegangen ist und wann der Vertrag endet. Sollte Ihnen die Kündigung nicht vorliegen, kündige ich den Vertrag hiermit erneut zum nächstmöglichen Zeitpunkt.`,
  };
}
