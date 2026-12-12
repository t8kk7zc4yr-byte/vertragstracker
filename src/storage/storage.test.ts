import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { changePassphrase, createAccount, openRecord, passphraseProblem, renewRecovery, sealRecord, suggestPassphrase, unlock, WrongSecretError } from '../crypto/vault';
import { sampleContracts } from '../domain/sample';
import { createBackup, openBackup, parseBackup, BackupFormatError } from './backup';
import { deleteAccount, listAccounts, listBlobDeletes, listRecords, markUploaded, putAccount, writeLocal } from './db';
import { DocumentMissingError, Session } from './session';
import type { Doc } from '../domain/types';

const PASS = 'lomira-tesuda-bikofe-nurapo';

describe('Verschlüsselung', () => {
  it('öffnet mit Passphrase und Wiederherstellungsschlüssel, auch unsauber abgetippt', async () => {
    const { account, keys: { data: key }, recovery } = await createAccount('a@example.test', PASS);
    const sealed = await sealRecord(key, account.id, 'r1', { name: 'Geheim' });
    for (const secret of [{ passphrase: `${PASS} ` }, { recovery }, { recovery: recovery.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l') }]) {
      expect(await openRecord((await unlock(account, secret)).data, account.id, 'r1', sealed)).toEqual({ name: 'Geheim' });
    }
    await expect(unlock(account, { passphrase: 'falsch-falsch-falsch' })).rejects.toBeInstanceOf(WrongSecretError);
    await expect(unlock(account, { recovery: '0000-0000' })).rejects.toBeInstanceOf(WrongSecretError);
  });

  it('weist vertauschte oder veränderte Einträge und schwächere Kontowerte zurück', async () => {
    const { account, keys: { data: key } } = await createAccount('a@example.test', PASS);
    const sealed = await sealRecord(key, account.id, 'r1', { x: 1 });
    await expect(openRecord(key, account.id, 'r2', sealed)).rejects.toThrow();
    await expect(openRecord(key, 'fremd', 'r1', sealed)).rejects.toThrow();
    const flipped = (sealed.data[0] === 'A' ? 'B' : 'A') + sealed.data.slice(1);
    await expect(openRecord(key, account.id, 'r1', { ...sealed, data: flipped })).rejects.toThrow();
    await expect(unlock({ ...account, kdf: { ...account.kdf, iterations: 1 } }, { passphrase: PASS })).rejects.toThrow('Unsichere');
  });

  it('wechselt Passphrase und Wiederherstellungsschlüssel, ohne Daten zu verlieren', async () => {
    const { account, keys: { data: key }, recovery } = await createAccount('a@example.test', PASS);
    const sealed = await sealRecord(key, account.id, 'r1', 42);
    const changed = await changePassphrase(account, { recovery }, 'neue-lange-passphrase');
    await expect(unlock(changed, { passphrase: PASS })).rejects.toBeInstanceOf(WrongSecretError);
    expect(await openRecord((await unlock(changed, { passphrase: 'neue-lange-passphrase' })).data, account.id, 'r1', sealed)).toBe(42);
    const renewed = await renewRecovery(changed, 'neue-lange-passphrase');
    await expect(unlock(renewed.account, { recovery })).rejects.toBeInstanceOf(WrongSecretError);
    expect(await openRecord((await unlock(renewed.account, { recovery: renewed.recovery })).data, account.id, 'r1', sealed)).toBe(42);
  });

  it('schlägt starke Passphrasen vor und lehnt schwache ab', () => {
    const all = new Set(Array.from({ length: 200 }, suggestPassphrase));
    expect(all.size).toBe(200);
    for (const p of all) {
      expect(p).toMatch(/^[a-z]{6}(-[a-z]{6}){3}$/);
    }
    expect(passphraseProblem(PASS)).toBeNull();
    expect(passphraseProblem('kurz')).toBeTruthy();
    expect(passphraseProblem('aaaaaaaaaaaaaaaaaaaa')).toBeTruthy();
  });
});

describe('Speicher', () => {
  it('trennt Konten und legt nichts im Klartext ab', async () => {
    const a = await createAccount('ich@example.test', PASS);
    const b = await createAccount('familie@example.test', `${PASS}-zwei`);
    await putAccount(a.account);
    await putAccount(b.account);
    const contracts = sampleContracts('2026-12-10');
    const sa = new Session(a.account, a.keys);
    const sb = new Session(b.account, b.keys);
    await sa.save(contracts);
    await sb.save(contracts.slice(0, 2));

    expect((await sa.load()).contracts).toHaveLength(contracts.length);
    expect((await sb.load()).contracts).toHaveLength(2);

    const raw = JSON.stringify([await listAccounts(), await listRecords(a.account.id)]);
    for (const secret of ['Fitnessstudio', 'Kraftwerk', '3490', PASS, a.recovery]) expect(raw).not.toContain(secret);

    // Fremde Einträge lassen sich auch dann nicht lesen, wenn sie im falschen Konto landen.
    const stolen = (await listRecords(a.account.id)).filter((r) => r.id === contracts[5].id).map((r) => ({ id: r.id, sealed: r }));
    await writeLocal(b.account.id, stolen);
    const loaded = await sb.load();
    expect(loaded.unreadable).toBe(1);

    await sa.remove(contracts[0].id);
    expect((await sa.load()).contracts).toHaveLength(contracts.length - 1);
    await deleteAccount(a.account.id);
    expect((await listAccounts()).map((x) => x.email)).toEqual(['familie@example.test']);
    expect(await listRecords(a.account.id)).toEqual([]);
    expect(await listRecords(b.account.id)).toHaveLength(3);
  });

  it('sichert verschlüsselt und stellt auch in einem anderen Konto wieder her', async () => {
    const a = await createAccount('sicherung@example.test', PASS);
    const sa = new Session(a.account, a.keys);
    const contracts = sampleContracts('2026-12-10');
    await sa.save(contracts);
    await sa.savePrefs({ lastBackup: '2026-12-01' });
    const { text } = await createBackup(a.account, '2026-12-10');
    expect(text).not.toContain('Fitnessstudio');
    const file = parseBackup(text);
    for (const access of [a.keys, { passphrase: PASS }, { recovery: a.recovery }]) {
      expect((await openBackup(file, access)).contracts.map((c) => c.name).sort()).toEqual(contracts.map((c) => c.name).sort());
    }
    await expect(openBackup(file, { passphrase: 'falsch-falsch-falsch' })).rejects.toBeInstanceOf(WrongSecretError);
    for (const bad of ['', 'null', '{}', '[1]']) expect(() => parseBackup(bad)).toThrow(BackupFormatError);
    expect((await sa.load()).prefs.lastBackup).toBe('2026-12-01');
  });

  it('legt Dokumente verschlüsselt ab, sichert sie auf Wunsch mit und räumt beim Löschen auf', async () => {
    const a = await createAccount('dokumente@example.test', PASS);
    const sa = new Session(a.account, a.keys);
    const [c] = sampleContracts('2026-12-10');
    await sa.save([c]);
    const content = new TextEncoder().encode('Geheimer Vertragstext') as Uint8Array<ArrayBuffer>;
    const doc: Doc = { id: crypto.randomUUID(), contractId: c.id, kind: 'contract', date: '2026-12-10', name: 'Vertrag Strom.pdf', type: 'application/pdf', size: content.length, addedAt: '' };
    await sa.addDocument(doc, content);

    const loaded = await sa.load();
    expect(loaded.contracts).toHaveLength(1);
    expect(loaded.documents).toEqual([doc]);
    expect(loaded.pending).toEqual([doc.id]);
    expect(new TextDecoder().decode(await sa.readDocument(doc.id, null))).toBe('Geheimer Vertragstext');
    const sealed = await sa.sealedContent(doc.id, null);
    expect(new TextDecoder().decode(sealed)).not.toContain('Geheim');
    expect(JSON.stringify(await listRecords(a.account.id))).not.toContain('Vertrag Strom');

    const plain = parseBackup((await createBackup(a.account, '2026-12-10')).text);
    expect(plain.records).toHaveLength(1);
    expect((await openBackup(plain, a.keys)).documents).toEqual([]);
    const full = await createBackup(a.account, '2026-12-10', [{ id: doc.id, bytes: sealed }]);
    expect(full.name).toContain('mit-dokumenten');
    expect(full.text).not.toContain('Vertrag Strom');

    // In ein anderes Konto: neu verschlüsselt mit dessen Schlüssel.
    const b = await createAccount('anderes@example.test', PASS);
    const sb = new Session(b.account, b.keys);
    const opened = await openBackup(parseBackup(full.text), { passphrase: PASS });
    expect(opened.documents.map((d) => d.doc)).toEqual([doc]);
    for (const { doc: d, content: get } of opened.documents) await sb.addDocument(d, await get());
    expect(new TextDecoder().decode(await sb.readDocument(doc.id, null))).toBe('Geheimer Vertragstext');

    // Nie hochgeladen: nichts für den Server zu löschen. Hochgeladen: kommt in die Warteschlange.
    await sa.removeDocuments([doc.id]);
    expect((await sa.load()).documents).toEqual([]);
    expect(await listBlobDeletes(a.account.id)).toEqual([]);
    await expect(sa.readDocument(doc.id, null)).rejects.toBeInstanceOf(DocumentMissingError);
    await markUploaded(b.account.id, doc.id);
    await sb.removeDocuments([doc.id]);
    expect(await listBlobDeletes(b.account.id)).toEqual([doc.id]);
    await deleteAccount(b.account.id);
    expect(await listBlobDeletes(b.account.id)).toEqual([]);
  });

  it('übernimmt den Speicher der ersten Version', async () => {
    const { account, keys } = await createAccount('alt@example.test', PASS);
    const [contract] = sampleContracts('2026-12-10');
    vi.stubGlobal('indexedDB', new IDBFactory());
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('vertragstracker', 1);
      req.onerror = () => reject(req.error);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('accounts', { keyPath: 'id' });
        req.result.createObjectStore('records', { keyPath: ['accountId', 'id'] }).createIndex('accountId', 'accountId');
      };
      req.onsuccess = async () => {
        const sealed = await sealRecord(keys.data, account.id, contract.id, contract);
        const tx = req.result.transaction(['accounts', 'records'], 'readwrite');
        tx.objectStore('accounts').put(account);
        tx.objectStore('records').put({ accountId: account.id, id: contract.id, updatedAt: '2026-12-10T10:00:00.000Z', ...sealed });
        tx.oncomplete = () => (req.result.close(), resolve());
      };
    });
    const session = new Session((await listAccounts())[0], keys);
    expect((await session.load()).contracts).toEqual([contract]);
    expect(await listRecords(account.id)).toMatchObject([{ rev: 0, dirty: true, deleted: false }]);
    await session.save([{ ...contract, name: 'Geändert' }]);
    expect((await session.load()).contracts[0].name).toBe('Geändert');
    vi.unstubAllGlobals();
  });
});
