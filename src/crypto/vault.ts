import { argon2id } from 'hash-wasm';
import { fromBase64, open, random, seal, toBase64, utf8, type Bytes, type Sealed } from './aes';

export type { Sealed } from './aes';

/**
 * Ende-zu-Ende-Verschlüsselung eines Kontos.
 *
 * Ein zufälliger Datenschlüssel verschlüsselt alle Einträge (AES-256-GCM). Er selbst liegt nur
 * verpackt vor: einmal mit einem Schlüssel aus der Passphrase (Argon2id), einmal mit einem aus dem
 * Wiederherstellungsschlüssel. Gespeichert werden ausschließlich die Verpackungen.
 */

export interface Account {
  v: 1;
  id: string;
  email: string;
  kdf: { salt: string; memoryKiB: number; iterations: number };
  byPassphrase: Sealed;
  byRecovery: Sealed;
  createdAt: string;
}

/** Untergrenze beim Entsperren, damit niemand über geänderte Kontodaten schwächere Werte unterschieben kann. */
const KDF = { memoryKiB: 64 * 1024, iterations: 3 };

export class WrongSecretError extends Error {}

/** Leitet aus einem Geheimnis einen Schlüssel für genau einen Zweck ab. */
async function deriveKey(secret: Bytes, salt: string, purpose: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8(salt), info: utf8(`vertragstracker/${purpose}/v1`) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const cleanPassphrase = (p: string) => p.normalize('NFKC').trim();

async function stretch(passphrase: string, salt: Bytes, cost: { memoryKiB: number; iterations: number }): Promise<Bytes> {
  const secret = await argon2id({
    password: cleanPassphrase(passphrase),
    salt,
    memorySize: cost.memoryKiB,
    iterations: cost.iterations,
    parallelism: 1,
    hashLength: 32,
    outputType: 'binary',
  });
  return new Uint8Array(secret);
}

async function passphraseKey(passphrase: string, id: string, kdf: Account['kdf']): Promise<CryptoKey> {
  if (kdf.memoryKiB < KDF.memoryKiB || kdf.iterations < KDF.iterations) throw new Error('Unsichere Kontodaten');
  return deriveKey(await stretch(passphrase, fromBase64(kdf.salt), kdf), id, 'passphrase');
}

// Anmeldung am Server ------------------------------------------------------------------------
// Der Server bekommt nie Passphrase oder Wiederherstellungsschlüssel, sondern eigene Ableitungen.
// Als Salz dient die E-Mail, weil ein neues Gerät vor der Anmeldung sonst nichts vom Konto kennt.

async function proof(secret: Bytes, email: string, purpose: string): Promise<string> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(email), info: utf8(`vertragstracker/${purpose}/v1`) }, base, 256);
  return toBase64(new Uint8Array(bits));
}

export const cleanEmail = (email: string) => email.trim().toLowerCase();

export async function loginPassword(email: string, passphrase: string): Promise<string> {
  const address = cleanEmail(email);
  const salt = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`vertragstracker/login-salt/${address}`))).slice(0, 16);
  return proof(await stretch(passphrase, salt, KDF), address, 'login');
}

export const recoveryProof = (email: string, recovery: string): Promise<string> => proof(utf8(cleanRecovery(recovery)), cleanEmail(email), 'recovery-proof');

// Crockford-Base32: ohne I, L, O und U, damit sich der Ausdruck fehlerfrei abtippen lässt.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 160 Bit als acht Vierergruppen. */
function newRecoveryKey(): string {
  const chars = [...random(32)].map((b) => ALPHABET[b % 32]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

export const cleanRecovery = (s: string) =>
  s.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');

const recoveryKeyFrom = (recovery: string, id: string) => deriveKey(utf8(cleanRecovery(recovery)), id, 'recovery');

/** Schlüssel eines entsperrten Kontos. */
export interface Keys {
  /** Öffnet alle Verträge; nur im Arbeitsspeicher. */
  data: CryptoKey;
  /** Öffnet nur Push-Texte. Liegt auf Geräten mit Push dauerhaft, damit Nachrichten auch im gesperrten Zustand lesbar sind. */
  notice: CryptoKey;
}

const importKeys = async (raw: Bytes, id: string): Promise<Keys> => ({
  data: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']),
  notice: await deriveKey(raw, id, 'notice'),
});

async function wrapByPassphrase(raw: Bytes, passphrase: string, id: string) {
  const kdf = { salt: toBase64(random(16)), ...KDF };
  return { kdf, byPassphrase: await seal(await passphraseKey(passphrase, id, kdf), raw, `${id}/passphrase`) };
}

const wrapByRecovery = async (raw: Bytes, recovery: string, id: string) =>
  seal(await recoveryKeyFrom(recovery, id), raw, `${id}/recovery`);

export type Secret = { passphrase: string } | { recovery: string };

async function rawDataKey(account: Account, secret: Secret): Promise<Bytes> {
  const byPass = 'passphrase' in secret;
  const key = byPass
    ? await passphraseKey(secret.passphrase, account.id, account.kdf)
    : await recoveryKeyFrom(secret.recovery, account.id);
  try {
    return await open(key, byPass ? account.byPassphrase : account.byRecovery, `${account.id}/${byPass ? 'passphrase' : 'recovery'}`);
  } catch {
    throw new WrongSecretError();
  }
}

export async function createAccount(email: string, passphrase: string): Promise<{ account: Account; keys: Keys; recovery: string }> {
  const id = crypto.randomUUID();
  const raw = random(32);
  const recovery = newRecoveryKey();
  const account: Account = {
    v: 1,
    id,
    email: email.trim(),
    ...(await wrapByPassphrase(raw, passphrase, id)),
    byRecovery: await wrapByRecovery(raw, recovery, id),
    createdAt: new Date().toISOString(),
  };
  return { account, keys: await importKeys(raw, id), recovery };
}

export const unlock = async (account: Account, secret: Secret): Promise<Keys> => importKeys(await rawDataKey(account, secret), account.id);

/** Neue Passphrase; Einträge und Wiederherstellungsschlüssel bleiben gültig. */
export async function changePassphrase(account: Account, secret: Secret, passphrase: string): Promise<Account> {
  return { ...account, ...(await wrapByPassphrase(await rawDataKey(account, secret), passphrase, account.id)) };
}

/** Neuer Wiederherstellungsschlüssel; der alte wird damit wertlos. */
export async function renewRecovery(account: Account, passphrase: string): Promise<{ account: Account; recovery: string }> {
  const recovery = newRecoveryKey();
  const raw = await rawDataKey(account, { passphrase });
  return { account: { ...account, byRecovery: await wrapByRecovery(raw, recovery, account.id) }, recovery };
}

/** Konto- und Eintragskennung sind mitgesichert: Ein vertauschter Eintrag lässt sich nicht öffnen. */
const recordContext = (accountId: string, recordId: string) => `${accountId}/record/${recordId}`;

export const sealRecord = (key: CryptoKey, accountId: string, recordId: string, value: unknown): Promise<Sealed> =>
  seal(key, utf8(JSON.stringify(value)), recordContext(accountId, recordId));

export const openRecord = async (key: CryptoKey, accountId: string, recordId: string, sealed: Sealed): Promise<unknown> =>
  JSON.parse(new TextDecoder().decode(await open(key, sealed, recordContext(accountId, recordId))));

const CONSONANTS = 'bdfghklmnprstvwz';
const VOWELS = 'aeiou';

/** Vier aussprechbare Kunstwörter, gut 75 Bit. Zufallswerte ohne Verzerrung durch Verwerfen. */
export function suggestPassphrase(): string {
  const pick = (set: string) => {
    const limit = 256 - (256 % set.length);
    let b: number;
    do b = random(1)[0];
    while (b >= limit);
    return set[b % set.length];
  };
  return Array.from({ length: 4 }, () => Array.from({ length: 3 }, () => pick(CONSONANTS) + pick(VOWELS)).join('')).join('-');
}

/** Grund, warum eine selbst gewählte Passphrase zu schwach ist, oder null. */
export function passphraseProblem(passphrase: string): string | null {
  const p = cleanPassphrase(passphrase);
  if (p.length < 16) return 'Mindestens 16 Zeichen, am besten mehrere zufällige Wörter.';
  if (new Set(p.toLowerCase()).size < 8) return 'Zu viele Wiederholungen. Nimm verschiedene Wörter.';
  return null;
}
