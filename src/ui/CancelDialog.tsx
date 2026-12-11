import { useState } from 'react';
import { cancelLetter, guessVia, specialLetter } from '../domain/cancellation';
import { daysBetween, isDate } from '../domain/dates';
import { cancelForm } from '../domain/law';
import { priceChanges, specialEnd, specialRight } from '../domain/price';
import { outlook } from '../domain/outlook';
import type { CancelVia, Contract, ISODate } from '../domain/types';
import { Dialog } from './Dialog';
import { day, dayLong, VIA } from './format';
import { LetterEditor } from './LetterEditor';
import { useVault } from './vault-context';

const expectedEnd = (c: Contract, sentOn: ISODate): ISODate => {
  const o = outlook(c, sentOn);
  return o.kind === 'incomplete' ? '' : o.end;
};

/** Kündigung schreiben und festhalten. Erst das Festhalten schaltet die Fristwarnungen ab. */
export function CancelDialog({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const { contracts, save, today } = useVault();
  // Der Brief speichert Anschriften am Vertrag, deshalb immer den aktuellen Stand nehmen.
  const c = contracts.find((x) => x.id === contract.id) ?? contract;
  const o = outlook(c, today);
  const form = cancelForm(c);
  const before = c.cancellation;
  // Letzte Erhöhung durch den Anbieter, solange ihre Frist läuft oder die Kündigung darauf beruht.
  const raised = priceChanges(c).findLast((x) => x.price.byProvider && x.yearly > 0)?.price;
  const found = raised && specialRight(c, raised);
  const right = found && (found.deadline >= today || before?.specialDeadline) ? found : null;
  const endFor = (sent: ISODate, special: boolean) => (special && raised ? specialEnd(c, raised, sent) : expectedEnd(c, sent));
  const [special, setSpecial] = useState(() => (before ? !!before.specialDeadline : right !== null && !(expectedEnd(c, today) && expectedEnd(c, today) <= endFor(today, true))));
  const [via, setVia] = useState<CancelVia>(() => guessVia(c));
  const [sentOn, setSentOn] = useState(before ? (before.sentOn ?? '') : today);
  const [endsOn, setEndsOn] = useState(before?.endsOn ?? endFor(today, special));
  const expected = isDate(sentOn) ? endFor(sentOn, special) : '';
  const tooLate = special && right !== null && sentOn > right.deadline;
  const future = sentOn > today;
  const valid = isDate(endsOn) && (sentOn === '' ? before?.sentOn === null : isDate(sentOn)) && !future;
  // Bei laufender Kündbarkeit zählt der Eingang, ein fester Tag nur, wenn du ihn selbst gewählt hast.
  const lastDay = special && right ? right.deadline : o.kind === 'deadline' ? o.deadline : null;
  const letter = () => {
    if (special && right && raised && isDate(endsOn)) return specialLetter(c, raised.from, right.norm, endsOn);
    return cancelLetter(c, wantedEnd);
  };
  const wantedEnd = isDate(endsOn) && (o.kind === 'deadline' || endsOn !== expected) ? endsOn : null;

  return (
    <Dialog title={before ? `Kündigung von ${c.name}` : `${c.name} kündigen`} onClose={onClose}>
      {right && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={special}
              onChange={(e) => {
                setSpecial(e.target.checked);
                if (isDate(sentOn)) setEndsOn(endFor(sentOn, e.target.checked));
              }}
            />
            <span>Wegen der Preiserhöhung außerordentlich kündigen</span>
          </label>
          {special && (
            <p>
              Geht die Kündigung bis <strong>{dayLong(right.deadline)}</strong> ein, endet der Vertrag voraussichtlich am <strong>{dayLong(endFor(isDate(sentOn) ? sentOn : today, true))}</strong>. {right.limits}{' '}
              <a href={right.url} target="_blank" rel="noopener noreferrer">{right.norm}</a>
            </p>
          )}
          {!before && !special && endFor(today, true) >= expectedEnd(c, today) && expectedEnd(c, today) && <p className="hint">Ordentlich kommst du mindestens genauso früh heraus, nämlich zum {day(expectedEnd(c, today))}.</p>}
        </>
      )}
      {!before && !special && o.kind === 'deadline' && (
        <p>
          Geht die Kündigung bis <strong>{dayLong(o.deadline)}</strong> ein, endet der Vertrag am <strong>{dayLong(o.end)}</strong>.
        </p>
      )}
      {!before && !special && o.kind === 'anytime' && (
        <p>
          Geht die Kündigung heute ein, endet der Vertrag voraussichtlich am <strong>{dayLong(o.end)}</strong>.
        </p>
      )}
      {!before && !special && o.kind === 'ends' && <p>Der Vertrag endet am <strong>{dayLong(o.end)}</strong> von selbst. Kündigen musst du nur, wenn du früher heraus willst und darfst.</p>}

      {!before && o.kind === 'deadline' && o.trial && <p className="hint">Manche Anbieter sperren den Zugang sofort nach der Kündigung. Schau vorher nach, wenn du bis zum Ende testen willst.</p>}

      <h3>Schritt 1: Kündigen</h3>
      <div className="segments" role="group" aria-label="Kündigungsweg">
        {(Object.keys(VIA) as CancelVia[]).map((v) => (
          <button key={v} type="button" aria-pressed={via === v} onClick={() => setVia(v)}>{VIA[v].label}</button>
        ))}
      </div>
      {c.cancelVia && <p className="hint">Von dir notiert: {c.cancelVia}</p>}
      <p className={form.paper && via !== 'letter' ? 'error-text' : 'hint'}>
        {form.text} <a href={form.url} target="_blank" rel="noopener noreferrer">{form.norm}</a>
      </p>
      {via === 'online' && (
        <p>
          Kündige auf der Webseite des Anbieters, oft über die Schaltfläche „Verträge hier kündigen“. Speichere die Bestätigung, die danach kommt.
        </p>
      )}
      {via === 'letter' && (
        <p>
          Drucke das PDF, unterschreibe es und verschick es mit Nachweis, zum Beispiel als Einwurf-Einschreiben.
          {lastDay && daysBetween(today, lastDay) < 5 && <strong> Die Frist läuft bald ab, ein Brief kommt womöglich zu spät. Gib ihn persönlich gegen Quittung ab{form.paper ? '' : ' oder kündige online oder per E-Mail'}.</strong>}
        </p>
      )}
      {via !== 'online' && <LetterEditor key={via} contract={c} as={via} letter={letter()} fileName={`Kündigung ${c.name.replace(/[^\p{L}\p{N} -]/gu, '')}.pdf`} />}

      <h3>Schritt 2: Festhalten, wenn sie raus ist</h3>
      <p className="hint">Erst danach hören die Fristwarnungen auf. Die App fragt dann nach der Bestätigung.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          const askedOn = before?.askedOn && before.askedOn >= sentOn ? before.askedOn : null;
          if (await save([{ ...c, cancellation: { ...before, sentOn: sentOn || null, endsOn, via, askedOn, specialDeadline: special && right ? right.deadline : null } }], 'Kündigung festgehalten')) onClose();
        }}
      >
        <div className="fields">
          <label className="field">
            <span>Gekündigt am</span>
            <input
              type="date"
              max={today}
              value={sentOn}
              onChange={(e) => {
                setSentOn(e.target.value);
                if (isDate(e.target.value) && endsOn === expected) setEndsOn(endFor(e.target.value, special));
              }}
            />
            {future && <small className="error-text">Halte sie erst fest, wenn sie verschickt ist.</small>}
          </label>
          <label className="field">
            <span>Vertrag endet am</span>
            <input type="date" required value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </label>
        </div>
        {tooLate && <p className="error-text">Die Frist für die Sonderkündigung war da schon vorbei ({day(right.deadline)}). Dann gilt nur die ordentliche Kündigung.</p>}
        <div className="actions">
          <button type="submit" className="button primary" disabled={!valid}>Als gekündigt festhalten</button>
          <button type="button" className="button" onClick={onClose}>Abbrechen</button>
        </div>
      </form>
    </Dialog>
  );
}
