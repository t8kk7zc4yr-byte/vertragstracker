/** AES-256-GCM und Base64. Getrennt von vault.ts, weil der Service Worker nur dies braucht. */
export type Bytes = Uint8Array<ArrayBuffer>;

export interface Sealed {
  iv: string;
  data: string;
}

export const utf8 = (s: string) => new TextEncoder().encode(s) as Bytes;
export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export const fromBase64 = (s: string): Bytes => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function seal(key: CryptoKey, plain: Bytes, context: string): Promise<Sealed> {
  const iv = random(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(context) }, key, plain);
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

export async function open(key: CryptoKey, sealed: Sealed, context: string): Promise<Bytes> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData: utf8(context) },
    key,
    fromBase64(sealed.data),
  );
  return new Uint8Array(plain);
}

const noticeContext = (accountId: string, tag: string) => `${accountId}/notice/${tag}`;

/** Text einer Push-Nachricht. Server und Push-Dienst sehen nur den verschlüsselten Inhalt. */
export const sealNotice = (key: CryptoKey, accountId: string, tag: string, value: unknown): Promise<Sealed> =>
  seal(key, utf8(JSON.stringify(value)), noticeContext(accountId, tag));
export const openNotice = async (key: CryptoKey, accountId: string, tag: string, sealed: Sealed): Promise<unknown> =>
  JSON.parse(new TextDecoder().decode(await open(key, sealed, noticeContext(accountId, tag))));

const blobContext = (accountId: string, id: string) => `${accountId}/document/${id}`;

/** Inhalt eines Dokuments: 12 Byte IV, danach der verschlüsselte Inhalt. */
export async function sealDocument(key: CryptoKey, accountId: string, id: string, plain: Bytes): Promise<Bytes> {
  const iv = random(12);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(blobContext(accountId, id)) }, key, plain));
  const out = new Uint8Array(12 + data.length);
  out.set(iv);
  out.set(data, 12);
  return out;
}

export async function openDocument(key: CryptoKey, accountId: string, id: string, sealed: Bytes): Promise<Bytes> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12), additionalData: utf8(blobContext(accountId, id)) }, key, sealed.slice(12));
  return new Uint8Array(plain);
}
