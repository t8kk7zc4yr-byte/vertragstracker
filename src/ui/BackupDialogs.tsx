import { useState } from 'react';
import { WrongSecretError } from '../crypto/vault';
import type { Bytes } from '../crypto/aes';
import { BackupFormatError, createBackup, openBackup, parseBackup, type OpenedBackup } from '../storage/backup';
import { deliver } from './deliver';
import { Dialog } from './Dialog';
import { fileSize } from './files';
import { useVault } from './vault-context';

/** Ab dieser Größe rät die App zur Sicherung ohne Dokumente. */
const LARGE_BYTES = 50 * 1024 * 1024;

/** Ohne Dokumente sichert der Knopf sofort, sonst fragt ein Dialog, ob sie mit hinein sollen. */
export function useBackup() {
  const { account, today, savePrefs, notify, documents, session, remote } = useVault();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = documents.reduce((sum, d) => sum + d.size, 0);

  const run = async (withDocs: boolean) => {
    setBusy(true);
    setError('');
    try {
      let contents: { id: string; bytes: Bytes }[] | undefined;
      if (withDocs) {
        const fetchBlob = remote ? (id: string) => remote.downloadBlob(id) : null;
        const got = await Promise.allSettled(documents.map(async (d) => ({ id: d.id, bytes: await session.sealedContent(d.id, fetchBlob) })));
        contents = got.flatMap((g) => (g.status === 'fulfilled' ? [g.value] : []));
        if (contents.length < documents.length) {
          setBusy(false);
          return setError(`${documents.length - contents.length} Dokumente ließen sich nicht laden. Prüfe die Verbindung und versuch es noch einmal, oder sichere ohne Dokumente.`);
        }
      }
      const { name, text } = await createBackup(account, today, contents);
      if (await deliver(name, text, 'application/json')) {
        await savePrefs({ lastBackup: today }, withDocs ? 'Sicherung mit Dokumenten erstellt' : 'Sicherung erstellt');
        setAsking(false);
      } else notify('Keine Sicherung erstellt');
    } catch {
      setError('Die Sicherung ließ sich nicht erstellen.');
    }
    setBusy(false);
  };

  const backUp = () => (documents.length === 0 ? void run(false) : setAsking(true));
  const backupDialog = asking && (
    <Dialog title="Sicherung erstellen" onClose={() => setAsking(false)}>
      <p>
        Deine {documents.length === 1 ? 'eine Datei braucht' : `${documents.length} Dokumente brauchen`} zusammen {fileSize(total)}. Mit Dokumenten wird die Sicherung etwa {fileSize(total * 1.35)} groß.
      </p>
      {total > LARGE_BYTES ? (
        <p>
          Das ist viel für eine einzelne Datei. Sichere die Verträge regelmäßig ohne Dokumente und nur ab und zu mit Dokumenten. Die Dokumente liegen {remote ? 'außerdem verschlüsselt auf dem Server' : 'sonst nur auf diesem Gerät'}.
        </p>
      ) : (
        <p className="hint">Ohne Dokumente enthält die Sicherung alle Verträge, aber keine Dateien.</p>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className={total > LARGE_BYTES ? 'button' : 'button primary'} disabled={busy} onClick={() => run(true)}>{busy ? 'Wird erstellt …' : 'Mit Dokumenten'}</button>
        <button type="button" className={total > LARGE_BYTES ? 'button primary' : 'button'} disabled={busy} onClick={() => run(false)}>Ohne Dokumente</button>
        <button type="button" className="button" onClick={() => setAsking(false)}>Abbrechen</button>
      </div>
    </Dialog>
  );
  return { backUp, backupDialog };
}

async function openWithEither(file: ReturnType<typeof parseBackup>, secret: string): Promise<OpenedBackup> {
  try {
    return await openBackup(file, { passphrase: secret });
  } catch (e) {
    if (!(e instanceof WrongSecretError)) throw e;
    return openBackup(file, { recovery: secret });
  }
}

export function RestoreDialog({ onClose }: { onClose: () => void }) {
  const { session, contracts, save, documents, reload } = useVault();
  const [file, setFile] = useState<ReturnType<typeof parseBackup> | null>(null);
  const [opened, setFound] = useState<OpenedBackup | null>(null);
  const found = opened?.contracts ?? null;
  const knownDocs = new Set(documents.map((d) => d.id));
  const newDocs = opened?.documents.filter((d) => !knownDocs.has(d.doc.id)) ?? [];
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
          {newDocs.length > 0 && (newDocs.length === 1 ? ' Dazu kommt ein Dokument, das hier fehlt.' : ` Dazu kommen ${newDocs.length} Dokumente, die hier fehlen.`)}
        </p>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="button primary" disabled={!found?.length} onClick={async () => {
            if (!found || !(await save(found, newDocs.length ? undefined : 'Sicherung eingespielt'))) return;
            try {
              // Neu verschlüsselt mit dem Schlüssel dieses Kontos, auch wenn die Sicherung aus einem anderen stammt.
              for (const { doc, content } of newDocs) await session.addDocument(doc, await content());
              await reload();
              onClose();
            } catch {
              setError('Die Verträge sind eingespielt, aber nicht alle Dokumente. Versuch es noch einmal.');
            }
          }}>Einspielen</button>
        <button type="button" className="button" onClick={onClose}>Abbrechen</button>
      </div>
    </Dialog>
  );
}
