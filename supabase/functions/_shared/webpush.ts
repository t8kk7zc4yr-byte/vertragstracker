/** Web Push nach RFC 8291 (Verschlüsselung) und RFC 8292 (VAPID), nur mit WebCrypto. */
type Bytes = Uint8Array<ArrayBuffer>;

export interface Device {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface Vapid {
  publicKey: string;
  privateKey: JsonWebKey;
}

const utf8 = (s: string) => new TextEncoder().encode(s) as Bytes;
export const toUrl64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromUrl64 = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

async function hkdf(secret: Bytes, salt: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

export async function encrypt(text: string, device: Pick<Device, 'p256dh' | 'auth'>, sender?: CryptoKeyPair, salt: Bytes = crypto.getRandomValues(new Uint8Array(16))): Promise<Bytes> {
  const pair = sender ?? ((await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])) as CryptoKeyPair);
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const receiverPublic = fromUrl64(device.p256dh);
  const receiver = await crypto.subtle.importKey('raw', receiverPublic, ECDH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: receiver }, pair.privateKey, 256));
  const ikm = await hkdf(shared, fromUrl64(device.auth), concat(utf8('WebPush: info\0'), receiverPublic, senderPublic), 32);
  const cek = await hkdf(ikm, salt, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(ikm, salt, utf8('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(utf8(text), new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0, senderPublic.length]), senderPublic, data);
}

export async function newVapid(): Promise<Vapid> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return {
    publicKey: toUrl64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    privateKey: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
}

export async function vapidHeader(endpoint: string, vapid: Vapid, subject: string, now = Date.now()): Promise<string> {
  const part = (v: unknown) => toUrl64(utf8(JSON.stringify(v)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const key = await crypto.subtle.importKey('jwk', vapid.privateKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(unsigned)));
  return `vapid t=${unsigned}.${toUrl64(signature)}, k=${vapid.publicKey}`;
}

/** ok: angenommen · gone: Gerät abgemeldet · failed: später erneut versuchen */
export async function send(device: Device, text: string, vapid: Vapid, subject: string): Promise<'ok' | 'gone' | 'failed'> {
  try {
    const res = await fetch(device.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: await vapidHeader(device.endpoint, vapid, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
      body: await encrypt(text, device),
    });
    if (!res.ok) console.error(`Push abgelehnt: ${res.status}`);
    return res.ok ? 'ok' : [404, 410].includes(res.status) ? 'gone' : 'failed';
  } catch {
    return 'failed';
  }
}
