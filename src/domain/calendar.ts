import { addDays, addMonths, quarterStart } from './dates';
import { keyDate, outlook, reminderDays, status } from './outlook';
import type { CalendarCopy, Contract, ISODate } from './types';

/** Was im Kalender stehen sollte, oder null, wenn kein Termin ansteht oder „Behalten“ gewählt ist. */
export function wantedCopy(c: Contract, today: ISODate): CalendarCopy | null {
  const key = keyDate(c, today);
  if (!key || key.date === c.keptDeadline) return null;
  return { date: key.date, days: reminderDays(c, today), name: c.name, sequence: (c.calendar?.sequence ?? -1) + 1 };
}

/**
 * none: nie übernommen · current: stimmt · changed: Eintrag zeigt noch eine falsche Angabe ·
 * next: alter Termin vorbei, neuer fehlt · remove: Eintrag ist überflüssig
 */
export type CalendarState = 'none' | 'current' | 'changed' | 'next' | 'remove';

export function calendarState(c: Contract, today: ISODate): CalendarState {
  const copy = c.calendar;
  const wanted = wantedCopy(c, today);
  if (!copy) return 'none';
  const upcoming = copy.date >= today;
  // Nach „Behalten“ darf der alte Eintrag stehen bleiben, dafür soll niemand aufräumen müssen.
  if (!wanted) return upcoming && copy.date !== c.keptDeadline ? 'remove' : 'none';
  if (copy.date === wanted.date && copy.name === wanted.name && copy.days.join() === wanted.days.join()) return 'current';
  return upcoming ? 'changed' : 'next';
}

/** Verträge, deren Kalendereintrag Arbeit macht. Fehlende Einträge zählen erst, wenn du den Kalender nutzt. */
export function calendarTodos(contracts: Contract[], today: ISODate): Contract[] {
  const inUse = contracts.some((c) => c.calendar);
  return contracts.filter((c) => {
    const state = calendarState(c, today);
    return state === 'none' ? inUse && wantedCopy(c, today) !== null : state !== 'current';
  });
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** Zeilen dürfen höchstens 75 Byte lang sein (RFC 5545, 3.1). */
function fold(line: string): string {
  const out: string[] = [];
  let part = '';
  let bytes = 0;
  for (const ch of line) {
    const size = new TextEncoder().encode(ch).length;
    if (bytes + size > 74) {
      out.push(part);
      part = ' ';
      bytes = 1;
    }
    part += ch;
    bytes += size;
  }
  return [...out, part].join('\r\n');
}

const compact = (d: ISODate) => d.replaceAll('-', '');

/** Alarm um 9 Uhr, `days` Tage vor dem ganztägigen Termin. */
const alarm = (days: number, text: string) => [
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  `DESCRIPTION:${esc(text)}`,
  `TRIGGER:${days === 0 ? 'PT9H' : `-P${days - 1}DT15H`}`,
  'END:VALARM',
];

function event(uid: string, date: ISODate, title: string, text: string, sequence: number, stamp: string, extra: string[]) {
  return [
    'BEGIN:VEVENT',
    `UID:${uid}@vertragstracker`,
    `DTSTAMP:${stamp}`,
    `SEQUENCE:${sequence}`,
    `DTSTART;VALUE=DATE:${compact(date)}`,
    `DTEND;VALUE=DATE:${compact(addDays(date, 1))}`,
    `SUMMARY:${esc(title)}`,
    `DESCRIPTION:${esc(text)}`,
    'TRANSP:TRANSPARENT',
    ...extra,
    'END:VEVENT',
  ];
}

/** Gibt es laufend kündbare Verträge, für die sich ein Quartalstermin lohnt? */
export const needsQuarterlyCheck = (contracts: Contract[], today: ISODate): boolean =>
  contracts.some((c) => status(c, today) === 'active' && c.quarterlyCheck && outlook(c, today).kind === 'anytime');

export const nextQuarter = (today: ISODate): ISODate => addMonths(quarterStart(today), 3);

/** Kalenderdatei mit Namen und Terminen, ohne Kosten und Vertragsdetails. */
export function buildIcs(contracts: Contract[], today: ISODate, withQuarterlyCheck: boolean, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vertragstracker//DE', 'CALSCALE:GREGORIAN'];
  for (const c of contracts) {
    const key = keyDate(c, today);
    const copy = wantedCopy(c, today);
    if (!key || !copy) continue;
    const [label, text] = {
      deadline: ['Kündigungsfrist', 'Letzter Tag, an dem die Kündigung beim Anbieter eingegangen sein muss.'],
      trial: ['Probeabo kündigen', 'Letzter Tag, um vor Beginn der Kosten zu kündigen.'],
      ends: ['Vertragsende', 'Der Vertrag endet heute von selbst.'],
    }[key.kind];
    const title = `${label}: ${c.name}`;
    const alarms = copy.days.filter((d) => addDays(copy.date, -d) >= today).flatMap((d) => alarm(d, title));
    lines.push(...event(c.id, copy.date, title, text, copy.sequence, stamp, alarms));
  }
  if (withQuarterlyCheck) {
    const title = 'Quartals-Check: laufend kündbare Verträge prüfen';
    lines.push(
      ...event('quartals-check', nextQuarter(today), title, 'Im Vertragstracker „Behalten“ oder „Kündigen“ wählen.', 0, stamp, [
        'RRULE:FREQ=MONTHLY;INTERVAL=3',
        ...alarm(0, title),
      ]),
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
