import { openRecord, unlock, type Account, type Keys, type Sealed, type Secret } from '../crypto/vault';
import type { Contract, ISODate } from '../domain/types';
import { listRecords } from './db';

/** Die Datei enthält dieselben verschlüsselten Einträge wie der Speicher und öffnet sich mit derselben Passphrase. */
interface BackupFile {
  format: 'vertragstracker-sicherung';
  v: 1;
  createdAt: string;
  account: Account;
  records: ({ id: string } & Sealed)[];
}

export class BackupFormatError extends Error {}

export async function createBackup(account: Account, today: ISODate): Promise<{ name: string; text: string }> {
  const records = (await listRecords(account.id)).filter((r) => !r.deleted).map(({ id, iv, data }) => ({ id, iv, data }));
  const file: BackupFile = { format: 'vertragstracker-sicherung', v: 1, createdAt: new Date().toISOString(), account, records };
  return { name: `vertragstracker-${today}.json`, text: JSON.stringify(file) };
}

export function parseBackup(text: string): BackupFile {
  let file: Partial<BackupFile> | null;
  try {
    file = JSON.parse(text) as Partial<BackupFile> | null;
  } catch {
    throw new BackupFormatError();
  }
  if (file?.format !== 'vertragstracker-sicherung' || file.v !== 1 || !file.account?.id || !Array.isArray(file.records)) throw new BackupFormatError();
  return file as BackupFile;
}

/** Öffnet mit den Schlüsseln des entsperrten Kontos oder mit Passphrase/Wiederherstellungsschlüssel der Sicherung. */
export async function openBackup(file: BackupFile, access: Keys | Secret): Promise<Contract[]> {
  const keys = 'data' in access ? access : await unlock(file.account, access);
  const values = await Promise.all(file.records.filter((r) => r.id !== 'prefs').map((r) => openRecord(keys.data, file.account.id, r.id, r)));
  return values as Contract[];
}
