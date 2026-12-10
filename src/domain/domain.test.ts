import { describe, expect, it } from 'vitest';
import { buildIcs, calendarState, calendarTodos, needsQuarterlyCheck, wantedCopy } from './calendar';
import { costSummary, yearlyCents } from './costs';
import { addDays, addMonths, daysBetween, endAfterNotice, isDate, latestReceipt, periodEnd, quarterStart, termEnd, workdayOnOrBefore } from './dates';
import { checkClauses, claudePrompt } from './law';
import { outlook, quarterlyCheckDue, recentlyMissed, reminders, status } from './outlook';
import { sampleContracts } from './sample';
import { emptyContract, TEMPLATES } from './templates';
import type { Contract, Notice, Term } from './types';

const month: Notice = { n: 1, unit: 'months' };
const months = (n: number): Notice => ({ n, unit: 'months' });
const make = (data: Partial<Contract>): Contract => ({ ...emptyContract('2020-01-01'), name: 'Test', ...data });
const yearly = (firstMonths: number, notice: Notice, n = 12): Term => ({ kind: 'renewing', firstMonths, firstEnd: null, notice, renewal: { kind: 'months', n } });
const thenOpen = (firstMonths: number, notice = month): Term => ({ kind: 'renewing', firstMonths, firstEnd: null, notice, renewal: { kind: 'open', notice: month } });

describe('Datum', () => {
  it('erkennt nur echte Kalendertage', () => {
    expect(isDate('2028-02-29')).toBe(true);
    for (const bad of ['2027-02-29', '2027-13-01', '27-01-01', '', null]) expect(isDate(bad)).toBe(false);
  });
  it('rechnet Laufzeiten bis zum Vortag des Jahrestags', () => {
    expect(termEnd('2025-03-15', 24)).toBe('2027-03-14');
    expect(termEnd('2026-01-01', 12)).toBe('2026-12-31');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-01-15', -13)).toBe('2024-12-15');
  });
  it('findet den letzten Eingangstag', () => {
    expect(latestReceipt('2026-12-31', months(3))).toBe('2026-09-30');
    expect(latestReceipt('2027-03-31', month)).toBe('2027-02-28');
    expect(latestReceipt('2027-04-30', month)).toBe('2027-03-31');
    expect(latestReceipt('2027-03-14', month)).toBe('2027-02-14');
    expect(latestReceipt('2026-12-31', { n: 14, unit: 'days' })).toBe('2026-12-17');
    expect(latestReceipt('2026-12-31', { n: 6, unit: 'weeks' })).toBe('2026-11-19');
    expect(latestReceipt('2026-12-31', { n: 0, unit: 'days' })).toBe('2026-12-31');
  });
  it('liefert über fünf Jahre immer genau den spätesten gültigen Tag', () => {
    for (const notice of [month, months(2), months(3), { n: 14, unit: 'days' }, { n: 6, unit: 'weeks' }] as Notice[]) {
      for (let end = '2026-01-01'; end < '2031-01-01'; end = addDays(end, 1)) {
        const last = latestReceipt(end, notice);
        expect(endAfterNotice(last, notice) <= end).toBe(true);
        expect(endAfterNotice(addDays(last, 1), notice) > end).toBe(true);
      }
    }
  });
  it('kennt Quartale, Wochenenden und Feiertage', () => {
    expect(quarterStart('2026-12-10')).toBe('2026-10-01');
    expect(periodEnd('2026-12-10', 'quarter')).toBe('2026-12-31');
    expect(periodEnd('2028-02-03', 'month')).toBe('2028-02-29');
    expect(workdayOnOrBefore('2026-12-27')).toBe('2026-12-24'); // So, davor 2. und 1. Weihnachtstag
    expect(workdayOnOrBefore('2027-03-29')).toBe('2027-03-25'); // Ostermontag, davor Karfreitag
    expect(workdayOnOrBefore('2026-12-10')).toBe('2026-12-10');
  });
});

describe('Fristen', () => {
  it('nennt Frist, Ende und Verlängerung', () => {
    const c = make({ start: '2026-01-01', term: yearly(12, months(3)) });
    expect(outlook(c, '2026-06-01')).toEqual({ kind: 'deadline', deadline: '2026-09-30', end: '2026-12-31', renewsUntil: '2027-12-31', missed: null });
    expect(outlook(c, '2026-09-30')).toMatchObject({ deadline: '2026-09-30' });
    expect(outlook(c, '2026-10-01')).toMatchObject({ deadline: '2027-09-30', end: '2027-12-31', missed: { deadline: '2026-09-30', end: '2026-12-31' } });
  });
  it('wechselt nach der Erstlaufzeit auf laufend kündbar', () => {
    const c = make({ start: '2025-03-15', term: thenOpen(24) });
    expect(outlook(c, '2027-01-10')).toMatchObject({ kind: 'deadline', deadline: '2027-02-14', end: '2027-03-14', renewsUntil: null });
    expect(outlook(c, '2027-02-15')).toMatchObject({ kind: 'anytime', end: '2027-03-15', missed: { deadline: '2027-02-14' } });
    expect(outlook(c, '2027-06-10')).toMatchObject({ kind: 'anytime', end: '2027-07-10' });
  });
  it('behandelt Monatsabos als laufend kündbar', () => {
    const c = make({ start: '2026-01-20', term: yearly(1, { n: 1, unit: 'days' }, 1) });
    expect(outlook(c, '2026-12-10')).toEqual({ kind: 'anytime', end: '2026-12-19', missed: null });
    expect(outlook(c, '2026-12-19')).toMatchObject({ end: '2027-01-19' });
  });
  it('nutzt ein eingetragenes Laufzeitende ohne Beginn', () => {
    const term: Term = { kind: 'renewing', firstMonths: null, firstEnd: '2024-12-31', notice: month, renewal: { kind: 'months', n: 12 } };
    expect(outlook(make({ term }), '2026-12-10')).toMatchObject({ deadline: '2027-11-30', end: '2027-12-31' });
  });
  it('berechnet unbefristete Verträge mit festen Terminen', () => {
    const open = (endsAt: 'month' | 'quarter' | 'year', notice: Notice) => make({ start: '2020-01-01', term: { kind: 'open', notice, endsAt } });
    expect(outlook(open('month', months(3)), '2026-12-10')).toMatchObject({ kind: 'anytime', end: '2027-03-31' });
    expect(outlook(open('quarter', { n: 6, unit: 'weeks' }), '2026-12-10')).toMatchObject({ kind: 'deadline', deadline: '2027-02-17', end: '2027-03-31', renewsUntil: '2027-06-30', missed: { end: '2026-12-31', deadline: '2026-11-19' } });
    expect(outlook(open('year', months(3)), '2026-12-10')).toMatchObject({ deadline: '2027-09-30', end: '2027-12-31', renewsUntil: '2028-12-31' });
  });
  it('meldet fehlende Angaben statt still nichts zu tun', () => {
    expect(outlook(make({}), '2026-12-10')).toEqual({ kind: 'incomplete', missing: ['Vertragsbeginn oder Ende der Laufzeit', 'Kündigungsfrist'] });
    expect(outlook(make({ term: { kind: 'fixed', endDate: null } }), '2026-12-10')).toMatchObject({ kind: 'incomplete' });
  });
  it('nennt nie eine Frist in der Vergangenheit, und rechtzeitige Kündigung passt immer zum Ende', () => {
    const terms: Term[] = [yearly(12, months(3)), yearly(24, month), yearly(6, { n: 2, unit: 'weeks' }, 6), thenOpen(24), thenOpen(12)];
    for (const term of terms) {
      const c = make({ start: '2024-01-31', term });
      for (let day = '2024-01-31'; day < '2029-01-01'; day = addDays(day, 1)) {
        const o = outlook(c, day);
        if (o.kind === 'deadline') {
          expect(o.deadline >= day).toBe(true);
          expect(o.end > o.deadline).toBe(true);
          if (o.renewsUntil) expect(o.renewsUntil > o.end).toBe(true);
        } else if (o.kind === 'anytime') expect(o.end > day).toBe(true);
      }
    }
  });
});

describe('Erinnerungen', () => {
  const c = make({ start: '2026-01-01', term: yearly(12, months(3)) });
  it('kommen 30, 14 und 3 Tage vorher und enden mit „Behalten“', () => {
    expect(reminders(c, '2026-06-01').map((r) => r.date)).toEqual(['2026-08-31', '2026-09-16', '2026-09-27']);
    expect(reminders(c, '2026-09-20').map((r) => r.daysBefore)).toEqual([3]);
    expect(reminders({ ...c, keptDeadline: '2026-09-30' }, '2026-06-01')).toEqual([]);
    expect(reminders({ ...c, keptDeadline: '2026-09-30' }, '2026-10-01')[0].date).toBe('2027-08-31');
  });
  it('kommen bei laufend kündbaren Verträgen einmal im Quartal', () => {
    const m = make({ createdOn: '2026-08-01', start: '2026-01-20', term: yearly(1, { n: 1, unit: 'days' }, 1) });
    expect(reminders(m, '2026-12-10')).toEqual([{ date: '2027-01-01', daysBefore: null }]);
    expect(quarterlyCheckDue(m, '2026-09-30')).toBe(false);
    expect(quarterlyCheckDue(m, '2026-10-01')).toBe(true);
    expect(quarterlyCheckDue({ ...m, reviewedOn: '2026-10-02' }, '2026-12-31')).toBe(false);
    expect(quarterlyCheckDue({ ...m, reviewedOn: '2026-10-02' }, '2027-01-01')).toBe(true);
    expect(quarterlyCheckDue({ ...m, quarterlyCheck: false }, '2027-01-01')).toBe(false);
  });
  it('zeigen verstrichene Fristen 30 Tage lang, außer sie waren entschieden oder älter als die Erfassung', () => {
    expect(recentlyMissed(c, '2026-10-05')).toMatchObject({ deadline: '2026-09-30' });
    expect(recentlyMissed(c, '2026-11-05')).toBeNull();
    expect(recentlyMissed({ ...c, keptDeadline: '2026-09-30' }, '2026-10-05')).toBeNull();
    expect(recentlyMissed({ ...c, createdOn: '2026-10-02' }, '2026-10-05')).toBeNull();
  });
  it('schweigen nach Kündigung; nach dem Enddatum gilt der Vertrag als beendet', () => {
    const x = { ...c, cancellation: { sentOn: '2026-09-01', endsOn: '2026-12-31' } };
    expect(reminders(x, '2026-09-10')).toEqual([]);
    expect(status(x, '2026-12-31')).toBe('cancelled');
    expect(status(x, '2027-01-01')).toBe('ended');
  });
});

describe('Kosten', () => {
  it('rechnet auf das Jahr um und nimmt nur den eigenen Anteil', () => {
    expect(yearlyCents(make({ amountCents: 2700, interval: 'quarterly' }))).toBe(10800);
    expect(yearlyCents(make({ amountCents: 1400, ownShareCents: 700 }))).toBe(8400);
    expect(yearlyCents(make({ amountCents: 9900, interval: 'once' }))).toBe(0);
  });
  it('zählt gekündigte Verträge bis zum Ende mit, beendete und künftige nicht', () => {
    const base = { amountCents: 1000, category: 'A' };
    const s = costSummary(
      [
        make({ ...base, cancellation: { sentOn: null, endsOn: '2026-12-31' } }),
        make({ ...base, cancellation: { sentOn: null, endsOn: '2026-12-09' } }),
        make({ ...base, start: '2027-01-01' }),
        make({ ...base, category: 'B', amountCents: null }),
      ],
      '2026-12-10',
    );
    expect(s.yearly).toBe(12000);
    expect(s.byCategory.map((g) => g.key)).toEqual(['A', 'B']);
    expect(s.withoutAmount).toBe(1);
  });
});

describe('Kalender', () => {
  const today = '2026-06-01';
  const c = make({ id: 'abc', name: 'Strom, Gas; Öl', start: '2026-01-01', term: yearly(12, months(3)), amountCents: 12345, customerNo: 'GEHEIM' });
  it('merkt, wenn der übernommene Termin nicht mehr stimmt', () => {
    expect(calendarState(c, today)).toBe('none');
    const copied = { ...c, calendar: wantedCopy(c, today) };
    expect(calendarState(copied, today)).toBe('current');
    expect(calendarState({ ...copied, start: '2026-02-01' }, today)).toBe('changed');
    expect(calendarState({ ...copied, reminderDays: [7] }, today)).toBe('changed');
    expect(calendarState({ ...copied, name: 'Neu' }, today)).toBe('changed');
    expect(calendarState(copied, '2026-10-01')).toBe('next');
    expect(calendarState({ ...copied, cancellation: { sentOn: null, endsOn: '2026-12-31' } }, today)).toBe('remove');
    expect(wantedCopy(copied, today)?.sequence).toBe(1);
    expect(calendarState({ ...copied, keptDeadline: '2026-09-30' }, today)).toBe('none');
  });
  it('mahnt fehlende Einträge erst an, wenn der Kalender genutzt wird', () => {
    const copied = { ...c, id: 'x', calendar: wantedCopy(c, today) };
    expect(calendarTodos([c], today)).toEqual([]);
    expect(calendarTodos([c, copied], today)).toEqual([c]);
  });
  it('schreibt eine gültige Datei ohne Kosten und Kundennummer', () => {
    const ics = buildIcs([c], today, false, new Date('2026-06-01T08:00:00Z'));
    expect(ics).toContain('DTSTART;VALUE=DATE:20260930\r\n');
    expect(ics).toContain('SUMMARY:Kündigungsfrist: Strom\\, Gas\\; Öl');
    expect(ics.match(/TRIGGER:.*/g)?.map((s) => s.trim())).toEqual(['TRIGGER:-P29DT15H', 'TRIGGER:-P13DT15H', 'TRIGGER:-P2DT15H']);
    expect(ics).not.toMatch(/GEHEIM|123/);
    expect(ics).not.toContain('quartals-check');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});

describe('Quartalstermin im Kalender', () => {
  it('steht auch dann in der Datei, wenn kein Vertrag eine feste Frist hat', () => {
    const open = make({ start: '2024-01-01', term: { kind: 'open', notice: month, endsAt: 'any' } });
    expect(needsQuarterlyCheck([open], '2026-12-10')).toBe(true);
    expect(needsQuarterlyCheck([{ ...open, quarterlyCheck: false }], '2026-12-10')).toBe(false);
    const ics = buildIcs([], '2026-12-10', true);
    expect(ics).toContain('DTSTART;VALUE=DATE:20270101\r\n');
    expect(ics).toContain('RRULE:FREQ=MONTHLY;INTERVAL=3\r\n');
    expect(ics).toContain('TRIGGER:PT9H\r\n');
  });
});

describe('Klauselprüfung', () => {
  const problems = (data: Partial<Contract>) => checkClauses(make(data)).filter((f) => f.level === 'problem').map((f) => f.norm);
  it('unterscheidet Verträge vor und ab dem 1. März 2022', () => {
    const term = yearly(24, months(3));
    expect(problems({ start: '2022-02-28', term })).toEqual([]);
    expect(problems({ start: '2022-03-01', term })).toEqual(['§ 309 Nr. 9 b BGB', '§ 309 Nr. 9 c BGB']);
    expect(problems({ start: '2022-03-15', signedOn: '2022-02-20', term })).toEqual([]);
    expect(problems({ start: '2021-01-01', term: yearly(36, months(4), 24) })).toEqual(['§ 309 Nr. 9 a BGB a. F.', '§ 309 Nr. 9 b BGB a. F.', '§ 309 Nr. 9 c BGB a. F.']);
  });
  it('lässt übliche heutige Klauseln und Monatsabos durch', () => {
    expect(problems({ start: '2025-01-01', term: thenOpen(24) })).toEqual([]);
    expect(problems({ start: '2025-01-01', term: yearly(1, { n: 1, unit: 'days' }, 1) })).toEqual([]);
    expect(problems({ start: '2025-01-01', term: thenOpen(12, { n: 4, unit: 'weeks' }) })).toEqual([]);
  });
  it('wendet die Sonderregeln für Telefon, Versicherung und Miete an', () => {
    expect(problems({ lawKind: 'telecom', start: '2025-01-01', term: yearly(24, month) })).toEqual(['§ 56 Abs. 3 TKG']);
    expect(problems({ lawKind: 'insurance', start: '2025-01-01', term: yearly(12, months(3)) })).toEqual([]);
    expect(problems({ lawKind: 'insurance', start: '2025-01-01', term: yearly(12, months(4), 24) })).toEqual(['§ 11 Abs. 1 VVG', '§ 11 Abs. 3 VVG']);
    expect(problems({ lawKind: 'rent', term: { kind: 'open', notice: months(6), endsAt: 'month' } })).toEqual(['§ 573c Abs. 1, 4 BGB']);
    expect(checkClauses(make({ lawKind: 'none', term: yearly(60, months(6)) }))).toEqual([]);
  });
  it('gibt an Claude weder Namen noch Nummern weiter', () => {
    const text = claudePrompt(make({ name: 'NAME', provider: 'ANBIETER', customerNo: 'KUNDE', contractNo: 'VERTRAG', notes: 'NOTIZ', start: '2025-01-01', term: yearly(24, months(3)) }));
    expect(text).toContain('24 Monate');
    expect(text).not.toMatch(/NAME|ANBIETER|KUNDE|VERTRAG|NOTIZ/);
  });
});

describe('Vorlagen und Beispieldaten', () => {
  it('Vorlagen lösen bei heutigem Beginn keinen Klauselfehler aus, außer dem Jahresabo mit fester Verlängerung', () => {
    const flagged = TEMPLATES.filter((t) => checkClauses(make({ start: '2026-12-10', ...t.preset('2026-12-10') })).some((f) => f.level === 'problem'));
    expect(flagged.map((t) => t.id)).toEqual(['app']);
  });
  it('Beispieldaten zeigen an jedem Tag des Jahres die gewünschten Fristen', () => {
    for (let day = '2026-12-10'; day < '2028-01-01'; day = addDays(day, 1)) {
      const [gym, home] = sampleContracts(day).map((c) => outlook(c, day));
      for (const [o, days] of [[gym, 12], [home, 27]] as const) {
        expect(o.kind).toBe('deadline');
        if (o.kind === 'deadline') expect(Math.abs(daysBetween(day, o.deadline) - days)).toBeLessThanOrEqual(3);
      }
    }
  });
});
