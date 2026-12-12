import { useState } from 'react';
import { deadlineOfCancellation, followUpLetter } from '../domain/cancellation';
import { isDate } from '../domain/dates';
import { cancelForm } from '../domain/law';
import type { Contract } from '../domain/types';
import { Dialog } from './Dialog';
import { attachError, FilePicker } from './Documents';
import { day, dayLong } from './format';
import { LetterEditor } from './LetterEditor';
import { useVault } from './vault-context';

/** Der Anbieter hat die Kündigung bestätigt. */
export function ConfirmedDialog({ contract: c, onClose }: { contract: Contract; onClose: () => void }) {
  const { save, today, addDocument } = useVault();
  const x = c.cancellation!;
  const [endsOn, setEndsOn] = useState(x.endsOn);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  return (
    <Dialog title={`Bestätigung für ${c.name}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!isDate(endsOn)) return;
          try {
            if (file && !(await addDocument(c.id, file, 'confirmation', today, 'Bestätigung gespeichert'))) return;
          } catch (err) {
            return setError(attachError(err));
          }
          if (await save([{ ...c, cancellation: { ...x, endsOn, confirmedOn: today } }], 'Bestätigung eingetragen')) onClose();
        }}
      >
        <label className="field">
          <span>Welches Vertragsende nennt der Anbieter?</span>
          <input type="date" required value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
        </label>
        {isDate(endsOn) && endsOn > x.endsOn && (
          <p className="error-text">Das ist später als erwartet ({day(x.endsOn)}). Frag nach dem Grund, bevor du es hinnimmst. Vielleicht kam die Kündigung zu spät an oder der Anbieter rechnet falsch.</p>
        )}
        <FilePicker label="Bestätigung anhängen (freiwillig)" file={file} onChange={setFile} />
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="button primary" disabled={!isDate(endsOn)}>Bestätigung eintragen</button>
          <button type="button" className="button" onClick={onClose}>Abbrechen</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Beim Anbieter nach der fehlenden Bestätigung fragen. */
export function FollowUpDialog({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const { contracts, save, today } = useVault();
  const c = contracts.find((x) => x.id === contract.id) ?? contract;
  const form = cancelForm(c);
  const [as, setAs] = useState<'email' | 'letter'>(form.paper ? 'letter' : 'email');
  const deadline = deadlineOfCancellation(c);
  return (
    <Dialog title={`Bei ${c.provider || c.name} nachhaken`} onClose={onClose}>
      {deadline && deadline >= today && (
        <p>Die Kündigungsfrist läuft noch bis <strong>{dayLong(deadline)}</strong>. Das Schreiben kündigt deshalb vorsorglich noch einmal.</p>
      )}
      <div className="segments" role="group" aria-label="Weg">
        <button type="button" aria-pressed={as === 'email'} onClick={() => setAs('email')}>E-Mail</button>
        <button type="button" aria-pressed={as === 'letter'} onClick={() => setAs('letter')}>Brief</button>
      </div>
      {form.paper && as === 'email' && <p className="error-text">Per E-Mail kannst du nur nachfragen. Die erneute Kündigung im Text gilt bei einer Wohnung nur mit Unterschrift auf Papier.</p>}
      <LetterEditor key={as} contract={c} as={as} letter={followUpLetter(c, today)} fileName={`Nachfrage ${c.name.replace(/[^\p{L}\p{N} -]/gu, '')}.pdf`} />
      <div className="actions">
        <button
          type="button"
          className="button primary"
          onClick={async () => (await save([{ ...c, cancellation: { ...c.cancellation!, askedOn: today } }], 'Gemerkt, nächste Erinnerung in einer Woche')) && onClose()}
        >
          Ich habe nachgehakt
        </button>
        <button type="button" className="button" onClick={onClose}>Abbrechen</button>
      </div>
    </Dialog>
  );
}
