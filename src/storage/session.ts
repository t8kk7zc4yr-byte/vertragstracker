import { openRecord, sealRecord, type Account, type Keys } from '../crypto/vault';
import type { Contract, ISODate } from '../domain/types';
import { listRecords, writeLocal } from './db';

/** Angaben zum Konto, die auf allen Geräten gelten. */
export interface Prefs {
  lastBackup: ISODate | null;
  /** Absender für Kündigungsschreiben. */
  senderName?: string;
  senderAddress?: string;
}
const PREFS_ID = 'prefs';

/** Ein entsperrtes Konto. Der Datenschlüssel liegt nur im Arbeitsspeicher und verschwindet beim Sperren. */
export class Session {
  constructor(
    readonly account: Account,
    readonly keys: Keys,
  ) {}

  /** `unreadable` zählt Einträge, die sich nicht entschlüsseln lassen, statt sie zu verschweigen. */
  async load(): Promise<{ contracts: Contract[]; prefs: Prefs; unreadable: number }> {
    const records = (await listRecords(this.account.id)).filter((r) => !r.deleted);
    const results = await Promise.allSettled(
      records.map(async (r) => ({ id: r.id, value: await openRecord(this.keys.data, this.account.id, r.id, r) })),
    );
    const readable = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    return {
      contracts: readable.filter((r) => r.id !== PREFS_ID).map((r) => r.value as Contract),
      prefs: { lastBackup: null, ...(readable.find((r) => r.id === PREFS_ID)?.value as Partial<Prefs> | undefined) },
      unreadable: results.length - readable.length,
    };
  }

  async save(contracts: Contract[]): Promise<void> {
    await this.write(contracts.map((c) => ({ id: c.id, value: c })));
  }

  savePrefs(prefs: Prefs): Promise<void> {
    return this.write([{ id: PREFS_ID, value: prefs }]);
  }

  remove(id: string): Promise<void> {
    return writeLocal(this.account.id, [{ id, sealed: null }]);
  }

  private async write(entries: { id: string; value: unknown }[]): Promise<void> {
    await writeLocal(
      this.account.id,
      await Promise.all(entries.map(async ({ id, value }) => ({ id, sealed: await sealRecord(this.keys.data, this.account.id, id, value) }))),
    );
  }
}
