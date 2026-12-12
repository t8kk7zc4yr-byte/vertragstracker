import { openDocument, sealDocument, type Bytes } from '../crypto/aes';
import { openRecord, sealRecord, type Account, type Keys } from '../crypto/vault';
import type { Contract, Doc, ISODate } from '../domain/types';
import { dropBlobs, getBlob, listRecords, pendingUploads, putBlob, writeLocal } from './db';

/** Angaben zum Konto, die auf allen Geräten gelten. */
export interface Prefs {
  lastBackup: ISODate | null;
  /** Absender für Kündigungsschreiben. */
  senderName?: string;
  senderAddress?: string;
}
const PREFS_ID = 'prefs';
/** Einträge mit Angaben zu Dokumenten heißen doc-<id>. */
export const DOC_PREFIX = 'doc-';
export const docRecordId = (id: string) => DOC_PREFIX + id;
export const isDocRecord = (recordId: string) => recordId.startsWith(DOC_PREFIX);

/** Lädt den verschlüsselten Inhalt vom Server, wenn er hier fehlt. */
export type FetchBlob = (id: string) => Promise<Bytes>;
export class DocumentMissingError extends Error {}

export interface Loaded {
  contracts: Contract[];
  documents: Doc[];
  /** Dokumente, die nur hier liegen und noch hochgeladen werden. */
  pending: string[];
  prefs: Prefs;
  unreadable: number;
}

/** Ein entsperrtes Konto. Der Datenschlüssel liegt nur im Arbeitsspeicher und verschwindet beim Sperren. */
export class Session {
  constructor(
    readonly account: Account,
    readonly keys: Keys,
  ) {}

  /** `unreadable` zählt Einträge, die sich nicht entschlüsseln lassen, statt sie zu verschweigen. */
  async load(): Promise<Loaded> {
    const records = (await listRecords(this.account.id)).filter((r) => !r.deleted);
    const results = await Promise.allSettled(
      records.map(async (r) => ({ id: r.id, value: await openRecord(this.keys.data, this.account.id, r.id, r) })),
    );
    const readable = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    return {
      contracts: readable.filter((r) => r.id !== PREFS_ID && !isDocRecord(r.id)).map((r) => r.value as Contract),
      documents: readable.filter((r) => isDocRecord(r.id)).map((r) => r.value as Doc),
      pending: await pendingUploads(this.account.id),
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

  /** Erst der Inhalt, dann die Angaben: So gibt es nie Angaben ohne Inhalt. */
  async addDocument(doc: Doc, content: Bytes): Promise<void> {
    const bytes = await sealDocument(this.keys.data, this.account.id, doc.id, content);
    await putBlob({ accountId: this.account.id, id: doc.id, bytes: bytes.buffer, uploaded: false });
    await this.write([{ id: docRecordId(doc.id), value: doc }]);
  }

  async removeDocuments(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await writeLocal(this.account.id, ids.map((id) => ({ id: docRecordId(id), sealed: null })));
    await dropBlobs(this.account.id, ids, true);
  }

  /** Verschlüsselter Inhalt; vom Server geholte Inhalte bleiben hier für später. */
  async sealedContent(id: string, fetchBlob: FetchBlob | null): Promise<Bytes> {
    const here = await getBlob(this.account.id, id);
    if (here) return new Uint8Array(here.bytes);
    if (!fetchBlob) throw new DocumentMissingError();
    const bytes = await fetchBlob(id);
    await putBlob({ accountId: this.account.id, id, bytes: bytes.buffer, uploaded: true });
    return bytes;
  }

  async readDocument(id: string, fetchBlob: FetchBlob | null): Promise<Bytes> {
    return openDocument(this.keys.data, this.account.id, id, await this.sealedContent(id, fetchBlob));
  }

  private async write(entries: { id: string; value: unknown }[]): Promise<void> {
    await writeLocal(
      this.account.id,
      await Promise.all(entries.map(async ({ id, value }) => ({ id, sealed: await sealRecord(this.keys.data, this.account.id, id, value) }))),
    );
  }
}
