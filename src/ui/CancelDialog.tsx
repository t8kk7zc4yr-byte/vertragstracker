import { useState } from 'react';
import { isDate } from '../domain/dates';
import { outlook } from '../domain/outlook';
import type { Contract } from '../domain/types';
import { Dialog } from './Dialog';
import { dayLong } from './format';
import { useVault } from './vault-context';

/** Hält eine Kündigung fest. Verschickt wird nichts. */
export function CancelDialog({ contract: c, onClose }: { contract: Contract; onClose: () => void }) {
  const { save, today } = useVault();
  const o = outlook(c, today);
  const expected = o.kind === 'incomplete' ? '' : o.end;
  const [sentOn, setSentOn] = useState(c.cancellation?.sentOn ?? today);
  const [endsOn, setEndsOn] = useState(c.cancellation?.endsOn ?? expected);
  const valid = isDate(endsOn) && (sentOn === '' || isDate(sentOn));

  return (
    <Dialog title={`${c.name} kündigen`} onClose={onClose}>
      <p>Die App verschickt keine Kündigung. Kündige zuerst beim Anbieter und halte es dann hier fest.</p>
      {o.kind === 'deadline' && (
        <p>
          Geht sie bis <strong>{dayLong(o.deadline)}</strong> ein, endet der Vertrag am <strong>{dayLong(o.end)}</strong>.
        </p>
      )}
      {o.kind === 'anytime' && (
        <p>
          Geht sie heute ein, endet der Vertrag voraussichtlich am <strong>{dayLong(o.end)}</strong>.
        </p>
      )}
      {c.cancelVia && <p>Kündigungsweg: {c.cancelVia}</p>}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (valid && (await save([{ ...c, cancellation: { sentOn: sentOn || null, endsOn } }], 'Kündigung festgehalten'))) onClose();
        }}
      >
        <div className="fields">
          <label className="field">
            <span>Gekündigt am</span>
            <input type="date" value={sentOn} onChange={(e) => setSentOn(e.target.value)} />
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
