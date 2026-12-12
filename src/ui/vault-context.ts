import { createContext, use } from 'react';
import type { Account } from '../crypto/vault';
import type { Contract, Doc, DocKind, ISODate } from '../domain/types';
import type { Prefs, Session } from '../storage/session';
import type { Remote } from '../sync/remote';
import type { SyncStatus } from '../sync/use-sync';

export interface Vault {
  contracts: Contract[];
  today: ISODate;
  session: Session;
  /** null: App läuft ohne Server. */
  remote: Remote | null;
  sync: SyncStatus;
  syncNow: () => Promise<void>;
  prefs: Prefs;
  savePrefs: (changed: Partial<Prefs>, message?: string) => Promise<boolean>;
  account: Account;
  setAccount: (a: Account) => void;
  /** Speichert verschlüsselt; true, wenn es geklappt hat. */
  save: (changed: Contract[], message?: string) => Promise<boolean>;
  /** Löscht den Vertrag samt seinen Dokumenten. */
  remove: (id: string, message?: string) => Promise<boolean>;
  documents: Doc[];
  /** Dokumente, die noch nicht auf dem Server sind. */
  pending: Set<string>;
  addDocument: (contractId: string, file: File, kind: DocKind, date: ISODate, message?: string) => Promise<boolean>;
  removeDocuments: (ids: string[], message?: string) => Promise<boolean>;
  /** Entschlüsselt; holt den Inhalt bei Bedarf vom Server. */
  openDocument: (doc: Doc) => Promise<File>;
  reload: () => Promise<void>;
  notify: (text: string) => void;
  lock: () => void;
}

export const VaultContext = createContext<Vault | null>(null);

export function useVault(): Vault {
  const vault = use(VaultContext);
  if (!vault) throw new Error('Nur im entsperrten Zustand verfügbar');
  return vault;
}
