import { describe, expect, it } from 'vitest';
import { deadlineOfCancellation, specialLetter } from './cancellation';
import { costSummary, recentPriceChanges } from './costs';
import { noticePlan } from './plan';
import { addPrice, correctCurrentPrice, keepDespiteIncrease, openIncrease, priceAt, priceChanges, priceList, removePrice, specialEnd, specialRight, withCurrentPrice } from './price';
import { emptyContract } from './templates';
import type { Contract, Price } from './types';

const today = '2026-12-11';
const power: Contract = {
  ...emptyContract('2026-01-01'), id: 'e1', name: 'Strom', category: 'Energie', amountCents: 5000, start: '2026-01-01',
  term: { kind: 'renewing', firstMonths: 24, firstEnd: null, notice: { n: 1, unit: 'months' }, renewal: { kind: 'open', notice: { n: 1, unit: 'months' } } },
};
const rise: Price = { from: '2027-02-01', amountCents: 6000, ownShareCents: null, interval: 'monthly', byProvider: true, announcedOn: '2026-12-10' };

describe('Preisverlauf', () => {
  it('gilt ab dem eingetragenen Tag von selbst', () => {
    const c = addPrice(power, rise, today);
    expect(c.amountCents).toBe(5000);
    expect(withCurrentPrice(c, '2027-01-31').amountCents).toBe(5000);
    expect(withCurrentPrice(c, '2027-02-01').amountCents).toBe(6000);
    expect(costSummary([withCurrentPrice(c, '2027-02-01')], '2027-02-01').yearly).toBe(72000);
    expect(priceChanges(c)).toMatchObject([{ yearly: 12000, before: { amountCents: 5000 } }]);
  });

  it('ersetzt denselben Tag, korrigiert den heutigen Preis und lässt sich zurücknehmen', () => {
    const c = addPrice(addPrice(power, rise, today), { ...rise, amountCents: 5500 }, today);
    expect(priceList(c).map((p) => p.amountCents)).toEqual([5000, 5500]);
    const fixed = correctCurrentPrice({ ...c, amountCents: 4900 }, today);
    expect(priceList(fixed).map((p) => p.amountCents)).toEqual([4900, 5500]);
    const undone = removePrice(fixed, '2027-02-01', today);
    expect(undone).toMatchObject({ amountCents: 4900, prices: [] });
    const past = addPrice(power, { ...rise, from: '2026-06-01' }, today);
    expect(past.amountCents).toBe(6000);
    expect(removePrice(past, '2026-06-01', today).amountCents).toBe(5000);
  });

  it('rechnet über verschiedene Zahlungsabstände', () => {
    const c = addPrice(power, { ...rise, amountCents: 60000, interval: 'yearly' }, today);
    expect(priceChanges(c)[0].yearly).toBe(0);
    expect(openIncrease(c, today)).toBeNull();
    expect(priceAt(priceList(power), '2020-01-01')?.amountCents).toBe(5000);
  });

  it('zeigt Änderungen der letzten zwölf Monate und angekündigte', () => {
    const c = addPrice(addPrice(power, rise, today), { ...rise, from: '2025-06-01', amountCents: 4800 }, today);
    expect(recentPriceChanges([c], today).map((x) => x.price.from)).toEqual(['2027-02-01']);
    expect(recentPriceChanges([{ ...c, cancellation: { sentOn: today, endsOn: '2027-01-31' } }], today)).toEqual([]);
  });
});

describe('Sonderkündigung nach Preiserhöhung', () => {
  const right = (data: Partial<Contract>) => specialRight({ ...power, ...data }, rise);
  it('kennt die Fristen je Vertragsart', () => {
    expect(right({})).toMatchObject({ deadline: '2027-01-31', norm: '§ 41 Abs. 5 EnWG' });
    expect(right({ lawKind: 'telecom' })).toMatchObject({ deadline: '2027-03-10', norm: '§ 57 Abs. 1 TKG' });
    expect(right({ lawKind: 'insurance' })).toMatchObject({ deadline: '2027-01-10', norm: '§ 40 Abs. 1 VVG' });
    expect(right({ lawKind: 'rent' })).toMatchObject({ deadline: '2027-02-28', norm: '§ 561 Abs. 1 BGB' });
    expect(right({ category: 'Streaming & Medien' })).toBeNull();
    expect(specialRight({ ...power, lawKind: 'telecom' }, { from: '2027-02-01' })).toBeNull();
  });
  it('endet frühestens mit der Erhöhung, bei der Miete zwei Monate nach der Frist', () => {
    expect(specialEnd(power, rise, today)).toBe('2027-01-31');
    expect(specialEnd({ ...power, lawKind: 'telecom' }, rise, '2027-03-01')).toBe('2027-03-01');
    expect(specialEnd({ ...power, lawKind: 'rent' }, rise, today)).toBe('2027-04-30');
  });
  it('erinnert bis zur Entscheidung und schweigt nach „Behalten“ oder Kündigung', () => {
    const c = addPrice(power, rise, today);
    const pushes = (x: Contract) => noticePlan([x], today, null).filter((p) => p.title.startsWith('Preiserhöhung')).map((p) => p.due);
    expect(pushes(c)).toEqual(['2027-01-17', '2027-01-28', '2027-01-31']);
    expect(pushes(keepDespiteIncrease(c, '2027-02-01'))).toEqual([]);
    expect(openIncrease(c, '2027-02-01')).toBeNull();
    const x = { ...c, cancellation: { sentOn: today, endsOn: '2027-01-31', specialDeadline: '2027-01-31' } };
    expect(pushes(x)).toEqual([]);
    expect(deadlineOfCancellation(x)).toBe('2027-01-31');
  });
  it('meldet selbst gewählte Änderungen und Senkungen nicht', () => {
    expect(openIncrease(addPrice(power, { ...rise, byProvider: false }, today), today)).toBeNull();
    expect(openIncrease(addPrice(power, { ...rise, amountCents: 4000 }, today), today)).toBeNull();
    expect(openIncrease(addPrice({ ...power, category: 'Sonstiges' }, rise, today), today)).toMatchObject({ right: null });
  });
  it('schreibt den Grund und kündigt hilfsweise ordentlich', () => {
    const body = specialLetter(power, '2027-02-01', '§ 41 Abs. 5 EnWG', '2027-01-31').body;
    expect(body).toContain('Preiserhöhung zum 1. Februar 2027');
    expect(body).toContain('mit Ablauf des 31. Januar 2027, hilfsweise ordentlich');
  });
});
