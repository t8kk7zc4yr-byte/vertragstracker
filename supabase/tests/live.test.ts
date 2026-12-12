/**
 * Prüft den echten Server mit einem Wegwerfkonto, das am Ende gelöscht wird:
 * LIVE_URL=… LIVE_KEY=… LIVE_INVITE=… npx vitest run supabase/tests/live.test.ts
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { createAccount } from '../../src/crypto/vault';
import { sampleContracts } from '../../src/domain/sample';
import { Session } from '../../src/storage/session';
import { deleteOnServer, recoverAccount, register, signIn, switchPassphrase } from '../../src/sync/account';
import { callFunction, ConflictError, QuotaError, RejectedError } from '../../src/sync/remote';
import type { Doc } from '../../src/domain/types';
import { Syncer } from '../../src/sync/sync';

const { LIVE_URL, LIVE_KEY, LIVE_INVITE } = process.env;

it.skipIf(!LIVE_URL || !LIVE_KEY || !LIVE_INVITE)('funktioniert am echten Server', { timeout: 120_000 }, async () => {
  const server = { url: LIVE_URL!, key: LIVE_KEY! };
  const call = (path: string, body: unknown, token?: string) =>
    fetch(server.url + path, { method: 'POST', headers: { apikey: server.key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const today = new Date().toISOString().slice(0, 10);
  const email = `wegwerf-${crypto.randomUUID()}@example.com`;
  const pass = ['erste-lokale-passphrase', 'zweite-lokale-passphrase', 'dritte-lokale-passphrase'];

  // Ohne Anmeldung geht nichts.
  for (const name of ['load_vault', 'save_vault', 'due_reminders', 'server_secret', 'invite_valid', 'reserve_document', 'document_usage', 'document_names']) expect((await call(`/rest/v1/rpc/${name}`, {})).ok, name).toBe(false);
  for (const table of ['accounts', 'records', 'invites', 'recovery', 'server_secrets', 'push_devices', 'document_slots']) {
    expect((await fetch(`${server.url}/rest/v1/${table}?select=*`, { headers: { apikey: server.key } })).ok, table).toBe(false);
  }
  expect((await call('/functions/v1/reminders', { action: 'send' })).status).toBe(401);
  expect((await callFunction<{ publicKey: string }>(server, 'reminders', { action: 'key' })).publicKey).toHaveLength(87);

  const made = await createAccount(email, pass[0]);
  await expect(register(server, made.account, pass[0], made.recovery, 'FALSCH')).rejects.toThrow('invite');
  const remote = await register(server, made.account, pass[0], made.recovery, LIVE_INVITE!);
  let last = pass[0];
  try {
    const mac = new Session(made.account, made.keys);
    const macSync = new Syncer(mac, remote);
    const contracts = sampleContracts(today);
    await mac.save(contracts);
    await macSync.sync(today);
    await expect(remote.save([{ id: contracts[0].id, rev: 99, iv: 'x', data: 'x' }], [], null)).rejects.toBeInstanceOf(ConflictError);

    const token = await remote.accessToken();
    for (const table of ['server_secrets', 'recovery', 'invites']) {
      expect((await fetch(`${server.url}/rest/v1/${table}?select=*`, { headers: { apikey: server.key, Authorization: `Bearer ${token}` } })).ok, table).toBe(false);
    }
    expect((await call('/functions/v1/reminders', { action: 'test', iv: 'a', data: 'b' })).status).toBe(401);
    expect(await callFunction(server, 'reminders', { action: 'test', iv: 'a', data: 'b' }, token)).toEqual({ ok: false });

    // Dokument: verschlüsselt hoch, nur im eigenen Ordner, ohne Anmeldung nichts.
    const content = new TextEncoder().encode('Geheime Bestätigung') as Uint8Array<ArrayBuffer>;
    const doc: Doc = { id: crypto.randomUUID(), contractId: contracts[0].id, kind: 'confirmation', date: today, name: 'Bestätigung.pdf', type: 'application/pdf', size: content.length, addedAt: '' };
    await mac.addDocument(doc, content);
    expect(await macSync.sync(today)).toMatchObject({ uploaded: 1, quotaFull: false });
    expect(await remote.usage()).toMatchObject({ files: 1, limit: { bytes: 209715200 } });
    await expect(remote.rpc('reserve_document', { p_id: crypto.randomUUID(), p_size: 20_000_000 })).rejects.toBeInstanceOf(QuotaError);
    const storage = (path: string, init: RequestInit = {}, auth = true) =>
      fetch(`${server.url}/storage/v1/object/${path}`, { ...init, headers: { apikey: server.key, ...(auth ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) } });
    const me = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub as string;
    expect((await storage(`authenticated/dokumente/${me}/${doc.id}`, {}, false)).ok).toBe(false);
    expect((await storage(`public/dokumente/${me}/${doc.id}`, {}, false)).ok).toBe(false);
    expect((await storage(`dokumente/${me}/${crypto.randomUUID()}`, { method: 'POST', body: new Uint8Array(10), headers: { 'Content-Type': 'application/octet-stream' } })).ok).toBe(false);
    const raw = new Uint8Array(await (await storage(`authenticated/dokumente/${me}/${doc.id}`)).arrayBuffer());
    expect(new TextDecoder().decode(raw)).not.toContain('Geheim');
    expect((await storage(`dokumente/${me}/${doc.id}`, { method: 'POST', body: new Uint8Array(10), headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' } })).ok).toBe(false);
    expect((await storage(`dokumente/${crypto.randomUUID()}/${doc.id}`, { method: 'POST', body: new Uint8Array(10), headers: { 'Content-Type': 'application/octet-stream' } })).ok).toBe(false);

    vi.stubGlobal('indexedDB', new IDBFactory());
    const s = await signIn(server, email, pass[0]);
    const phone = new Session(s.account, s.keys);
    await new Syncer(phone, s.remote).sync(today);
    expect((await phone.load()).contracts).toHaveLength(contracts.length);
    expect(new TextDecoder().decode(await phone.readDocument(doc.id, (x) => s.remote.downloadBlob(x)))).toBe('Geheime Bestätigung');
    await phone.removeDocuments([doc.id]);
    await new Syncer(phone, s.remote).sync(today);
    expect((await s.remote.usage()).files).toBe(0);
    await mac.addDocument({ ...doc, id: crypto.randomUUID() }, content); // bleibt bis zum Löschen des Kontos
    await macSync.sync(today);

    await switchPassphrase(s.remote, s.account, pass[0], pass[1]);
    last = pass[1];
    await expect(signIn(server, email, pass[0])).rejects.toBeInstanceOf(RejectedError);
    await recoverAccount(server, email, made.recovery, pass[2]);
    last = pass[2];
  } finally {
    const end = await signIn(server, email, last);
    await deleteOnServer(end.remote, last);
  }
  await expect(signIn(server, email, last)).rejects.toBeInstanceOf(RejectedError);
});
