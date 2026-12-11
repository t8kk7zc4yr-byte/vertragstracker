import type { Contract, ISODate, Term } from './types';

export interface Template {
  id: string;
  label: string;
  /** Fragt nach dem Ende der kostenlosen Zeit. */
  trial?: true;
  preset: (today: ISODate) => Partial<Contract>;
}

const month = { n: 1, unit: 'months' } as const;
const thenMonthly = (firstMonths: number): Term => ({
  kind: 'renewing', firstMonths, firstEnd: null, notice: month, renewal: { kind: 'open', notice: month },
});
const renewing = (firstMonths: number, notice: { n: number; unit: 'days' | 'weeks' | 'months' }): Term => ({
  kind: 'renewing', firstMonths, firstEnd: null, notice, renewal: { kind: 'months', n: firstMonths },
});

export const TEMPLATES: Template[] = [
  { id: 'mobile', label: 'Handyvertrag', preset: () => ({ category: 'Mobilfunk & Internet', lawKind: 'telecom', term: thenMonthly(24) }) },
  { id: 'internet', label: 'Internet', preset: () => ({ category: 'Mobilfunk & Internet', lawKind: 'telecom', term: thenMonthly(24) }) },
  { id: 'energy', label: 'Strom oder Gas', preset: () => ({ category: 'Energie', lawKind: 'general', importance: 'necessary', term: thenMonthly(12) }) },
  { id: 'rent', label: 'Miete', preset: () => ({ category: 'Wohnen', lawKind: 'rent', importance: 'necessary', term: { kind: 'open', notice: { n: 3, unit: 'months' }, endsAt: 'month' } }) },
  { id: 'insurance', label: 'Versicherung', preset: () => ({ category: 'Versicherung', lawKind: 'insurance', interval: 'yearly', term: renewing(12, { n: 3, unit: 'months' }) }) },
  {
    id: 'car',
    label: 'Kfz-Versicherung',
    preset: (today) => ({
      category: 'Versicherung', lawKind: 'insurance', interval: 'yearly',
      term: { kind: 'renewing', firstMonths: null, firstEnd: `${today.slice(0, 4)}-12-31`, notice: month, renewal: { kind: 'months', n: 12 } },
    }),
  },
  { id: 'streaming', label: 'Streaming', preset: () => ({ category: 'Streaming & Medien', lawKind: 'general', term: renewing(1, { n: 1, unit: 'days' }) }) },
  { id: 'trial', label: 'Probeabo', trial: true, preset: () => ({ category: 'Software & Apps', lawKind: 'general', term: renewing(1, { n: 1, unit: 'days' }) }) },
  { id: 'app', label: 'App- oder Jahresabo', preset: () => ({ category: 'Software & Apps', lawKind: 'general', interval: 'yearly', term: renewing(12, { n: 1, unit: 'days' }) }) },
  { id: 'gym', label: 'Fitnessstudio', preset: () => ({ category: 'Fitness & Freizeit', lawKind: 'general', term: thenMonthly(12) }) },
  { id: 'fixed', label: 'Befristeter Vertrag', preset: () => ({ term: { kind: 'fixed', endDate: null } }) },
];

export function emptyContract(today: ISODate): Contract {
  return {
    id: crypto.randomUUID(),
    name: '', provider: '', providerAddress: '', providerEmail: '', category: 'Sonstiges',
    amountCents: null, interval: 'monthly', ownShareCents: null, prices: [], payment: '',
    start: null, signedOn: null,
    term: { kind: 'renewing', firstMonths: null, firstEnd: null, notice: null, renewal: { kind: 'open', notice: month } },
    customerNo: '', contractNo: '', cancelVia: '', notes: '',
    taxRelevant: false, importance: null, lawKind: 'general',
    reminderDays: null, quarterlyCheck: true,
    keptDeadline: null, reviewedOn: null, cancellation: null, calendar: null, trial: null,
    createdOn: today,
  };
}
