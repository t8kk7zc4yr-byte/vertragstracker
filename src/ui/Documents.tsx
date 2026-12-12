import { useEffect, useState } from 'react';
import type { Contract, Doc, DocKind, ISODate } from '../domain/types';
import { DocumentMissingError } from '../storage/session';
import { Dialog } from './Dialog';
import { DOC_KINDS, fileSize, FullError, MAX_FILE_BYTES, openInBrowser, shareFile, TooLargeError } from './files';
import { day } from './format';
import { useVault } from './vault-context';

/** Fehlertext beim Anhängen; null = hat geklappt. */
export function attachError(e: unknown): string {
  if (e instanceof TooLargeError) return `Die Datei ist größer als ${fileSize(MAX_FILE_BYTES)}. Verkleinere sie oder teile sie auf.`;
  if (e instanceof FullError) return 'Der Platz für Dokumente ist voll. Lösche erst andere Dokumente.';
  return 'Die Datei ließ sich nicht lesen.';
}

/** Dateiauswahl. Ohne „accept“ bietet das iPhone Kamera, Fotos und Dateien an. */
export function FilePicker({ label, file, onChange }: { label: string; file: File | null; onChange: (f: File | null) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="file" onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
      <small>{file ? `${file.name}, ${fileSize(file.size)}${file.type.startsWith('image/') ? '. Fotos werden vor dem Speichern verkleinert.' : ''}` : 'Foto, PDF oder andere Datei. Sie wird verschlüsselt, bevor sie das Gerät verlässt.'}</small>
    </label>
  );
}

export function AddDocumentDialog({ contract, kind: initialKind = 'contract', onClose }: { contract: Contract; kind?: DocKind; onClose: () => void }) {
  const { addDocument, today } = useVault();
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<DocKind>(initialKind);
  const [date, setDate] = useState<ISODate>(today);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={`Dokument zu ${contract.name}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!file) return;
          setBusy(true);
          setError('');
          try {
            if (await addDocument(contract.id, file, kind, date)) onClose();
          } catch (err) {
            setError(attachError(err));
          }
          setBusy(false);
        }}
      >
        <FilePicker label="Datei" file={file} onChange={setFile} />
        <div className="fields">
          <label className="field">
            <span>Art</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as DocKind)}>
              {Object.entries(DOC_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Datum</span>
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="button primary" disabled={!file || !date || busy}>{busy ? 'Wird verschlüsselt …' : 'Speichern'}</button>
          <button type="button" className="button" onClick={onClose}>Abbrechen</button>
        </div>
      </form>
    </Dialog>
  );
}

function ImageViewer({ file, onClose }: { file: File; onClose: () => void }) {
  const [url] = useState(() => URL.createObjectURL(file));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <Dialog title={file.name} onClose={onClose}>
      <img className="doc-image" src={url} alt={file.name} />
      <div className="actions">
        <button type="button" className="button" onClick={() => void shareFile(file)}>Teilen</button>
        <button type="button" className="button primary" onClick={onClose}>Schließen</button>
      </div>
    </Dialog>
  );
}

/** Dokumente am Vertrag, neueste zuerst. */
export function DocumentSection({ contract: c }: { contract: Contract }) {
  const { documents, pending, openDocument, removeDocuments, remote, notify } = useVault();
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<File | null>(null);
  const [deleting, setDeleting] = useState<Doc | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const docs = documents.filter((d) => d.contractId === c.id).sort((a, b) => b.date.localeCompare(a.date) || b.addedAt.localeCompare(a.addedAt));

  const withFile = async (d: Doc, then: (f: File) => unknown) => {
    setBusy(d.id);
    try {
      await then(await openDocument(d));
    } catch (e) {
      notify(e instanceof DocumentMissingError ? (remote ? 'Das Dokument ist auf dem Server noch nicht angekommen. Öffne es auf dem Gerät, auf dem du es hinzugefügt hast.' : 'Das Dokument fehlt auf diesem Gerät.') : 'Das Dokument ließ sich nicht öffnen. Prüfe die Verbindung.');
    }
    setBusy(null);
  };

  return (
    <section className="block">
      <h2>Dokumente</h2>
      {docs.length === 0 && <p className="hint">Noch keine. Hier kannst du Vertrag, AGB, Bestätigungen und Belege verschlüsselt ablegen.</p>}
      {docs.length > 0 && (
        <ul className="rows">
          {docs.map((d) => (
            <li key={d.id} className="doc-row">
              <div>
                <span><strong>{DOC_KINDS[d.kind]}</strong> vom {day(d.date)}</span>
                <span className="hint">{d.name}, {fileSize(d.size)}{remote && pending.has(d.id) && ', noch nicht abgeglichen'}</span>
              </div>
              <div className="doc-actions">
                <button type="button" className="link" disabled={busy === d.id} onClick={() => withFile(d, (f) => (f.type.startsWith('image/') ? setViewing(f) : openInBrowser(f)))}>
                  {busy === d.id ? 'Wird geladen …' : 'Öffnen'}
                </button>
                <button type="button" className="link" disabled={busy === d.id} onClick={() => withFile(d, shareFile)}>Teilen</button>
                <button type="button" className="link danger" aria-label={`${d.name} löschen`} onClick={() => setDeleting(d)}>Löschen</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="button" onClick={() => setAdding(true)}>Dokument hinzufügen</button>

      {adding && <AddDocumentDialog contract={c} onClose={() => setAdding(false)} />}
      {viewing && <ImageViewer file={viewing} onClose={() => setViewing(null)} />}
      {deleting && (
        <Dialog title="Dokument löschen?" onClose={() => setDeleting(null)}>
          <p>
            {DOC_KINDS[deleting.kind]} vom {day(deleting.date)} ({deleting.name}) verschwindet auf allen Geräten{remote ? ' und vom Server' : ''}. Das lässt sich nicht rückgängig machen, außer mit einer Sicherung, die Dokumente enthält.
          </p>
          <div className="actions">
            <button type="button" className="button destructive" onClick={async () => (await removeDocuments([deleting.id], 'Dokument gelöscht')) && setDeleting(null)}>Endgültig löschen</button>
            <button type="button" className="button" onClick={() => setDeleting(null)}>Abbrechen</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
