import { useState } from 'react';
import { addDays, isDate } from '../domain/dates';
import { addPrice, needsAnnouncement, openIncrease, priceAt, priceList, yearlyOf } from '../domain/price';
import type { Contract, Interval, Price } from '../domain/types';
import { Dialog } from './Dialog';
import { attachError, FilePicker } from './Documents';
import { day, euro, euroInput, INTERVALS, parseEuro } from './format';
import { useVault } from './vault-context';

/** Neuen Preis mit seinem Starttag festhalten. Der alte bleibt im Verlauf. */
export function PriceDialog({ contract: c, onClose }: { contract: Contract; onClose: () => void }) {
  const { save, today, addDocument } = useVault();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [interval, setInterval] = useState<Interval>(c.interval);
  const [ownShare, setOwnShare] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [byProvider, setByProvider] = useState(true);
  const [announcedOn, setAnnouncedOn] = useState('');

  const amountCents = parseEuro(amount);
  const shared = c.ownShareCents !== null;
  // Ohne eigene Angabe bleibt das Verhältnis wie bisher.
  const share = ownShare ?? (amountCents !== null && shared && c.amountCents ? euroInput(Math.round((amountCents * c.ownShareCents!) / c.amountCents)) : '');
  const ownShareCents = shared ? parseEuro(share) : null;
  const shareOk = !shared || (ownShareCents !== null && amountCents !== null && ownShareCents <= amountCents);

  const list = priceList(c);
  const before = isDate(from) ? priceAt(list, addDays(from, -1)) : undefined;
  const replaced = list.find((p) => p.from === from);
  const entered: Price | null = amountCents !== null && shareOk && isDate(from) ? { from, amountCents, ownShareCents, interval } : null;
  const raised = entered !== null && before !== undefined && yearlyOf(entered) > yearlyOf(before);
  const asksDate = raised && byProvider && needsAnnouncement(c);
  const announced = isDate(announcedOn) && announcedOn <= today ? announcedOn : null;
  const price: Price | null = entered && { ...entered, byProvider: raised && byProvider, announcedOn: raised && byProvider ? announced : null };
  const next = price && addPrice(c, price, today);
  const right = next && openIncrease(next, today)?.right;

  return (
    <Dialog title={`Neuer Preis für ${c.name}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!next) return;
          try {
            if (file && !(await addDocument(c.id, file, 'price', announced ?? today, 'Mitteilung gespeichert'))) return;
          } catch (err) {
            return setError(attachError(err));
          }
          if (await save([next], 'Preis eingetragen')) onClose();
        }}
      >
        <div className="fields">
          <label className="field">
            <span>Neuer Betrag in Euro</span>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder={euroInput(c.amountCents)} autoComplete="off" required />
          </label>
          <label className="field">
            <span>Zahlung</span>
            <select value={interval} onChange={(e) => setInterval(e.target.value as Interval)}>
              {Object.entries(INTERVALS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {shared && (
            <label className="field">
              <span>Mein Anteil in Euro</span>
              <input value={share} onChange={(e) => setOwnShare(e.target.value)} inputMode="decimal" autoComplete="off" />
            </label>
          )}
          <label className="field">
            <span>Gültig ab</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
          </label>
        </div>
        {amount.trim() !== '' && amountCents === null && <p className="error-text">Betrag wie 34,90 eingeben.</p>}
        {amountCents !== null && !shareOk && <p className="error-text">Dein Anteil fehlt oder ist höher als der Gesamtbetrag.</p>}
        {replaced && <p className="hint">Für diesen Tag sind schon {euro(replaced.amountCents)} eingetragen. Der neue Betrag ersetzt sie.</p>}
        {raised && (
          <label className="check">
            <input type="checkbox" checked={byProvider} onChange={(e) => setByProvider(e.target.checked)} />
            <span>Der Anbieter hat den Preis von sich aus erhöht</span>
          </label>
        )}
        {asksDate && (
          <label className="field">
            <span>Mitteilung erhalten am</span>
            <input type="date" max={today} value={announcedOn} onChange={(e) => setAnnouncedOn(e.target.value)} />
            <small>{announced ? 'Ab diesem Tag läuft die Frist für die Sonderkündigung.' : 'Ohne dieses Datum kann die App die Frist für eine Sonderkündigung nicht berechnen.'}</small>
          </label>
        )}
        {right && (
          <p className="result">
            Du kannst deswegen wahrscheinlich bis <strong>{day(right.deadline)}</strong> außerordentlich kündigen ({right.norm}). Die App erinnert dich daran.
          </p>
        )}
        <FilePicker label="Mitteilung anhängen (freiwillig)" file={file} onChange={setFile} />
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="button primary" disabled={!price}>Preis eintragen</button>
          <button type="button" className="button" onClick={onClose}>Abbrechen</button>
        </div>
      </form>
    </Dialog>
  );
}
