import { useState } from 'react';
import { cleanRecovery } from '../crypto/vault';

/** Zeigt den Wiederherstellungsschlüssel einmalig und fragt die letzte Gruppe ab. */
export function RecoverySheet({ email, recovery, onConfirmed, confirmLabel }: { email: string; recovery: string; onConfirmed: () => void; confirmLabel: string }) {
  const groups = recovery.split('-');
  const last = groups[groups.length - 1];
  const [typed, setTyped] = useState('');
  const matches = cleanRecovery(typed) === last;
  return (
    <div className="recovery">
      <div className="print-sheet">
        <p className="print-only"><strong>Vertragstracker: Wiederherstellungsschlüssel</strong></p>
        <p className="print-only">Konto: {email}</p>
        <p className="recovery-key" translate="no">
          {groups.map((g, i) => (
            <span key={i}>{g}</span>
          ))}
        </p>
        <p className="print-only">Wer diesen Schlüssel und Zugriff auf die gespeicherten Daten hat, kann alle Verträge lesen. Sicher verwahren.</p>
      </div>
      <button type="button" className="button" onClick={() => window.print()}>Drucken</button>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (matches) onConfirmed();
        }}
      >
        <label className="field">
          <span>Zur Kontrolle: die letzten vier Zeichen</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={6} />
        </label>
        {typed.trim().length >= 4 && !matches && <p className="error-text" role="alert">Das stimmt nicht mit dem Schlüssel überein.</p>}
        <button type="submit" className="button primary" disabled={!matches}>{confirmLabel}</button>
      </form>
    </div>
  );
}
