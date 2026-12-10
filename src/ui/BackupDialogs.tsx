import { useState } from 'react';
import { WrongSecretError } from '../crypto/vault';
import type { Contract } from '../domain/types';
import { BackupFormatError, createBackup, openBackup, parseBackup } from '../storage/backup';
import { Dialog } from './Dialog';
import { useVault } from './vault-context';

/** Auf Touch-Geräten über das Teilen-Menü („In Dateien sichern“), sonst als Download. false = abgebrochen. */
async function deliver(name: string, text: string): Promise<boolean> {
  const file = new File([text], name, { type: 'application/json' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export function useBackup() {
  const { account, today, setLastBackup, notify } = useVault();
  return async () => {
    const { name, text } = await createBackup(account, today);
    if (await deliver(name, text)) await setLastBackup(today);
    else notify('Keine Sicherung erstellt');
  };
}

async function openWithEither(file: ReturnType<typeof parseBackup>, secret: string): Promise<Contract[]> {
  try {
    return await openBackup(file, { passphrase: secret });
  } catch (e) {
    if (!(e instanceof WrongSecretError)) throw e;
    return openBackup(file, { recovery: secret });
  }
}

export function RestoreDialog({ onClose }: { onClose: () => void }) {
  const { session, contracts, save } = useVault();
  const [file, setFile] = useState<ReturnType<typeof parseBackup> | null>(null);
  const [found, setFound] = useState<Contract[] | null>(null);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const existing = new Set(contracts.map((c) => c.id));
  const overwritten = found?.filter((c) => existing.has(c.id)).length ?? 0;

  const read = async (f: File) => {
    setError('');
    setFound(null);
    setFile(null);
    try {
      const parsed = parseBackup(await f.text());
      if (parsed.account.id === session.account.id) setFound(await openBackup(parsed, session.keys));
      else setFile(parsed);
    } catch (e) {
      setError(e instanceof BackupFormatError ? 'Das ist keine Sicherung aus dem Vertragstracker.' : 'Die Sicherung ist beschädigt und lässt sich nicht öffnen.');
    }
  };

  return (
    <Dialog title="Sicherung einspielen" onClose={onClose}>
      <label className="field">
        <span>Sicherungsdatei</span>
        <input type="file" accept=".json,application/json" onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} />
      </label>
      {file && !found && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              setFound(await openWithEither(file, secret));
            } catch (err) {
              setError(err instanceof WrongSecretError ? 'Damit lässt sich die Sicherung nicht öffnen.' : 'Die Sicherung ist beschädigt und lässt sich nicht öffnen.');
            }
            setBusy(false);
          }}
        >
          <p>Die Datei stammt aus dem Konto {file.account.email}. Gib die Passphrase ein, die beim Sichern galt, oder den damaligen Wiederherstellungsschlüssel.</p>
          <label className="field">
            <span>Passphrase oder Schlüssel</span>
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
          </label>
          <button type="submit" className="button" disabled={busy || !secret}>{busy ? 'Wird geöffnet …' : 'Öffnen'}</button>
        </form>
      )}
      {found && (
        <p>
          {found.length === 1 ? 'Ein Vertrag' : `${found.length} Verträge`} gefunden.{' '}
          {overwritten > 0 && `${overwritten === 1 ? 'Einer davon ist' : `${overwritten} davon sind`} schon da und ${overwritten === 1 ? 'wird' : 'werden'} durch den Stand der Sicherung ersetzt. `}
          Alle anderen Verträge bleiben, wie sie sind.
        </p>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="button primary" disabled={!found?.length} onClick={async () => found && (await save(found, 'Sicherung eingespielt')) && onClose()}>Einspielen</button>
        <button type="button" className="button" onClick={onClose}>Abbrechen</button>
      </div>
    </Dialog>
  );
}
