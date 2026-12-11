import { addMonths } from './dates';
import { inTrial, status } from './outlook';
import { priceChanges, yearlyOf, type PriceChange } from './price';
import type { Contract, Importance, ISODate } from './types';

/** Was ein Vertrag dich selbst im Jahr kostet, in Cent. Einmalzahlungen zählen nicht als laufende Kosten. */
export const yearlyCents = (c: Contract): number => yearlyOf(c);

/** Zählt in der Übersicht: kostet bereits etwas und ist noch nicht beendet. */
export const isRunning = (c: Contract, today: ISODate): boolean =>
  status(c, today) !== 'ended' && (!c.start || c.start <= today) && !inTrial(c, today);

export interface Group<K> {
  key: K;
  yearly: number;
  count: number;
}

function groupBy<K>(contracts: Contract[], keyOf: (c: Contract) => K): Group<K>[] {
  const groups = new Map<K, Group<K>>();
  for (const c of contracts) {
    const key = keyOf(c);
    const g = groups.get(key) ?? { key, yearly: 0, count: 0 };
    g.yearly += yearlyCents(c);
    g.count += 1;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.yearly - a.yearly);
}

export interface CostSummary {
  yearly: number;
  byCategory: Group<string>[];
  byImportance: Group<Importance | null>[];
  taxYearly: number;
  taxCount: number;
  withoutAmount: number;
  /** Kommt dazu, wenn laufende Probezeiten nicht gekündigt werden. */
  trialYearly: number;
  trialCount: number;
}

export function costSummary(all: Contract[], today: ISODate): CostSummary {
  const running = all.filter((c) => isRunning(c, today));
  const tax = running.filter((c) => c.taxRelevant);
  const trials = all.filter((c) => status(c, today) === 'active' && inTrial(c, today));
  const sum = (cs: Contract[]) => cs.reduce((s, c) => s + yearlyCents(c), 0);
  return {
    yearly: sum(running),
    byCategory: groupBy(running, (c) => c.category),
    byImportance: groupBy(running, (c) => c.importance),
    taxYearly: sum(tax),
    taxCount: tax.length,
    withoutAmount: running.filter((c) => c.amountCents === null).length,
    trialYearly: sum(trials),
    trialCount: trials.length,
  };
}

/** Preisänderungen der letzten zwölf Monate und alle angekündigten, neueste zuerst. */
export const recentPriceChanges = (all: Contract[], today: ISODate): (PriceChange & { contract: Contract })[] =>
  all
    .filter((c) => status(c, today) !== 'ended')
    .flatMap((contract) => priceChanges(contract).map((x) => ({ ...x, contract })))
    .filter((x) => x.price.from > addMonths(today, -12))
    .filter((x) => !x.contract.cancellation || x.price.from <= x.contract.cancellation.endsOn)
    .sort((a, b) => b.price.from.localeCompare(a.price.from));
