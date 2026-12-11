import { describe, expect, it } from 'vitest';
import { buildIcs, calendarState, wantedCopy } from './calendar';
import { cancelLetter, confirmationDates } from './cancellation';
import { costSummary } from './costs';
import { outlook, recentlyMissed, reminders } from './outlook';
import { noticePlan } from './plan';
import { emptyContract } from './templates';
import type { Contract } from './types';

// Sieben Tage kostenlos vom 10. bis 16.12., danach ein Jahr
const app: Contract = {
  ...emptyContract('2026-12-10'), id: 'p1', name: 'App', start: '2026-12-10', amountCents: 6000, interval: 'yearly', reminderDays: [60],
  trial: { end: '2026-12-16', noticeDays: 1 },
  term: { kind: 'renewing', firstMonths: 12, firstEnd: null, notice: { n: 1, unit: 'months' }, renewal: { kind: 'open', notice: { n: 1, unit: 'months' } } },
};

describe('Probezeit', () => {
  it('endet vor Beginn der Kosten, danach gilt die bezahlte Laufzeit', () => {
    expect(outlook(app, '2026-12-10')).toEqual({ kind: 'deadline', deadline: '2026-12-15', end: '2026-12-16', renewsUntil: '2027-12-16', missed: null, trial: true });
    expect(outlook(app, '2026-12-15')).toMatchObject({ trial: true });
    const paid = outlook(app, '2026-12-16');
    expect(paid).toMatchObject({ kind: 'deadline', deadline: '2027-11-16', end: '2027-12-16', missed: { deadline: '2026-12-15' } });
    expect(paid).not.toHaveProperty('trial');
  });

  it('warnt 3 Tage, 1 Tag vorher und am letzten Tag, auch bei eigenen Erinnerungstagen', () => {
    expect(reminders(app, '2026-12-10').map((r) => r.date)).toEqual(['2026-12-12', '2026-12-14', '2026-12-15']);
    expect(reminders({ ...app, keptDeadline: '2026-12-15' }, '2026-12-10')).toEqual([]);
    const plan = noticePlan([app], '2026-12-10', null);
    expect(plan.slice(0, 4).map((p) => p.due)).toEqual(['2026-12-12', '2026-12-14', '2026-12-15', '2027-09-17']);
    expect(plan[1]).toMatchObject({ title: 'Probezeit endet: App', body: 'Kündige bis 15. Dezember 2026, sonst kostet es ab 17. Dezember 2026 Geld.' });
    expect(plan[3].title).toBe('Kündigungsfrist: App');
  });

  it('meldet eine verpasste Probezeit, aber nicht nach „Behalten“', () => {
    expect(recentlyMissed(app, '2026-12-17')).toMatchObject({ deadline: '2026-12-15' });
    expect(recentlyMissed({ ...app, keptDeadline: '2026-12-15' }, '2026-12-17')).toBeNull();
  });

  it('kostet erst nach der Probezeit', () => {
    expect(costSummary([app], '2026-12-16')).toMatchObject({ yearly: 0, trialYearly: 6000, trialCount: 1 });
    expect(costSummary([app], '2026-12-17')).toMatchObject({ yearly: 6000, trialCount: 0 });
    const cancelled = { ...app, cancellation: { sentOn: '2026-12-11', endsOn: '2026-12-16' } };
    expect(costSummary([cancelled], '2026-12-12')).toMatchObject({ yearly: 0, trialCount: 0 });
  });

  it('steht mit eigenem Titel im Kalender und im Schreiben', () => {
    const ics = buildIcs([app], '2026-12-10', false);
    expect(ics).toContain('SUMMARY:Probeabo kündigen: App');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261215');
    expect(calendarState({ ...app, calendar: wantedCopy(app, '2026-12-10') }, '2026-12-11')).toBe('current');
    expect(cancelLetter(app, '2026-12-16').body).toContain('zum 16. Dezember 2026');
  });

  it('fragt auch bei Kündigung am letzten Tag noch nach der Bestätigung', () => {
    const c: Contract = { ...app, cancellation: { sentOn: '2026-12-15', endsOn: '2026-12-16', via: 'email' } };
    expect(confirmationDates(c)).toEqual(['2026-12-16']);
  });

  it('funktioniert ohne Angaben zur bezahlten Laufzeit', () => {
    const bare: Contract = { ...app, term: emptyContract('2026-12-10').term };
    expect(outlook(bare, '2026-12-10')).toMatchObject({ kind: 'deadline', renewsUntil: null, trial: true });
    expect(outlook(bare, '2026-12-20').kind).toBe('incomplete');
  });
});
