import type { Bytes } from '../crypto/aes';
import type { DocKind } from '../domain/types';

/** Größte Datei nach dem Verkleinern. Der Server nimmt verschlüsselt höchstens 11 MiB. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Platz je Konto auf dem Server, wie in der Datenbank festgelegt. */
export const ACCOUNT_BYTES = 200 * 1024 * 1024;
/** Fotos werden auf diese Kantenlänge verkleinert. */
const MAX_EDGE = 2000;

export const DOC_KINDS: Record<DocKind, string> = {
  contract: 'Vertrag oder AGB',
  confirmation: 'Kündigungsbestätigung',
  price: 'Mitteilung über Preiserhöhung',
  proof: 'Kündigungsnachweis',
  other: 'Sonstiger Beleg',
};

export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
}

export interface Prepared {
  name: string;
  type: string;
  bytes: Bytes;
  /** Foto wurde verkleinert. */
  shrunk: boolean;
}

const SHRINKABLE = /^image\/(jpeg|png|heic|heif|webp)$/;

/** Verkleinert Fotos auf 2000 Pixel Kantenlänge als JPEG, wenn das Platz spart. */
async function shrink(file: File): Promise<Prepared | null> {
  if (!SHRINKABLE.test(file.type) || typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; // Transparente Flächen sonst schwarz
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
    if (!blob || blob.size >= file.size) return null;
    const base = file.name.replace(/\.[^.]+$/, '') || 'Foto';
    return { name: `${base}.jpg`, type: 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()), shrunk: true };
  } catch {
    return null;
  }
}

export class TooLargeError extends Error {}
/** Zusammen mehr als der Platz je Konto. */
export class FullError extends Error {}

export async function prepareFile(file: File): Promise<Prepared> {
  const prepared = (await shrink(file)) ?? {
    name: file.name || 'Dokument',
    type: file.type || 'application/octet-stream',
    bytes: new Uint8Array(await file.arrayBuffer()),
    shrunk: false,
  };
  if (prepared.bytes.byteLength > MAX_FILE_BYTES) throw new TooLargeError();
  return prepared;
}

/** Teilen-Menü (Mail, In Dateien sichern, Drucken), sonst Download. false = abgebrochen. */
export async function shareFile(file: File): Promise<boolean> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
    }
  }
  download(file);
  return true;
}

export function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** PDF und Text zeigt der Browser selbst an, alles andere wird gespeichert. */
export function openInBrowser(file: File) {
  if (!/^(application\/pdf|text\/plain)$/.test(file.type)) return download(file);
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
}
