import { useState } from 'react';
import { buildIcs, calendarState, nextQuarter, wantedCopy } from '../domain/calendar';
import type { Contract } from '../domain/types';
import { Dialog } from './Dialog';
import { day } from './format';
import { useVault } from './vault-context';

function downloadIcs(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'vertragsfristen.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Termine als Kalenderdatei übergeben und veraltete Einträge benennen. */
export function CalendarDialog({ contracts, withQuarterlyCheck = false, onClose }: { contracts: Contract[]; withQuarterlyCheck?: boolean; onClose: () => void }) {
  const { save, today } = useVault();
  const [loaded, setLoaded] = useState(false);
  const toAdd = contracts
    .flatMap((c) => wantedCopy(c, today) ?? [])
    .concat(withQuarterlyCheck ? { name: 'Quartals-Check, dann alle drei Monate', date: nextQuarter(today), days: [0], sequence: 0 } : [])
    .sort((a, b) => a.date.localeCompare(b.date));
  const toDelete = contracts.filter((c) => ['changed', 'remove'].includes(calendarState(c, today)));
  const hasFile = toAdd.length > 0;

  return (
    <Dialog title="Kalender anpassen" onClose={onClose}>
      {!hasFile && toDelete.length === 0 && <p>Alle Fristen stehen schon im Kalender.</p>}
      <ol className="steps">
        {toDelete.length > 0 && (
          <li>
            Lösche diese alten Einträge im Kalender:
            <ul>
              {toDelete.map((c) => (
                <li key={c.id}>
                  {c.calendar!.name}, {day(c.calendar!.date)}
                </li>
              ))}
            </ul>
          </li>
        )}
        {hasFile && (
          <li>
            Lade die Kalenderdatei und öffne sie. Dein Kalender fragt, wohin die Termine sollen.
            <ul>
              {toAdd.map((e) => (
                <li key={e.name + e.date}>
                  {e.name}, {day(e.date)}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="button"
              onClick={() => {
                downloadIcs(buildIcs(contracts, today, withQuarterlyCheck));
                setLoaded(true);
              }}
            >
              {loaded ? 'Kalenderdatei erneut laden' : 'Kalenderdatei laden'}
            </button>
          </li>
        )}
      </ol>
      <p className="hint">Im Kalender stehen nur Vertragsname und Termin. Er ist nicht Ende-zu-Ende-verschlüsselt.</p>
      <div className="actions">
        <button
          type="button"
          className="button primary"
          disabled={hasFile && !loaded}
          onClick={async () => {
            if (await save(contracts.map((c) => ({ ...c, calendar: wantedCopy(c, today) })), 'Kalenderstand gemerkt')) onClose();
          }}
        >
          Erledigt, Kalender stimmt
        </button>
        <button type="button" className="button" onClick={onClose}>Später</button>
      </div>
    </Dialog>
  );
}
