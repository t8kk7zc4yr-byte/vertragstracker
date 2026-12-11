import { describe, expect, it } from 'vitest';
import { backupDue, noticePlan } from './plan';
import { emptyContract } from './templates';
import type { Contract } from './types';

const today = '2026-12-10';
const make = (over: Partial<Contract>): Contract => ({ ...emptyContract(today), id: 'c1', name: 'Gym', start: '2026-01-01', ...over });
const yearly = make({ term: { kind: 'renewing', firstMonths: 12, firstEnd: null, notice: { n: 1, unit: 'months' }, renewal: { kind: 'months', n: 12 } } });

describe('Erinnerungsplan', () => {
  it('plant auch die nächste Verlängerung und überspringt „Behalten“', () => {
    const plan = noticePlan([yearly], today, null);
    expect(plan.map((p) => p.due)).toEqual(['2027-10-31', '2027-11-16', '2027-11-27', '2028-10-31', '2028-11-16', '2028-11-27'].filter((d) => d <= '2028-12-10'));
    expect(new Set(plan.map((p) => p.key)).size).toBe(plan.length);
    expect(noticePlan([{ ...yearly, keptDeadline: '2027-11-30' }], today, null).every((p) => p.due > '2028-01-01')).toBe(true);
  });

  it('fasst laufend kündbare Verträge je Quartal zusammen', () => {
    const open = make({ term: { kind: 'open', notice: { n: 1, unit: 'months' }, endsAt: 'any' }, quarterlyCheck: true });
    const plan = noticePlan([open, { ...open, id: 'c2' }], today, null);
    expect(plan[0]).toMatchObject({ due: '2027-01-01', title: 'Quartals-Check' });
    expect(plan).toHaveLength(8);
    expect(noticePlan([{ ...open, cancellation: { sentOn: today, endsOn: '2027-01-31', confirmedOn: today } }], today, null)).toEqual([]);
  });

  it('erinnert einen Monat nach der letzten Sicherung', () => {
    expect(noticePlan([yearly], today, '2026-12-01').find((p) => p.title === 'Sicherung fällig')?.due).toBe('2026-12-31');
    expect(backupDue([yearly], today, null)).toBe(true);
    expect(backupDue([yearly], today, '2026-12-01')).toBe(false);
    expect(backupDue([yearly], '2026-12-31', '2026-12-01')).toBe(true);
    expect(backupDue([], today, null)).toBe(false);
  });
});
