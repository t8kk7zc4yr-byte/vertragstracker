import { fromBase64, openDocument, toBase64, type Bytes } from '../crypto/aes';
import { openRecord, unlock, type Account, type Keys, type Sealed, type Secret } from '../crypto/vault';
import type { Contract, Doc, ISODate } from '../domain/types';
import { listRecords } from './db';
import { isDocRecord } from './session';

/**
 * Die Datei enthält dieselben verschlüsselten Einträge wie der Speicher und öffnet sich mit derselben Passphrase.
 * Ab Fassung 2 auf Wunsch auch die verschlüsselten Inhalte der Dokumente.
 */
interface BackupFile {
  format: 'vertragstracker-sicherung';
  v: 1 | 2;
  createdAt: string;
  account: Account;
  records: ({ id: string } & Sealed)[];
  documents?: { id: string; data: string }[];
}

export class BackupFormatError extends Error {}

/** `contents`: verschlüsselte Inhalte der Dokumente; ohne sie enthält die Sicherung nur die Angaben dazu. */
export async function createBackup(account: Account, today: ISODate, contents?: { id: string; bytes: Bytes }[]): Promise<{ name: string; text: string }> {
  const records = (await listRecords(account.id))
    .filter((r) => !r.deleted && (contents !== undefined || !isDocRecord(r.id)))
    .map(({ id, iv, data }) => ({ id, iv, data }));
  const file: BackupFile = { format: 'vertragstracker-sicherung', v: 2, createdAt: new Date().toISOString(), account, records };
  if (contents) file.documents = contents.map((c) => ({ id: c.id, data: toBase64(c.bytes) }));
  const suffix = contents ? '-mit-dokumenten' : '';
  return { name: `vertragstracker-${today}${suffix}.json`, text: JSON.stringify(file) };
}

export function parseBackup(text: string): BackupFile {
  let file: Partial<BackupFile> | null;
  try {
    file = JSON.parse(text) as Partial<BackupFile> | null;
  } catch {
    throw new BackupFormatError();
  }
  if (file?.format !== 'vertragstracker-sicherung' || (file.v !== 1 && file.v !== 2) || !file.account?.id || !Array.isArray(file.records)) throw new BackupFormatError();
  return file as BackupFile;
}

export interface OpenedBackup {
  contracts: Contract[];
  /** Nur Dokumente, deren Inhalt in der Datei steckt. */
  documents: { doc: Doc; content: () => Promise<Bytes> }[];
}

/** Öffnet mit den Schlüsseln des entsperrten Kontos oder mit Passphrase/Wiederherstellungsschlüssel der Sicherung. */
export async function openBackup(file: BackupFile, access: Keys | Secret): Promise<OpenedBackup> {
  const keys = 'data' in access ? access : await unlock(file.account, access);
  const open = (r: { id: string } & Sealed) => openRecord(keys.data, file.account.id, r.id, r);
  const contracts = (await Promise.all(file.records.filter((r) => r.id !== 'prefs' && !isDocRecord(r.id)).map(open))) as Contract[];
  const contents = new Map((file.documents ?? []).map((d) => [d.id, d.data]));
  const docs = (await Promise.all(file.records.filter((r) => isDocRecord(r.id)).map(open))) as Doc[];
  return {
    contracts,
    documents: docs
      .filter((d) => contents.has(d.id))
      .map((doc) => ({ doc, content: () => openDocument(keys.data, file.account.id, doc.id, fromBase64(contents.get(doc.id)!)) })),
  };
}
