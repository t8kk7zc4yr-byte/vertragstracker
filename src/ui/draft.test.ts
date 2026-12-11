import { expect, it } from 'vitest';
import { sampleContracts } from '../domain/sample';
import { emptyContract, TEMPLATES } from '../domain/templates';
import { fromDraft, parseDays, toDraft } from './draft';

const today = '2026-12-10';

it('Bearbeiten ohne Änderung lässt jeden Vertrag unverändert', () => {
  for (const c of sampleContracts(today)) {
    const { contract, errors } = fromDraft(toDraft(c), c);
    expect(errors).toEqual({});
    expect(contract).toEqual(c);
  }
});

it('übernimmt jede Vorlage mit nur Name und Kosten', () => {
  for (const t of TEMPLATES) {
    const base = { ...emptyContract(today), ...t.preset(today) };
    const { contract, errors } = fromDraft({ ...toDraft(base), name: 'X', amount: '5', trialEnd: '2026-12-16', trial: !!t.trial }, base);
    expect(!!contract.trial).toBe(!!t.trial);
    expect(errors).toEqual({});
    expect(contract.term).toEqual(base.term);
  }
});

it('nennt fehlende und unlesbare Angaben beim Feld', () => {
  const base = emptyContract(today);
  const errorsFor = (change: object) => Object.keys(fromDraft({ ...toDraft(base), name: 'X', amount: '10', ...change }, base).errors);
  expect(errorsFor({})).toEqual([]);
  expect(errorsFor({ name: ' ', amount: '' })).toEqual(['name', 'amount']);
  expect(errorsFor({ shared: true, share: '12' })).toEqual(['share']);
  expect(errorsFor({ noticeN: 'drei' })).toEqual(['noticeN']);
  expect(errorsFor({ renewalKind: 'months', renewalMonths: '0' })).toEqual(['renewalMonths']);
  expect(errorsFor({ termKind: 'fixed', start: '2026-05-01', endDate: '2026-04-01' })).toEqual(['endDate']);
  expect(errorsFor({ ownReminders: true, reminderDays: 'bald' })).toEqual(['reminderDays']);
  expect(errorsFor({ trial: true })).toEqual(['trialEnd']);
  expect(errorsFor({ trial: true, start: '2026-12-10', trialEnd: '2026-12-01' })).toEqual(['trialEnd']);
  expect(errorsFor({ trial: true, trialEnd: '2026-12-16', termKind: 'fixed', endDate: '2026-12-10' })).toEqual(['endDate']);
  expect(parseDays('60, 30;7')).toEqual([60, 30, 7]);
});
