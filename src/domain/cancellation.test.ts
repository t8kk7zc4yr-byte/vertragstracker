import { describe, expect, it } from 'vitest';
import { cancelLetter, confirmationDates, confirmationDue, followUpLetter, guessVia } from './cancellation';
import { cancelForm } from './law';
import { letterPdf, unprintable } from './pdf';
import { noticePlan } from './plan';
import { emptyContract } from './templates';
import type { Contract } from './types';

const today = '2026-12-10';
// Frist 30.11.2027, Ende 31.12.2027
const gym: Contract = {
  ...emptyContract(today), id: 'c1', name: 'Gym', contractNo: 'A-1', start: '2026-01-01',
  term: { kind: 'renewing', firstMonths: 12, firstEnd: null, notice: { n: 1, unit: 'months' }, renewal: { kind: 'months', n: 12 } },
};
const cancelled = (x: Partial<NonNullable<Contract['cancellation']>>): Contract => ({ ...gym, cancellation: { sentOn: today, endsOn: '2027-12-31', via: 'email', ...x } });

describe('Bestätigung nachverfolgen', () => {
  it('fragt nach einer Woche und noch einmal kurz vor der Frist', () => {
    const c = cancelled({});
    expect(confirmationDates(c)).toEqual(['2026-12-17', '2026-12-24', '2026-12-31', '2027-11-27']);
    expect(confirmationDue(c, '2026-12-16')).toBe(false);
    expect(confirmationDue(c, '2026-12-17')).toBe(true);
    expect(confirmationDue(cancelled({ askedOn: '2026-12-17' }), '2026-12-20')).toBe(false);
    expect(confirmationDue(cancelled({ askedOn: '2026-12-17' }), '2026-12-24')).toBe(true);
  });

  it('meldet sich bei knapper Kündigung spätestens am Tag der Frist', () => {
    const c = cancelled({ sentOn: '2027-11-28', via: 'letter' });
    expect(confirmationDates(c)[0]).toBe('2027-11-30');
    expect(noticePlan([c], '2027-11-28', null)[0].body).toContain('nur noch bis 30. November 2027');
  });

  it('schweigt nach der Bestätigung, nach Vertragsende und ohne Kündigungsdatum', () => {
    expect(confirmationDates(cancelled({ confirmedOn: today }))).toEqual([]);
    expect(confirmationDue(cancelled({ endsOn: '2026-12-31' }), '2027-01-01')).toBe(false);
    expect(confirmationDates(cancelled({ sentOn: null }))).toEqual([]);
    expect(noticePlan([cancelled({ confirmedOn: today })], today, null)).toEqual([]);
  });

  it('plant die Nachfragen als Push-Nachricht', () => {
    const plan = noticePlan([cancelled({})], today, null);
    expect(plan.map((p) => p.due)).toEqual(['2026-12-17', '2026-12-24', '2026-12-31', '2027-11-27']);
    expect(plan[0].title).toBe('Bestätigung fehlt: Gym');
  });
});

describe('Kündigungsschreiben', () => {
  it('nennt Vertrag, Datum und Hilfsantrag', () => {
    const l = cancelLetter(gym, '2027-12-31');
    expect(l.subject).toBe('Kündigung: Gym, Vertragsnummer A-1');
    expect(l.body).toContain('zum 31. Dezember 2027, hilfsweise zum nächstmöglichen Zeitpunkt');
    expect(cancelLetter(gym, null).body).toContain('fristgerecht zum nächstmöglichen Zeitpunkt');
    expect(followUpLetter(cancelled({}), '2026-12-17').body).toContain('bis zum 24. Dezember 2026');
  });

  it('verlangt für die Wohnung Papier und wählt den Weg passend vor', () => {
    expect(cancelForm({ ...gym, lawKind: 'rent' }).paper).toBe(true);
    expect(cancelForm(gym).text).toContain('genügt eine E-Mail');
    expect(cancelForm({ ...gym, start: '2015-01-01' }).text).toContain('vor Oktober 2016');
    expect(guessVia({ ...gym, lawKind: 'rent', cancelVia: 'E-Mail' })).toBe('letter');
    expect(guessVia({ ...gym, cancelVia: 'Per Brief oder E-Mail' })).toBe('email');
    expect(guessVia(gym)).toBe('online');
  });

  it('baut ein gültiges PDF, auch über mehrere Seiten', () => {
    const sheet = { senderName: 'Jörg Groß', senderAddress: 'Weg 1\n12345 Köln', recipient: 'Gym\nAllee 2\n50667 Köln', date: '10. Dezember 2026', ...cancelLetter(gym, null) };
    const read = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
    const one = read(letterPdf(sheet));
    expect(one).toContain('/Count 1');
    expect(one).toContain('4af67267204772 6fdf'.replace(' ', ''));
    const many = read(letterPdf({ ...sheet, body: 'Ein längerer Absatz mit Text. '.repeat(400) }));
    expect(Number(/\/Count (\d+)/.exec(many)![1])).toBeGreaterThan(1);
    for (const pdf of [one, many]) {
      const start = Number(/startxref\n(\d+)/.exec(pdf)![1]);
      expect(pdf.slice(start, start + 4)).toBe('xref');
      const offsets = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
      offsets.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
    }
    expect(unprintable('Jörg „Groß“ – 5 €\nŁukasz')).toEqual(['Ł']);
  });
});
