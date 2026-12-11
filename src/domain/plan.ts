import { awaitsConfirmation, confirmationDates, deadlineOfCancellation } from './cancellation';
import { addDays, addMonths, longDate, quarterStart } from './dates';
import { keyDate, outlook, reminders, status } from './outlook';
import { openIncrease } from './price';
import type { Contract, ISODate } from './types';

/** Eine Push-Nachricht, die der Server an `due` verschickt. */
export interface PlannedNotice {
  /** Eindeutig je Anlass; ändert sich die Frist, entsteht eine neue Nachricht. */
  key: string;
  due: ISODate;
  title: string;
  body: string;
  url: string;
}

const HORIZON_MONTHS = 24;
const MAX_PER_CONTRACT = 40;
/** Für Sonderkündigungen nach einer Preiserhöhung. */
const SPECIAL_REMINDER_DAYS = [14, 3, 0];
export const BACKUP_EVERY_DAYS = 30;

const short = (name: string) => (name.length > 80 ? `${name.slice(0, 79)}…` : name);

// Feste Daten statt „morgen“: Der Server holt verpasste Nachrichten bis zu drei Tage lang nach.
const trialText = (c: Contract, deadline: ISODate) => `Kündige bis ${longDate(deadline)}, sonst kostet es ab ${longDate(addDays(c.trial!.end, 1))} Geld.`;

/**
 * Alle Erinnerungen der nächsten zwei Jahre, auch für spätere Verlängerungen. So warnt der Server
 * weiter, selbst wenn die App lange nicht geöffnet wird.
 */
export function noticePlan(contracts: Contract[], today: ISODate, lastBackup: ISODate | null): PlannedNotice[] {
  const horizon = addMonths(today, HORIZON_MONTHS);
  const plan: PlannedNotice[] = [];

  for (const c of contracts) {
    if (awaitsConfirmation(c, today)) {
      const deadline = deadlineOfCancellation(c);
      for (const due of confirmationDates(c)) {
        if (due < today || due > horizon) continue;
        plan.push({
          key: `${c.id}/bestaetigung/${due}`,
          due,
          title: `Bestätigung fehlt: ${short(c.name)}`,
          body: deadline && due <= deadline
            ? `Kündigen kannst du nur noch bis ${longDate(deadline)}. Hak nach oder kündige zur Sicherheit noch einmal.`
            : `Gekündigt am ${longDate(c.cancellation!.sentOn!)}, aber noch nicht bestätigt. Hak beim Anbieter nach.`,
          url: `#/vertrag/${c.id}`,
        });
      }
    }
    const increase = openIncrease(c, today);
    if (increase?.right) {
      const { deadline } = increase.right;
      for (const daysBefore of SPECIAL_REMINDER_DAYS) {
        const due = addDays(deadline, -daysBefore);
        if (due < today || due > horizon) continue;
        plan.push({
          key: `${c.id}/preis/${deadline}/${daysBefore}`,
          due,
          title: `Preiserhöhung: ${short(c.name)}`,
          body: `Nur bis ${longDate(deadline)} kannst du deswegen außerordentlich kündigen.`,
          url: `#/vertrag/${c.id}`,
        });
      }
    }
    for (let at = today, count = 0; at <= horizon && count < MAX_PER_CONTRACT; count++) {
      const key = keyDate(c, at);
      if (!key) break;
      for (const r of reminders(c, at)) {
        if (r.date > horizon) continue;
        plan.push({
          key: `${c.id}/${key.date}/${r.daysBefore}`,
          due: r.date,
          title: `${{ deadline: 'Kündigungsfrist', trial: 'Probezeit endet', ends: 'Vertragsende' }[key.kind]}: ${short(c.name)}`,
          body: key.kind === 'trial' ? trialText(c, key.date) : key.kind === 'deadline' ? `Die Kündigung muss bis ${longDate(key.date)} eingegangen sein.` : `Der Vertrag endet am ${longDate(key.date)} von selbst.`,
          url: `#/vertrag/${c.id}`,
        });
      }
      if (key.kind === 'ends') break;
      at = addDays(key.date, 1);
    }
  }

  for (let q = addMonths(quarterStart(today), 3); q <= horizon; q = addMonths(q, 3)) {
    const open = contracts.filter((c) => status(c, q) === 'active' && c.quarterlyCheck && outlook(c, q).kind === 'anytime');
    if (open.length === 0) continue;
    plan.push({
      key: `quartal/${q}`,
      due: q,
      title: 'Quartals-Check',
      body: open.length === 1 ? `${short(open[0].name)} ist laufend kündbar. Brauchst du den Vertrag noch?` : `${open.length} laufend kündbare Verträge. Brauchst du sie noch?`,
      url: '#/',
    });
  }

  if (lastBackup && contracts.length > 0) {
    const due = addDays(lastBackup, BACKUP_EVERY_DAYS);
    if (due >= today) plan.push({ key: `sicherung/${due}`, due, title: 'Sicherung fällig', body: 'Deine letzte Sicherungsdatei ist einen Monat alt.', url: '#/einstellungen' });
  }
  return plan;
}

export const backupDue = (contracts: Contract[], today: ISODate, lastBackup: ISODate | null): boolean =>
  contracts.length > 0 && (!lastBackup || addDays(lastBackup, BACKUP_EVERY_DAYS) <= today);
