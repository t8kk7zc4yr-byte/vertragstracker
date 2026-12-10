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
