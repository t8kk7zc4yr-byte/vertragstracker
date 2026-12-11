import { useState } from 'react';
import { cancelLetter, guessVia } from '../domain/cancellation';
import { daysBetween, isDate } from '../domain/dates';
import { cancelForm } from '../domain/law';
import { outlook } from '../domain/outlook';
import type { CancelVia, Contract, ISODate } from '../domain/types';
import { Dialog } from './Dialog';
import { dayLong, VIA } from './format';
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
  const [via, setVia] = useState<CancelVia>(() => guessVia(c));
  const [sentOn, setSentOn] = useState(before ? (before.sentOn ?? '') : today);
  const [endsOn, setEndsOn] = useState(before?.endsOn ?? expectedEnd(c, today));
  const expected = isDate(sentOn) ? expectedEnd(c, sentOn) : '';
  const future = sentOn > today;
  const valid = isDate(endsOn) && (sentOn === '' ? before?.sentOn === null : isDate(sentOn)) && !future;
  // Bei laufender Kündbarkeit zählt der Eingang, ein fester Tag nur, wenn du ihn selbst gewählt hast.
  const wantedEnd = isDate(endsOn) && (o.kind === 'deadline' || endsOn !== expected) ? endsOn : null;

  return (
    <Dialog title={before ? `Kündigung von ${c.name}` : `${c.name} kündigen`} onClose={onClose}>
      {!before && o.kind === 'deadline' && (
        <p>
          Geht die Kündigung bis <strong>{dayLong(o.deadline)}</strong> ein, endet der Vertrag am <strong>{dayLong(o.end)}</strong>.
        </p>
      )}
      {!before && o.kind === 'anytime' && (
        <p>
          Geht die Kündigung heute ein, endet der Vertrag voraussichtlich am <strong>{dayLong(o.end)}</strong>.
        </p>
      )}
      {!before && o.kind === 'ends' && <p>Der Vertrag endet am <strong>{dayLong(o.end)}</strong> von selbst. Kündigen musst du nur, wenn du früher heraus willst und darfst.</p>}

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
          {o.kind === 'deadline' && daysBetween(today, o.deadline) < 5 && <strong> Die Frist läuft bald ab, ein Brief kommt womöglich zu spät. Gib ihn persönlich gegen Quittung ab{form.paper ? '' : ' oder kündige online oder per E-Mail'}.</strong>}
        </p>
      )}
      {via !== 'online' && <LetterEditor key={via} contract={c} as={via} letter={cancelLetter(c, wantedEnd)} fileName={`Kündigung ${c.name.replace(/[^\p{L}\p{N} -]/gu, '')}.pdf`} />}

      <h3>Schritt 2: Festhalten, wenn sie raus ist</h3>
      <p className="hint">Erst danach hören die Fristwarnungen auf. Die App fragt dann nach der Bestätigung.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          const askedOn = before?.askedOn && before.askedOn >= sentOn ? before.askedOn : null;
          if (await save([{ ...c, cancellation: { ...before, sentOn: sentOn || null, endsOn, via, askedOn } }], 'Kündigung festgehalten')) onClose();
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
                if (isDate(e.target.value) && endsOn === expected) setEndsOn(expectedEnd(c, e.target.value));
              }}
            />
            {future && <small className="error-text">Halte sie erst fest, wenn sie verschickt ist.</small>}
          </label>
          <label className="field">
            <span>Vertrag endet am</span>
            <input type="date" required value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </label>
        </div>
        <div className="actions">
          <button type="submit" className="button primary" disabled={!valid}>Als gekündigt festhalten</button>
          <button type="button" className="button" onClick={onClose}>Abbrechen</button>
        </div>
      </form>
    </Dialog>
  );
}
