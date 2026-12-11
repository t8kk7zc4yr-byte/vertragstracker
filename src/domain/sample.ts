import { addDays, addMonths, periodEnd, latestReceipt, quarterStart } from './dates';
import { emptyContract } from './templates';
import type { Contract, ISODate, Term } from './types';

/** Erfundene Beispielverträge, deren Termine sich nach dem heutigen Tag richten. */
export function sampleContracts(today: ISODate): Contract[] {
  const month = { n: 1, unit: 'months' } as const;
  const longAgo = addDays(quarterStart(today), -40);
  const make = (data: Partial<Contract>): Contract => ({ ...emptyContract(today), createdOn: longAgo, ...data });

  /** Beginn so gewählt, dass die Kündigungsfrist in etwa `days` Tagen abläuft. */
  const startFor = (days: number, months: number, notice: { n: number; unit: 'days' | 'months' }): ISODate => {
    let start = addMonths(addDays(today, days), notice.unit === 'months' ? notice.n - months : -months);
    while (latestReceipt(addDays(addMonths(start, months), -1), notice) < addDays(today, days)) start = addDays(start, 1);
    return start;
  };
  const thenMonthly = (firstMonths: number): Term => ({
    kind: 'renewing', firstMonths, firstEnd: null, notice: month, renewal: { kind: 'open', notice: month },
  });

  const gymNotice = { n: 1, unit: 'months' } as const;
  const insuranceNotice = { n: 3, unit: 'months' } as const;

  return [
    make({
      name: 'Fitnessstudio', provider: 'Kraftwerk Nord', category: 'Fitness & Freizeit', amountCents: 3490,
      start: startFor(12, 12, gymNotice), term: thenMonthly(12), payment: 'Girokonto', importance: 'useful',
      customerNo: 'M-20418', providerEmail: 'service@kraftwerk-nord.example', providerAddress: 'Hafenstraße 12\n20457 Hamburg', cancelVia: 'Kündigungsbutton auf der Webseite',
    }),
    make({
      name: 'Hausratversicherung', provider: 'Musterschutz AG', category: 'Versicherung', amountCents: 9480, interval: 'yearly',
      start: startFor(27, 12, insuranceNotice), lawKind: 'insurance', payment: 'Girokonto', importance: 'useful', taxRelevant: false,
      term: { kind: 'renewing', firstMonths: 12, firstEnd: null, notice: insuranceNotice, renewal: { kind: 'months', n: 12 } },
      contractNo: 'HR-771-204', providerAddress: 'Ringallee 5\n50667 Köln', cancelVia: 'Per Brief oder E-Mail',
    }),
    make({
      name: 'Zeitschrift „Werkraum“', provider: 'Blattwerk Verlag', category: 'Streaming & Medien', amountCents: 2700, interval: 'quarterly',
      start: startFor(75, 12, insuranceNotice), payment: 'Kreditkarte', importance: 'dispensable',
      term: { kind: 'renewing', firstMonths: 12, firstEnd: null, notice: insuranceNotice, renewal: { kind: 'months', n: 12 } },
    }),
    make({
      name: 'Miete', provider: 'Hausverwaltung Beispiel', category: 'Wohnen', amountCents: 92000, ownShareCents: 46000,
      start: addMonths(today, -31), lawKind: 'rent', payment: 'Girokonto', importance: 'necessary', quarterlyCheck: false,
      term: { kind: 'open', notice: { n: 3, unit: 'months' }, endsAt: 'month' },
    }),
    make({
      name: 'Strom', provider: 'Stadtstrom Muster', category: 'Energie', amountCents: 7400, ownShareCents: 3700,
      start: startFor(140, 12, gymNotice), payment: 'Girokonto', importance: 'necessary', term: thenMonthly(12), customerNo: '4400 1182',
      prices: [
        { from: null, amountCents: 7400, ownShareCents: 3700, interval: 'monthly' },
        { from: addDays(periodEnd(addDays(today, 25), 'month'), 1), amountCents: 8600, ownShareCents: 4300, interval: 'monthly', byProvider: true, announcedOn: addDays(today, -5) },
      ],
    }),
    make({
      name: 'Handyvertrag', provider: 'Funkhaus Mobil', category: 'Mobilfunk & Internet', amountCents: 1999,
      start: addMonths(today, -30), lawKind: 'telecom', payment: 'Girokonto', importance: 'necessary', term: thenMonthly(24), taxRelevant: true,
    }),
    make({
      name: 'Filmabo', provider: 'Lichtspiel+', category: 'Streaming & Medien', amountCents: 1399, ownShareCents: 700,
      start: addMonths(today, -14), payment: 'Kreditkarte', importance: 'dispensable',
      prices: [
        { from: null, amountCents: 1199, ownShareCents: 600, interval: 'monthly' },
        { from: addMonths(today, -4), amountCents: 1399, ownShareCents: 700, interval: 'monthly', byProvider: true },
      ],
      term: { kind: 'renewing', firstMonths: 1, firstEnd: null, notice: { n: 1, unit: 'days' }, renewal: { kind: 'months', n: 1 } },
    }),
    make({
      name: 'Sprachkurs-App', provider: 'Wortschatz', category: 'Software & Apps', amountCents: 5999, interval: 'yearly',
      start: addDays(today, -4), payment: 'Kreditkarte', importance: 'dispensable', trial: { end: addDays(today, 2), noticeDays: 1 },
      term: { kind: 'renewing', firstMonths: 12, firstEnd: null, notice: { n: 1, unit: 'days' }, renewal: { kind: 'open', notice: month } },
    }),
    make({
      name: 'Laptop-Leasing', provider: 'Gerätepark GmbH', category: 'Finanzen', amountCents: 4150,
      start: addMonths(today, -22), payment: 'Girokonto', importance: 'useful', taxRelevant: true, lawKind: 'none',
      term: { kind: 'fixed', endDate: addDays(today, 48) },
    }),
    make({ name: 'Haftpflicht', provider: 'Musterschutz AG', category: 'Versicherung', amountCents: 6200, interval: 'yearly', lawKind: 'insurance', importance: 'necessary' }),
    make({
      name: 'Musikabo', provider: 'Klangraum', category: 'Streaming & Medien', amountCents: 1099, start: addMonths(today, -20), payment: 'Kreditkarte',
      term: { kind: 'open', notice: { n: 1, unit: 'months' }, endsAt: 'any' }, importance: 'dispensable',
      cancellation: { sentOn: addDays(today, -8), endsOn: addDays(today, 24), via: 'email' },
    }),
    make({
      name: 'Altes Internet', provider: 'Leitung 24', category: 'Mobilfunk & Internet', amountCents: 3495, start: addMonths(today, -40), lawKind: 'telecom',
      term: thenMonthly(24), cancellation: { sentOn: addDays(today, -80), endsOn: addDays(today, -45), via: 'online', confirmedOn: addDays(today, -80) },
    }),
  ];
}
