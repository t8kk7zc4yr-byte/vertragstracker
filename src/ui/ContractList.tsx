import { useState } from 'react';
import { yearlyCents } from '../domain/costs';
import { awaitsConfirmation } from '../domain/cancellation';
import { inTrial, keyDate, outlook, status, type Status } from '../domain/outlook';
import type { Contract, ISODate } from '../domain/types';
import { day, euro, inDays } from './format';
import { Icon } from './Icon';
import { useVault } from './vault-context';

const FILTERS: { key: Status; label: string; none: string }[] = [
  { key: 'active', label: 'Laufend', none: 'Keine laufenden Verträge.' },
  { key: 'cancelled', label: 'Gekündigt', none: 'Kein gekündigter Vertrag, der noch läuft.' },
  { key: 'ended', label: 'Archiv', none: 'Beendete Verträge landen nach ihrem Enddatum hier.' },
];

/** Kurz gesagt, was mit dem Vertrag als Nächstes passiert. */
export function statusText(c: Contract, today: ISODate): string {
  if (c.cancellation) return c.cancellation.endsOn < today ? `Beendet am ${day(c.cancellation.endsOn)}` : `${awaitsConfirmation(c, today) ? 'Unbestätigt' : 'Gekündigt'}, endet am ${day(c.cancellation.endsOn)}`;
  const o = outlook(c, today);
  if (o.kind === 'incomplete') return 'Angaben fehlen';
  if (o.kind === 'ends') return o.end < today ? `Beendet am ${day(o.end)}` : `Endet ${inDays(today, o.end)}`;
  if (o.kind === 'anytime') return 'Laufend kündbar';
  if (o.trial) return `Probezeit, kündbar bis ${day(o.deadline)}`;
  return `Frist ${inDays(today, o.deadline)}`;
}

export function ContractList({ category: initialCategory = '' }: { category?: string }) {
  const { contracts, today } = useVault();
  const [filter, setFilter] = useState<Status>('active');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(initialCategory);
  const [sort, setSort] = useState<'date' | 'cost' | 'name'>('date');

  const count = (s: Status) => contracts.filter((c) => status(c, today) === s).length;
  const categories = [...new Set([...contracts.map((c) => c.category), ...(category ? [category] : [])])].sort((a, b) => a.localeCompare(b, 'de'));
  const q = query.trim().toLocaleLowerCase('de');
  // Suche geht über alle Zustände, damit ein archivierter Vertrag nicht als verschwunden gilt.
  const matching = contracts.filter(
    (c) =>
      (q ? [c.name, c.provider, c.category, c.notes, c.customerNo, c.contractNo].some((s) => s.toLocaleLowerCase('de').includes(q)) : status(c, today) === filter) &&
      (!category || c.category === category),
  );
  const byName = (a: Contract, b: Contract) => a.name.localeCompare(b.name, 'de');
  const dateOf = (c: Contract) => keyDate(c, today)?.date ?? (filter === 'cancelled' ? c.cancellation?.endsOn : undefined) ?? '9999';
  const sorted = [...matching].sort((a, b) =>
    sort === 'cost' ? yearlyCents(b) - yearlyCents(a) || byName(a, b) : sort === 'date' ? dateOf(a).localeCompare(dateOf(b)) || byName(a, b) : byName(a, b),
  );

  return (
    <>
      <header className="page-head">
        <h1>Verträge</h1>
        <a className="button primary" href="#/neu"><Icon name="plus" />Vertrag</a>
      </header>
      <div className="toolbar">
        <label className="field">
          <span className="visually-hidden">Suchen</span>
          <input type="search" placeholder="Name, Anbieter, Kundennummer" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <label className="field">
          <span className="visually-hidden">Kategorie</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Alle Kategorien</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="visually-hidden">Sortierung</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="date">Nach Frist</option>
            <option value="cost">Nach Kosten</option>
            <option value="name">Nach Name</option>
          </select>
        </label>
      </div>
      {q ? (
        <p className="hint">Suche in allen Verträgen, auch im Archiv</p>
      ) : (
        <div className="segments" role="group" aria-label="Zustand">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} ({count(f.key)})</button>
          ))}
        </div>
      )}
      {sorted.length === 0 ? (
        <p className="none">{q || category ? 'Nichts gefunden.' : FILTERS.find((f) => f.key === filter)!.none}</p>
      ) : (
        <ul className="rows">
          {sorted.map((c) => (
            <li key={c.id}>
              <a className="row-link" href={`#/vertrag/${c.id}`}>
                <span>{c.name}<small className="hint">{[c.provider, c.category].filter(Boolean).join(', ')}</small></span>
                <span className="hint">{statusText(c, today)}</span>
                <span className="num">{inTrial(c, today) ? 'kostenlos' : c.amountCents === null ? 'Kosten offen' : c.interval === 'once' ? euro(c.ownShareCents ?? c.amountCents) : `${euro(yearlyCents(c) / 12)}/M.`}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
