import type { Account, Sealed } from '../crypto/vault';

/** Ein verschlüsselter Eintrag. Lesbar sind nur Kennung, Änderungszeit und Abgleichstand. */
export interface StoredRecord extends Sealed {
  accountId: string;
  id: string;
  updatedAt: string;
  /** Zuletzt gesehene Fassung auf dem Server; 0 = dort noch unbekannt. */
  rev: number;
  /** Hier geändert, aber noch nicht abgeglichen. */
  dirty: boolean;
  /** Gelöscht, der Server weiß es noch nicht. */
  deleted: boolean;
}

const DB_NAME = 'vertragstracker';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (e.oldVersion < 1) {
        db.createObjectStore('accounts', { keyPath: 'id' });
        db.createObjectStore('records', { keyPath: ['accountId', 'id'] }).createIndex('accountId', 'accountId');
      }
      db.createObjectStore('noticeKeys');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const req = work(tx);
      // Erst nach Abschluss der Transaktion gilt etwas als gespeichert.
      tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Speichern abgebrochen'));
    });
  } finally {
    db.close();
  }
}

export const listAccounts = () => run<Account[]>(['accounts'], 'readonly', (tx) => tx.objectStore('accounts').getAll());

export const putAccount = (account: Account) =>
  run<void>(['accounts'], 'readwrite', (tx) => void tx.objectStore('accounts').put(account));

/** Alle Einträge samt Löschvermerken. Einträge der ersten Version kennen noch keinen Abgleichstand. */
export const listRecords = async (accountId: string): Promise<StoredRecord[]> =>
  (await run<StoredRecord[]>(['records'], 'readonly', (tx) => tx.objectStore('records').index('accountId').getAll(accountId))).map((r) => ({
    ...r,
    rev: r.rev ?? 0,
    dirty: r.dirty ?? true,
    deleted: r.deleted ?? false,
  }));

/** Änderungen von diesem Gerät. `sealed: null` löscht. */
export const writeLocal = (accountId: string, changes: { id: string; sealed: Sealed | null }[]) =>
  run<void>(['records'], 'readwrite', (tx) => {
    const store = tx.objectStore('records');
    const updatedAt = new Date().toISOString();
    for (const { id, sealed } of changes) {
      const req = store.get([accountId, id]) as IDBRequest<StoredRecord | undefined>;
      req.onsuccess = () => {
        const rev = req.result?.rev ?? 0;
        if (sealed) store.put({ accountId, id, updatedAt, rev, dirty: true, deleted: false, iv: sealed.iv, data: sealed.data });
        else if (rev > 0) store.put({ accountId, id, updatedAt, rev, dirty: true, deleted: true, iv: '', data: '' });
        else store.delete([accountId, id]);
      };
    }
  });

export interface SyncStep {
  id: string;
  /** Fassung, auf der die Entscheidung beruht (null = gab es hier nicht). */
  seen: Pick<StoredRecord, 'iv' | 'deleted'> | null;
  next: StoredRecord | null;
  /** Der Server hat unsere Fassung angenommen: Bei neuerer Änderung hier nur den Stand nachziehen. */
  pushed?: boolean;
}

/** Übernimmt das Ergebnis eines Abgleichs, ohne zwischenzeitliche Änderungen zu überschreiben. */
export const applySync = (accountId: string, steps: SyncStep[]) =>
  run<void>(['records'], 'readwrite', (tx) => {
    const store = tx.objectStore('records');
    for (const { id, seen, next, pushed } of steps) {
      const req = store.get([accountId, id]) as IDBRequest<StoredRecord | undefined>;
      req.onsuccess = () => {
        const now = req.result;
        const unchanged = now ? seen !== null && now.iv === seen.iv && (now.deleted ?? false) === seen.deleted : seen === null;
        if (unchanged && next) store.put(next);
        else if (unchanged) store.delete([accountId, id]);
        else if (now && pushed) store.put({ ...now, rev: next?.rev ?? 0 });
      };
    }
  });

/** Schlüssel für Push-Texte; nicht auslesbar, nur vom Browser benutzbar. */
export const putNoticeKey = (accountId: string, key: CryptoKey) =>
  run<void>(['noticeKeys'], 'readwrite', (tx) => void tx.objectStore('noticeKeys').put(key, accountId));
export const getNoticeKey = (accountId: string) =>
  run<CryptoKey | undefined>(['noticeKeys'], 'readonly', (tx) => tx.objectStore('noticeKeys').get(accountId));
export const deleteNoticeKey = (accountId: string) =>
  run<void>(['noticeKeys'], 'readwrite', (tx) => void tx.objectStore('noticeKeys').delete(accountId));

/** Entfernt ein Konto samt allen Einträgen von diesem Gerät. */
export const deleteAccount = (accountId: string) =>
  run<void>(['accounts', 'records', 'noticeKeys'], 'readwrite', (tx) => {
    tx.objectStore('accounts').delete(accountId);
    tx.objectStore('noticeKeys').delete(accountId);
    tx.objectStore('records').delete(IDBKeyRange.bound([accountId], [accountId, []]));
  });
