import { useState } from 'react';
import type { Letter } from '../domain/cancellation';
import { longDate } from '../domain/dates';
import { letterPdf, unprintable } from '../domain/pdf';
import type { Contract } from '../domain/types';
import { deliver } from './deliver';
import { useVault } from './vault-context';

/** Schreiben an den Anbieter als PDF oder E-Mail. Die App verschickt selbst nichts. */
export function LetterEditor({ contract: c, as, letter, fileName }: { contract: Contract; as: 'email' | 'letter'; letter: Letter; fileName: string }) {
  const { prefs, savePrefs, save, notify, today } = useVault();
  const [name, setName] = useState(prefs.senderName ?? '');
  const [address, setAddress] = useState(prefs.senderAddress ?? '');
  const [recipient, setRecipient] = useState(() => {
    const known = c.providerAddress ?? '';
    return known.includes(c.provider) ? known : `${c.provider}\n${known}`;
  });
  const [email, setEmail] = useState(c.providerEmail ?? '');
  /** null: Der Text folgt den Angaben, bis du ihn selbst änderst. */
  const [own, setOwn] = useState<string | null>(null);

  const body = own ?? letter.body;
  const missing = [!name.trim() && 'dein Name', as === 'letter' && !address.trim() && 'deine Anschrift', as === 'letter' && recipient.trim().split('\n').length < 2 && 'die Anschrift des Anbieters'].filter((x) => x !== false);
  const replaced = as === 'letter' ? unprintable([name, address, recipient, letter.subject, body].join('\n')) : [];
  const text = [body.trim(), '', 'Mit freundlichen Grüßen', name.trim(), ...(address.trim() ? ['', address.trim()] : [])].join('\n');

  /** Anschriften fürs nächste Mal merken, verschlüsselt wie die Verträge. */
  const remember = async () => {
    if (name.trim() !== (prefs.senderName ?? '') || address.trim() !== (prefs.senderAddress ?? '')) {
      await savePrefs({ senderName: name.trim(), senderAddress: address.trim() });
    }
    const next = as === 'letter' ? { ...c, providerAddress: recipient.trim() } : { ...c, providerEmail: email.trim() };
    if (next.providerAddress !== c.providerAddress || next.providerEmail !== c.providerEmail) await save([next]);
  };

  return (
    <div className="letter">
      <div className="fields">
        <label className="field">
          <span>Dein Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </label>
        <label className="field">
          <span>Deine Anschrift{as === 'email' && ' (freiwillig)'}</span>
          <textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={'Straße und Hausnummer\nPLZ und Ort'} autoComplete="street-address" />
        </label>
      </div>
      {as === 'letter' ? (
        <label className="field">
          <span>Anschrift des Anbieters</span>
          <textarea rows={3} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder={'Firma\nStraße und Hausnummer\nPLZ und Ort'} autoComplete="off" />
          <small>Steht meist im Impressum oder auf der letzten Rechnung.</small>
        </label>
      ) : (
        <label className="field">
          <span>E-Mail des Anbieters</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" autoCapitalize="none" />
        </label>
      )}
      <label className="field">
        <span>Text</span>
        <textarea rows={9} value={body} onChange={(e) => setOwn(e.target.value)} />
        <small>Betreff: {letter.subject}. Gruß und Name kommen automatisch darunter.</small>
      </label>
      {own !== null && <button type="button" className="link" onClick={() => setOwn(null)}>Vorgeschlagenen Text wiederherstellen</button>}
      {replaced.length > 0 && <p className="error-text">Das PDF kann diese Zeichen nicht darstellen und ersetzt sie: {replaced.join(' ')}</p>}
      {missing.length > 0 && <p className="hint">Es {missing.length > 1 ? 'fehlen' : 'fehlt'} noch {new Intl.ListFormat('de').format(missing)}.</p>}
      <div className="actions">
        {as === 'letter' ? (
          <button
            type="button"
            className="button"
            disabled={missing.length > 0}
            onClick={async () => {
              const pdf = letterPdf({ senderName: name, senderAddress: address, recipient, date: longDate(today), subject: letter.subject, body });
              if (await deliver(fileName, pdf, 'application/pdf')) await remember();
            }}
          >
            PDF erstellen
          </button>
        ) : (
          <>
            {missing.length === 0 && email.includes('@') && (
              <a
                className="button"
                href={`mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(letter.subject)}&body=${encodeURIComponent(text.replace(/\n/g, '\r\n'))}`}
                onClick={() => void remember()}
              >
                In Mail öffnen
              </a>
            )}
            <button
              type="button"
              className="button"
              disabled={missing.length > 0}
              onClick={() =>
                navigator.clipboard.writeText(`${letter.subject}\n\n${text}`).then(
                  () => {
                    notify('Betreff und Text kopiert');
                    void remember();
                  },
                  () => notify('Kopieren hat der Browser nicht erlaubt'),
                )
              }
            >
              Text kopieren
            </button>
          </>
        )}
      </div>
    </div>
  );
}
