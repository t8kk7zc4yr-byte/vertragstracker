import { useState } from 'react';
import { costSummary, recentPriceChanges, type Group } from '../domain/costs';
import { day, euro, euroRound, IMPORTANCE, percent, plural, priceText } from './format';
import { useVault } from './vault-context';

export function Costs() {
  const { contracts, today } = useVault();
  const [per, setPer] = useState<'month' | 'year'>('month');
  const s = costSummary(contracts, today);
  const changes = recentPriceChanges(contracts, today);
  const scale = per === 'month' ? 12 : 1;
  const unit = per === 'month' ? 'im Monat' : 'im Jahr';

  return (
    <>
      <header className="page-head">
        <h1>Kosten</h1>
        <div className="segments" role="group" aria-label="Zeitraum">
          <button type="button" aria-pressed={per === 'month'} onClick={() => setPer('month')}>Monat</button>
          <button type="button" aria-pressed={per === 'year'} onClick={() => setPer('year')}>Jahr</button>
        </div>
      </header>
      <p className="hero"><strong>{euroRound(s.yearly / scale)}</strong> {unit}</p>
      <p className="hint">
        Dein Anteil an allen laufenden Verträgen, auch gekündigten bis zu ihrem Ende. Einmalzahlungen zählen nicht mit.
        {s.withoutAmount > 0 && ` Bei ${plural(s.withoutAmount, 'Vertrag fehlt', 'Verträgen fehlen')} noch die Kosten.`}
        {s.trialCount > 0 && ` ${plural(s.trialCount, 'Probeabo kommt', 'Probeabos kommen')} mit ${euro(s.trialYearly / scale)} ${unit} dazu, wenn du nicht kündigst.`}
      </p>

      <Bars title={`Nach Kategorie, ${unit}`} groups={s.byCategory} scale={scale} label={(k) => k} href={(k) => `#/vertraege/${encodeURIComponent(k)}`} />
      <Bars title={`Nach Wichtigkeit, ${unit}`} groups={s.byImportance} scale={scale} label={(k) => (k ? IMPORTANCE[k] : 'Nicht eingestuft')} />

      {changes.length > 0 && (
        <section className="block">
          <h2>Preisänderungen</h2>
          <p className="hint">Aus den letzten zwölf Monaten und angekündigte.</p>
          <ul className="rows">
            {changes.map(({ contract, price, before, yearly }) => (
              <li key={contract.id + price.from}>
                <a className="row-link" href={`#/vertrag/${contract.id}`}>
                  <span>{contract.name}<small className="hint">{priceText(price)} statt {priceText(before)}</small></span>
                  <span className="hint">{percent(yearly, before)} ab {day(price.from)}</span>
                  <span className="num">{yearly > 0 && '+'}{euro(yearly / scale)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="block">
        <h2>Steuerlich markiert</h2>
        <p>{s.taxCount === 0 ? 'Noch kein Vertrag markiert.' : `${plural(s.taxCount, 'Vertrag', 'Verträge')} mit zusammen ${euro(s.taxYearly)} im Jahr.`}</p>
        <p className="hint">Hochgerechnet auf zwölf Monate. Ob etwas absetzbar ist, beurteilt die App nicht.</p>
      </section>
    </>
  );
}

function Bars<K extends string | null>({ title, groups, scale, label, href }: { title: string; groups: Group<K>[]; scale: number; label: (k: K) => string; href?: (k: K) => string }) {
  const max = Math.max(...groups.map((g) => g.yearly), 1);
  return (
    <section className="block">
      <h2>{title}</h2>
      <ul className="bars">
        {groups.map((g) => {
          const body = (
            <>
              <span className="bar-label">{label(g.key)} <small className="hint">{plural(g.count, 'Vertrag', 'Verträge')}</small></span>
              <span className="bar-area">
                {g.yearly > 0 && <span className="bar" style={{ width: `${(g.yearly / max) * 100}%` }} />}
              </span>
              <span className="num">{euro(g.yearly / scale)}</span>
            </>
          );
          return <li key={g.key ?? ''}>{href ? <a href={href(g.key)}>{body}</a> : <div>{body}</div>}</li>;
        })}
      </ul>
    </section>
  );
}
