import { useEffect, useState } from 'react';
import { passphraseProblem, suggestPassphrase, WrongSecretError } from '../crypto/vault';
import { calendarState, calendarTodos, needsQuarterlyCheck, wantedCopy } from '../domain/calendar';
import { sampleContracts } from '../domain/sample';
import { deleteAccount } from '../storage/db';
import { deleteOnServer, prepareRecovery, switchPassphrase } from '../sync/account';
import { disablePush } from '../sync/push';
import { RejectedError } from '../sync/remote';
import type { SyncStatus } from '../sync/use-sync';
import { RestoreDialog, useBackup } from './BackupDialogs';
import { CalendarDialog } from './CalendarDialog';
import { Dialog } from './Dialog';
import { day } from './format';
import { ACCOUNT_BYTES, fileSize, MAX_FILE_BYTES } from './files';
import { PassphraseField } from './PassphraseField';
import { PushSection } from './PushSection';
import { RecoverySheet } from './RecoverySheet';
import { useVault } from './vault-context';

const syncText = ({ state, at }: SyncStatus): string => {
  const time = at && `zuletzt um ${at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`;
  if (state === 'local') return 'Alles liegt verschlüsselt nur in diesem Browser. Für den Abgleich zwischen Mac und iPhone fehlt noch der Server.';
  if (state === 'busy') return 'Wird abgeglichen …';
  if (state === 'ok') return `Abgeglichen, ${time}. Der Server speichert deine Verträge nur verschlüsselt.`;
  if (state === 'rejected') return 'Der Server lehnt die Anmeldung ab.';
  return `Server nicht erreichbar${at ? `, abgeglichen ${time}` : ''}. Änderungen bleiben hier gespeichert und folgen, sobald es wieder geht.`;
};

type Usage = { bytes: number; files: number; limit: { bytes: number } };

/** Belegter Platz für Dokumente: auf dem Server die echte Zahl, sonst die Summe hier. */
function DocumentUsage() {
  const { documents, pending, remote, sync } = useVault();
  const [usage, setUsage] = useState<Usage | null>(null);
  useEffect(() => {
    if (remote && sync.state === 'ok') void remote.usage().then(setUsage, () => {});
  }, [remote, sync.state, sync.at]);
  const local = documents.reduce((sum, d) => sum + d.size, 0);
  const used = usage?.bytes ?? local;
  const limit = usage?.limit.bytes ?? ACCOUNT_BYTES;
  const share = Math.min(1, used / limit);
  const waiting = documents.filter((d) => pending.has(d.id)).length;
  return (
    <section className="block">
      <h2>Dokumente</h2>
      <p>
        {documents.length === 0 ? 'Noch keine Dokumente.' : `${documents.length === 1 ? 'Ein Dokument' : `${documents.length} Dokumente`}, ${fileSize(used)} von ${fileSize(limit)} belegt.`} Jede Datei darf
        bis {fileSize(MAX_FILE_BYTES)} groß sein. Fotos werden vorher verkleinert.
      </p>
      <div className="meter" role="meter" aria-label="Belegter Speicher" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
        <span style={{ width: `${Math.max(share * 100, used > 0 ? 1 : 0)}%` }} />
      </div>
      <p className="hint">
        {remote
          ? `Alles liegt verschlüsselt auf dem Server, ohne Dateinamen. Er sieht nur Anzahl und Größe.${waiting > 0 ? ` ${waiting === 1 ? 'Ein Dokument wartet' : `${waiting} Dokumente warten`} noch auf das Hochladen.` : ''}`
          : 'Die Dokumente liegen verschlüsselt nur in diesem Browser.'}
      </p>
    </section>
  );
}

export function Settings() {
  const { account, contracts, today, save, lock, remote, sync, syncNow, documents, prefs: { lastBackup } } = useVault();
  const { backUp, backupDialog } = useBackup();
  const [dialog, setDialog] = useState<'passphrase' | 'recovery' | 'calendar' | 'restore' | 'delete' | null>(null);
  const close = () => setDialog(null);
  const todos = calendarTodos(contracts, today);
  const forCalendar = contracts.filter((c) => todos.includes(c) || (wantedCopy(c, today) && calendarState(c, today) !== 'current'));

  return (
    <>
      <header className="page-head"><h1>Einstellungen</h1></header>

      <section className="block">
        <h2>Konto</h2>
        <p>{account.email}</p>
        <p className="hint" role="status">{syncText(sync)}</p>
        <div className="actions">
          {remote && <button type="button" className="button" disabled={sync.state === 'busy' || sync.state === 'rejected'} onClick={syncNow}>Jetzt abgleichen</button>}
          <button type="button" className="button" onClick={() => setDialog('passphrase')}>Passphrase ändern</button>
          <button type="button" className="button" onClick={() => setDialog('recovery')}>Neuer Wiederherstellungsschlüssel</button>
          <button type="button" className="button" onClick={lock}>Jetzt sperren</button>
        </div>
      </section>

      <PushSection />

      <section className="block">
        <h2>Kalender</h2>
        <p>Übernimmt alle Fristen, die noch nicht im Kalender stehen, und einen Termin je Quartal für laufend kündbare Verträge. Alarme kommen um 9 Uhr.</p>
        <button type="button" className="button" onClick={() => setDialog('calendar')}>Fristen in den Kalender</button>
      </section>

      <section className="block">
        <h2>Sicherung</h2>
        <p>Eine verschlüsselte Datei mit allen Verträgen{documents.length > 0 && ', auf Wunsch mit Dokumenten'}, am besten in iCloud Drive oder auf einer Festplatte. {lastBackup ? `Letzte Sicherung: ${day(lastBackup)}.` : 'Bisher gibt es keine.'}</p>
        <div className="actions">
          <button type="button" className="button" onClick={backUp}>Sicherung erstellen</button>
          <button type="button" className="button" onClick={() => setDialog('restore')}>Sicherung einspielen</button>
        </div>
      </section>

      <DocumentUsage />

      <section className="block">
        <h2>Testdaten</h2>
        <p>Fügt zwölf erfundene Verträge hinzu, deren Termine zum heutigen Tag passen.</p>
        <button type="button" className="button" onClick={() => save(sampleContracts(today), 'Beispielverträge hinzugefügt')}>Beispielverträge hinzufügen</button>
      </section>

      <button type="button" className="link danger" onClick={() => setDialog('delete')}>Konto von diesem Gerät löschen</button>

      {dialog === 'passphrase' && <ChangePassphrase onClose={close} />}
      {dialog === 'recovery' && <NewRecovery onClose={close} />}
      {dialog === 'calendar' && <CalendarDialog contracts={forCalendar} withQuarterlyCheck={needsQuarterlyCheck(contracts, today)} onClose={close} />}
      {dialog === 'restore' && <RestoreDialog onClose={close} />}
      {backupDialog}
      {dialog === 'delete' && <DeleteAccount onClose={close} />}
    </>
  );
}

function ChangePassphrase({ onClose }: { onClose: () => void }) {
  const { account, setAccount, notify, remote } = useVault();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const problem = next ? passphraseProblem(next) : null;
  return (
    <Dialog title="Passphrase ändern" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            setAccount(await switchPassphrase(remote, account, current, next));
            notify('Passphrase geändert');
            onClose();
          } catch (err) {
            setError(err instanceof WrongSecretError ? 'Die bisherige Passphrase stimmt nicht.' : remote ? 'Die Änderung wurde nicht bestätigt. Dafür brauchst du eine Internetverbindung.' : 'Die Änderung wurde nicht gespeichert.');
            setBusy(false);
          }
        }}
      >
        <input className="visually-hidden" type="email" name="username" autoComplete="username" value={account.email} readOnly tabIndex={-1} aria-hidden="true" />
        <PassphraseField label="Bisherige Passphrase" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />
        <PassphraseField label="Neue Passphrase" value={next} onChange={setNext} autoComplete="new-password" />
        {problem && <p className="error-text">{problem}</p>}
        <button type="button" className="link" onClick={() => setNext(suggestPassphrase())}>Passphrase vorschlagen</button>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="button primary" disabled={busy || !current || !next || !!problem}>Passphrase ändern</button>
          <button type="button" className="button" onClick={onClose}>Abbrechen</button>
        </div>
      </form>
    </Dialog>
  );
}

function NewRecovery({ onClose }: { onClose: () => void }) {
  const { account, setAccount, notify, remote } = useVault();
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [renewed, setRenewed] = useState<Awaited<ReturnType<typeof prepareRecovery>> | null>(null);
  return (
    <Dialog title="Neuer Wiederherstellungsschlüssel" onClose={onClose}>
      {renewed ? (
        <>
          <p>Der neue Schlüssel gilt erst, wenn du ihn unten bestätigst. Der alte ist danach wertlos.</p>
          <RecoverySheet
            email={account.email}
            recovery={renewed.recovery}
            confirmLabel="Neuen Schlüssel aktivieren"
            onConfirmed={async () => {
              try {
                setAccount(await renewed.activate());
                notify('Neuer Wiederherstellungsschlüssel gilt');
                onClose();
              } catch {
                setError(remote ? 'Der neue Schlüssel wurde nicht bestätigt. Prüfe die Internetverbindung und versuche es erneut.' : 'Der neue Schlüssel wurde nicht gespeichert. Der alte gilt weiter.');
              }
            }}
          />
          {error && <p className="error-text" role="alert">{error}</p>}
        </>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              setRenewed(await prepareRecovery(remote, account, passphrase));
            } catch {
              setError('Die Passphrase stimmt nicht.');
            }
            setBusy(false);
          }}
        >
          <p>Sinnvoll, wenn der alte Ausdruck verloren ging oder jemand ihn gesehen haben könnte.</p>
          <input className="visually-hidden" type="email" name="username" autoComplete="username" value={account.email} readOnly tabIndex={-1} aria-hidden="true" />
          <PassphraseField label="Passphrase" value={passphrase} onChange={setPassphrase} autoComplete="current-password" autoFocus />
          {error && <p className="error-text" role="alert">{error}</p>}
          <div className="actions">
            <button type="submit" className="button primary" disabled={busy || !passphrase}>Schlüssel erzeugen</button>
            <button type="button" className="button" onClick={onClose}>Abbrechen</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function DeleteAccount({ onClose }: { onClose: () => void }) {
  const { account, contracts, lock, remote, sync } = useVault();
  const [everywhere, setEverywhere] = useState(false);
  const [typed, setTyped] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const count = contracts.length === 1 ? 'Ein Vertrag wird' : `${contracts.length} Verträge werden`;
  const final = !remote || everywhere;
  return (
    <Dialog title="Konto löschen?" onClose={onClose}>
      {remote && (
        <label className="check">
          <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
          <span>Auch vom Server löschen, für alle Geräte</span>
        </label>
      )}
      <p>
        {final
          ? `${count} unwiderruflich gelöscht. Danach hilft nur noch eine Sicherungsdatei.`
          : 'Entfernt das Konto nur von diesem Gerät. Auf dem Server bleibt alles, du kannst dich jederzeit wieder anmelden.'}
      </p>
      {remote && !everywhere && sync.state !== 'ok' && <p className="error-text">Der letzte Abgleich fehlt. Änderungen, die noch nicht auf dem Server sind, gehen verloren.</p>}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            if (remote && everywhere) await deleteOnServer(remote, passphrase);
            await disablePush(account.id, remote).catch(() => {});
            await deleteAccount(account.id);
            lock();
          } catch (err) {
            setError(err instanceof RejectedError ? 'Die Passphrase stimmt nicht.' : 'Das Löschen hat nicht geklappt.');
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>Zur Bestätigung „{account.email}“ eintippen</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </label>
        {everywhere && <PassphraseField label="Passphrase" value={passphrase} onChange={setPassphrase} autoComplete="current-password" />}
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="button destructive" disabled={busy || typed.trim() !== account.email || (everywhere && !passphrase)}>
            {final ? 'Endgültig löschen' : 'Von diesem Gerät entfernen'}
          </button>
          <button type="button" className="button" onClick={onClose}>Abbrechen</button>
        </div>
      </form>
    </Dialog>
  );
}
