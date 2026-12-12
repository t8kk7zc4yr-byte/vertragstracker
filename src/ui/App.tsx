import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Account } from '../crypto/vault';
import { localToday } from '../domain/dates';
import { withCurrentPrice } from '../domain/price';
import type { Contract, Doc, DocKind, ISODate } from '../domain/types';
import { DocumentMissingError, Session, type Prefs } from '../storage/session';
import { MissingError } from '../sync/remote';
import { Syncer } from '../sync/sync';
import { usePushRefresh, useSync } from '../sync/use-sync';
import { ContractDetail } from './ContractDetail';
import { ContractForm } from './ContractForm';
import { ContractList } from './ContractList';
import { Costs } from './Costs';
import { Gate } from './Gate';
import { Home } from './Home';
import { Icon, type IconName } from './Icon';
import { ACCOUNT_BYTES, FullError, prepareFile } from './files';
import { Settings } from './Settings';
import { VaultContext } from './vault-context';

const LOCK_AFTER_MS = 5 * 60_000;

export function App() {
  const [open, setOpen] = useState<{ session: Session; syncer: Syncer | null } | null>(null);
  const [locked, setLocked] = useState(false);
  const lock = useCallback((reason: 'idle' | 'user') => {
    setOpen((o) => {
      o?.syncer?.remote.close();
      return null;
    });
    setLocked(reason === 'idle');
  }, []);
  if (!open) {
    return (
      <Gate
        onOpen={(account, keys, remote) => {
          const session = new Session(account, keys);
          setOpen({ session, syncer: remote && new Syncer(session, remote) });
        }}
        lockedByTimer={locked}
      />
    );
  }
  return <Workspace key={open.session.account.id} session={open.session} syncer={open.syncer} lock={lock} />;
}

/** Sperrt nach fünf Minuten ohne Eingabe, auch wenn das Gerät zwischendurch geschlafen hat. */
function useAutoLock(lock: () => void) {
  useEffect(() => {
    let last = Date.now();
    const check = () => {
      if (Date.now() - last > LOCK_AFTER_MS) lock();
    };
    const touch = () => {
      check();
      last = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 5000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      document.removeEventListener('visibilitychange', check);
      clearInterval(timer);
    };
  }, [lock]);
}

function useToday() {
  const [today, setToday] = useState(localToday);
  useEffect(() => {
    const update = () => setToday(localToday());
    const timer = setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return today;
}

function useRoute(): string[] {
  const read = () => {
    try {
      return location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
    } catch {
      return ['']; // beschädigte Adresse
    }
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return route;
}

const NAV: { path: string; label: string; icon: IconName }[] = [
  { path: '', label: 'Start', icon: 'home' },
  { path: 'vertraege', label: 'Verträge', icon: 'list' },
  { path: 'kosten', label: 'Kosten', icon: 'bars' },
  { path: 'einstellungen', label: 'Einstellungen', icon: 'gear' },
];

function Workspace({ session, syncer, lock }: { session: Session; syncer: Syncer | null; lock: (reason: 'idle' | 'user') => void }) {
  const [account, setAccount] = useState<Account>(session.account);
  const [stored, setContracts] = useState<Contract[] | null>(null);
  const [unreadable, setUnreadable] = useState(0);
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [prefs, setPrefs] = useState<Prefs>({ lastBackup: null });
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const today = useToday();
  // Angekündigte Preise gelten ab ihrem Tag, ohne dass jemand etwas speichert.
  const contracts = useMemo(() => stored?.map((c) => withCurrentPrice(c, today)) ?? null, [stored, today]);
  const route = useRoute();
  useAutoLock(useCallback(() => lock('idle'), [lock]));

  const reload = useCallback(async () => {
    const r = await session.load();
    // Dokumente zu einem anderswo gelöschten Vertrag räumen sich selbst weg.
    const known = new Set(r.contracts.map((c) => c.id));
    const orphans = r.unreadable === 0 ? r.documents.filter((d) => !known.has(d.contractId)) : [];
    if (orphans.length > 0) await session.removeDocuments(orphans.map((d) => d.id));
    setContracts(r.contracts);
    setDocuments(r.documents.filter((d) => !orphans.includes(d)));
    setPending(new Set(r.pending));
    setUnreadable(r.unreadable);
    setPrefs(r.prefs);
    return r.contracts;
  }, [session]);

  const { status, syncNow, syncSoon } = useSync(syncer, today, async (r) => {
    setAccount(r.account);
    if (r.quotaFull) setToast({ text: 'Der Speicher für Dokumente auf dem Server ist voll. Neue Dokumente bleiben nur auf diesem Gerät, bis du andere löschst.', error: true });
    if (r.uploaded > 0 && !r.pulled) setPending(new Set((await session.load()).pending));
    if (!r.pulled && r.conflicts.length === 0) return;
    const fresh = await reload();
    const names = fresh.filter((c) => r.conflicts.includes(c.id)).map((c) => c.name);
    if (names.length > 0) setToast({ text: `Auf zwei Geräten geändert: ${names.join(', ')}. Es gilt die neuere Fassung, prüfe sie bitte.`, error: true });
  });
  usePushRefresh(syncer, session);

  useEffect(() => {
    // Ein Tipp auf eine Push-Nachricht soll kein offenes Formular verwerfen.
    const onMessage = (e: MessageEvent) => {
      const target = (e.data as { goTo?: unknown } | null)?.goTo;
      if (typeof target === 'string' && target.startsWith('#/') && !/^#\/(neu|bearbeiten)/.test(location.hash)) location.hash = target;
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    let active = true;
    reload().then(
      () => {},
      () => active && setToast({ text: 'Die Verträge konnten nicht geladen werden. Lade die Seite neu.', error: true }),
    );
    return () => {
      active = false;
    };
  }, [reload]);

  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const notify = useCallback((text: string) => setToast({ text, error: false }), []);
  const guarded = async (work: () => Promise<void>, message?: string) => {
    try {
      await work();
      syncSoon();
      if (message) notify(message);
      return true;
    } catch {
      setToast({ text: 'Speichern hat nicht geklappt. Die Änderung ist nicht übernommen.', error: true });
      return false;
    }
  };
  const save = (changed: Contract[], message?: string) =>
    guarded(async () => {
      await session.save(changed);
      const byId = new Map(changed.map((c) => [c.id, c]));
      setContracts((old) => [...(old ?? []).filter((c) => !byId.has(c.id)), ...changed]);
    }, message);
  const remove = (id: string, message?: string) =>
    guarded(async () => {
      await session.removeDocuments(documents.filter((d) => d.contractId === id).map((d) => d.id));
      await session.remove(id);
      setContracts((old) => (old ?? []).filter((c) => c.id !== id));
      setDocuments((old) => old.filter((d) => d.contractId !== id));
    }, message);

  const addDocument = async (contractId: string, file: File, kind: DocKind, date: ISODate, message?: string) => {
    const prepared = await prepareFile(file);
    if (documents.reduce((sum, d) => sum + d.size, 0) + prepared.bytes.byteLength > ACCOUNT_BYTES) throw new FullError();
    return guarded(async () => {
      const doc: Doc = { id: crypto.randomUUID(), contractId, kind, date, name: prepared.name, type: prepared.type, size: prepared.bytes.byteLength, addedAt: new Date().toISOString() };
      await session.addDocument(doc, prepared.bytes);
      setDocuments((old) => [...old, doc]);
      setPending((old) => new Set(old).add(doc.id));
    }, message ?? (prepared.shrunk ? 'Foto verkleinert und verschlüsselt gespeichert' : 'Dokument verschlüsselt gespeichert'));
  };
  const removeDocuments = (ids: string[], message?: string) =>
    guarded(async () => {
      await session.removeDocuments(ids);
      setDocuments((old) => old.filter((d) => !ids.includes(d.id)));
    }, message);
  const openDocument = async (doc: Doc) => {
    const remote = syncer?.remote;
    const bytes = await session.readDocument(doc.id, remote ? (id) => remote.downloadBlob(id) : null).catch((e: unknown) => {
      throw e instanceof MissingError ? new DocumentMissingError() : e;
    });
    return new File([bytes], doc.name, { type: doc.type });
  };

  const savePrefs = (changed: Partial<Prefs>, message?: string) =>
    guarded(async () => {
      const next = { ...prefs, ...changed };
      await session.savePrefs(next);
      setPrefs(next);
    }, message);

  if (!contracts) return <main className="loading" aria-busy="true">{toast ? toast.text : 'Verträge werden entschlüsselt …'}</main>;

  const [page, arg] = route;
  const current = contracts.find((c) => c.id === arg);
  const section = ['vertrag', 'neu', 'bearbeiten'].includes(page) ? 'vertraege' : page;

  return (
    <VaultContext value={{ contracts, today, session, remote: syncer?.remote ?? null, sync: status, syncNow, prefs, savePrefs, account, setAccount, save, remove, documents, pending, addDocument, removeDocuments, openDocument, reload: async () => void (await reload()), notify, lock: () => lock('user') }}>
      <div className="app">
        <nav className="nav" aria-label="Bereiche">
          <p className="brand">Vertragstracker</p>
          {NAV.map((n) => (
            <a key={n.path} href={`#/${n.path}`} aria-current={section === n.path ? 'page' : undefined}>
              <Icon name={n.icon} />
              <span>{n.label}</span>
            </a>
          ))}
          <button type="button" className="nav-lock" onClick={() => lock('user')}>
            <Icon name="lock" />
            <span>Sperren</span>
          </button>
        </nav>
        <main className="page">
          {unreadable > 0 && (
            <p className="notice urgent" role="alert">
              {unreadable === 1 ? 'Ein Eintrag lässt' : `${unreadable} Einträge lassen`} sich nicht entschlüsseln und {unreadable === 1 ? 'fehlt' : 'fehlen'} in den Listen.
            </p>
          )}
          {status.state === 'rejected' && (
            <div className="notice urgent" role="alert">
              <p>Der Abgleich ist angehalten, weil der Server die Anmeldung ablehnt. Hast du die Passphrase auf einem anderen Gerät geändert? Dann sperre die App und öffne sie mit der neuen.</p>
              <button type="button" className="button" onClick={() => lock('user')}>Sperren</button>
            </div>
          )}
          {page === '' && <Home />}
          {page === 'vertraege' && <ContractList key={arg} category={arg} />}
          {page === 'kosten' && <Costs />}
          {page === 'einstellungen' && <Settings />}
          {page === 'neu' && <ContractForm />}
          {page === 'bearbeiten' && current && <ContractForm key={current.id} contract={current} />}
          {page === 'vertrag' && current && <ContractDetail key={current.id} contract={current} />}
          {((['vertrag', 'bearbeiten'].includes(page) && !current) || !['', 'vertraege', 'kosten', 'einstellungen', 'neu', 'bearbeiten', 'vertrag'].includes(page)) && (
            <div className="empty">
              <h1>Nicht gefunden</h1>
              <p>Diesen Vertrag gibt es nicht mehr.</p>
              <a className="button" href="#/vertraege">Zu den Verträgen</a>
            </div>
          )}
        </main>
        <div className="toast-area" role="status" aria-live="polite">
          {toast && (
            <div className={toast.error ? 'toast error' : 'toast'}>
              {toast.text}
              {toast.error && <button type="button" className="link" onClick={() => setToast(null)}>Schließen</button>}
            </div>
          )}
        </div>
      </div>
    </VaultContext>
  );
}
