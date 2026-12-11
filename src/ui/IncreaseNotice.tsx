import { daysBetween } from '../domain/dates';
import { keepDespiteIncrease, needsAnnouncement, specialEnd, type IncreaseNotice as Increase } from '../domain/price';
import type { Contract } from '../domain/types';
import { day, dayLong, euro, percent, priceText } from './format';
import { useVault } from './vault-context';

/** Preiserhöhung durch den Anbieter, über die noch zu entscheiden ist. */
export function IncreaseNotice({ contract: c, increase, heading, onCancel }: { contract: Contract; increase: Increase; heading: boolean; onCancel: () => void }) {
  const { save, today } = useVault();
  const { price, before, right, yearly } = increase;
  const future = price.from > today;
  return (
    <article className={right && daysBetween(today, right.deadline) <= 3 ? 'decision urgent' : 'decision'}>
      <h2>{heading ? <a href={`#/vertrag/${c.id}`}>{c.name}</a> : 'Preiserhöhung'}</h2>
      <p>
        <strong>{future ? 'Wird teurer' : 'Ist teurer geworden'}:</strong> ab {day(price.from)} {priceText(price)} statt {priceText(before)} ({percent(yearly, before)}, {euro(yearly)} mehr im Jahr).
      </p>
      {right ? (
        <p>
          Du kannst deswegen wahrscheinlich bis <strong>{dayLong(right.deadline)}</strong> außerordentlich kündigen. Geht die Kündigung heute ein, endet der Vertrag am {day(specialEnd(c, price, today))}.{' '}
          {right.limits} <a href={right.url} target="_blank" rel="noopener noreferrer">{right.norm}</a>
        </p>
      ) : needsAnnouncement(c) ? (
        <p>Wann du die Mitteilung bekommen hast, fehlt noch. Trag die Preisänderung mit diesem Datum noch einmal ein, dann berechnet die App deine Frist für eine Sonderkündigung.</p>
      ) : (
        <p>
          Für diese Vertragsart kennt die App kein allgemeines gesetzliches Sonderkündigungsrecht. Schau in die Mitteilung und den Vertrag: Oft räumt der Anbieter selbst eines ein oder braucht deine Zustimmung.
        </p>
      )}
      <div className="actions">
        <button type="button" className="button" onClick={() => save([keepDespiteIncrease(c, price.from)], `${c.name} bleibt trotz Erhöhung`)}>Trotzdem behalten</button>
        <button type="button" className="button primary" onClick={onCancel}>Kündigen</button>
      </div>
    </article>
  );
}
