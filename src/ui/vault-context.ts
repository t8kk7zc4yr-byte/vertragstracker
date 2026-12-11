import { createContext, use } from 'react';
import type { Account } from '../crypto/vault';
import type { Contract, ISODate } from '../domain/types';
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
  remove: (id: string, message?: string) => Promise<boolean>;
  notify: (text: string) => void;
  lock: () => void;
}

export const VaultContext = createContext<Vault | null>(null);

export function useVault(): Vault {
  const vault = use(VaultContext);
  if (!vault) throw new Error('Nur im entsperrten Zustand verfügbar');
  return vault;
}
