import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openNotice } from '../../src/crypto/aes';
import { createAccount, WrongSecretError } from '../../src/crypto/vault';
import { sampleContracts } from '../../src/domain/sample';
import { listRecords, putAccount } from '../../src/storage/db';
import { DocumentMissingError, Session } from '../../src/storage/session';
import { deleteOnServer, prepareRecovery, recoverAccount, register, signIn, switchPassphrase } from '../../src/sync/account';
import { callFunction, QuotaError, RejectedError } from '../../src/sync/remote';
import type { Doc } from '../../src/domain/types';
import { Syncer } from '../../src/sync/sync';
import { berlin, sendDue } from '../functions/reminders/handler.ts';
import { encrypt, fromUrl64, newVapid, toUrl64, vapidHeader } from '../functions/_shared/webpush.ts';
import { fakeSupabase, type FakeSupabase } from './fake-supabase.ts';

const PASS = 'lomira-tesuda-bikofe-nurapo';
const TODAY = '2026-12-10';
let fake: FakeSupabase;
let server: { url: string; key: string };
let pushed: { url: string; headers: Headers; body: Uint8Array }[];
let pushStatus: number;

beforeEach(async () => {
  fake = await fakeSupabase();
  server = { url: fake.env.url, key: fake.env.publicKey };
  pushed = [];
  pushStatus = 201;
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (input.startsWith(fake.env.url)) return fake.handle(new Request(input, init));
    pushed.push({ url: input, headers: new Headers(init.headers), body: init.body as Uint8Array });
    return new Response(null, { status: pushStatus });
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Jedes Gerät hat seinen eigenen Browserspeicher. */
class Device {
  private readonly idb = new IDBFactory();
  session!: Session;
  syncer!: Syncer;
  async on<T>(work: () => Promise<T>): Promise<T> {
    vi.stubGlobal('indexedDB', this.idb);
    return work();
  }
  async create(email: string) {
    return this.on(async () => {
      const made = await createAccount(email, PASS);
      const remote = await register(server, made.account, PASS, made.recovery, await fake.invite());
      await putAccount(made.account);
      this.session = new Session(made.account, made.keys);
      this.syncer = new Syncer(this.session, remote);
      return made;
    });
  }
  async login(email: string, pass = PASS) {
    return this.on(async () => {
      const s = await signIn(server, email, pass);
      this.session = new Session(s.account, s.keys);
      this.syncer = new Syncer(this.session, s.remote);
    });
  }
  sync = () => this.on(() => this.syncer.sync(TODAY));
  save = (...c: Parameters<Session['save']>) => this.on(() => this.session.save(...c));
  remove = (id: string) => this.on(() => this.session.remove(id));
  names = () => this.on(async () => (await this.session.load()).contracts.map((c) => c.name).sort());
  addDoc = (contractId: string, text: string) =>
    this.on(async () => {
      const content = new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
      const doc: Doc = { id: crypto.randomUUID(), contractId, kind: 'confirmation', date: TODAY, name: 'Bestätigung Fitness.pdf', type: 'application/pdf', size: content.length, addedAt: '' };
      await this.session.addDocument(doc, content);
      return doc;
    });
  read = (id: string) => this.on(async () => new TextDecoder().decode(await this.session.readDocument(id, (x) => this.syncer.remote.downloadBlob(x))));
  docs = () => this.on(async () => (await this.session.load()).documents.map((d) => d.id));
}

async function pair() {
  const mac = new Device();
  const made = await mac.create('Ich@Example.test');
  const contracts = sampleContracts(TODAY);
  await mac.save(contracts);
  await mac.sync();
  const phone = new Device();
  await phone.login('ich@example.test ');
  await phone.sync();
  return { mac, phone, contracts, made };
}

describe('Abgleich', () => {
  it('bringt Verträge verschlüsselt auf ein zweites Gerät', async () => {
    const { mac, phone, contracts } = await pair();
    expect(await phone.names()).toEqual(await mac.names());
    const dump = JSON.stringify([(await fake.db.query('select * from public.records')).rows, (await fake.db.query('select * from public.reminders')).rows, (await fake.db.query('select * from public.accounts')).rows, (await fake.db.query('select * from auth.users')).rows]);
    for (const secret of [contracts[0].name, contracts[0].provider, PASS, 'Kündigungsfrist']) expect(dump).not.toContain(secret);
  });

  it('überträgt Änderungen und Löschungen in beide Richtungen', async () => {
    const { mac, phone, contracts } = await pair();
    await phone.save([{ ...contracts[0], name: 'Neu vom iPhone' }]);
    await phone.remove(contracts[1].id);
    await phone.sync();
    expect(await mac.sync()).toMatchObject({ pulled: true, conflicts: [] });
    expect(await mac.names()).toContain('Neu vom iPhone');
    expect(await mac.names()).toHaveLength(contracts.length - 1);
    expect(await mac.sync()).toMatchObject({ pulled: false });
    expect((await mac.on(() => listRecords(mac.session.account.id))).some((r) => r.dirty || r.deleted)).toBe(false);
  });

  it('meldet Konflikte, die neuere Fassung gilt auf beiden Geräten', async () => {
    const { mac, phone, contracts } = await pair();
    await mac.save([{ ...contracts[0], name: 'Älter' }]);
    await new Promise((r) => setTimeout(r, 15));
    await phone.save([{ ...contracts[0], name: 'Neuer' }]);
    await phone.sync();
    expect((await mac.sync()).conflicts).toEqual([contracts[0].id]);
    await phone.sync();
    for (const d of [mac, phone]) {
      expect(await d.names()).toContain('Neuer');
      expect(await d.names()).not.toContain('Älter');
    }
  });

  it('lässt eine Änderung gegen eine Löschung gewinnen', async () => {
    const { mac, phone, contracts } = await pair();
    await mac.remove(contracts[0].id);
    await phone.save([{ ...contracts[0], name: 'Doch behalten' }]);
    await mac.sync();
    await phone.sync();
    await mac.sync();
    expect(await mac.names()).toContain('Doch behalten');
    expect(await phone.names()).toContain('Doch behalten');
  });

  it('verliert keine Eingabe, die während des Abgleichs passiert', async () => {
    const { mac, phone, contracts } = await pair();
    await mac.save([{ ...contracts[0], name: 'Erste Eingabe' }]);
    const original = mac.syncer.remote.save;
    mac.syncer.remote.save = async (...args) => {
      await original(...args);
      mac.syncer.remote.save = original;
      await mac.session.save([{ ...contracts[0], name: 'Zweite Eingabe' }]);
    };
    await mac.sync();
    expect((await mac.sync()).conflicts).toEqual([]);
    await phone.sync();
    expect(await phone.names()).toContain('Zweite Eingabe');
  });

  it('übersteht eine verlorene Antwort und gleichzeitige Abgleiche', async () => {
    const { mac, phone, contracts } = await pair();
    await mac.save([{ ...contracts[0], name: 'Antwort verloren' }]);
    const original = mac.syncer.remote.save;
    mac.syncer.remote.save = async (...args) => {
      await original(...args);
      mac.syncer.remote.save = original;
      throw new TypeError('Netz weg');
    };
    await expect(mac.sync()).rejects.toThrow('Netz weg');
    const results = await mac.on(() => Promise.all([mac.syncer.sync(TODAY), mac.syncer.sync(TODAY), mac.syncer.sync(TODAY)]));
    expect(results.every((r) => r.conflicts.length === 0)).toBe(true);
    await phone.sync();
    expect(await phone.names()).toContain('Antwort verloren');
  });
});

describe('Konto', () => {
  it('verlangt eine gültige, unbenutzte Einladung und eine freie Adresse', async () => {
    const code = await fake.invite();
    const a = await createAccount('a@example.test', PASS);
    await expect(register(server, a.account, PASS, a.recovery, 'FALSCH')).rejects.toThrow('invite');
    await register(server, a.account, PASS, a.recovery, ` ${code.toLowerCase()} `);
    const b = await createAccount('b@example.test', PASS);
    await expect(register(server, b.account, PASS, b.recovery, code)).rejects.toThrow('invite');
    await expect(register(server, a.account, PASS, a.recovery, await fake.invite())).rejects.toThrow('email');
    await fake.db.exec(`update public.invites set expires_at = now() - interval '1 day'`);
    await expect(register(server, b.account, PASS, b.recovery, await fake.invite().then(async (c) => (await fake.db.exec(`update public.invites set expires_at = now() - interval '1 day'`), c)))).rejects.toThrow('invite');
    expect((await fake.db.query('select * from auth.users')).rows).toHaveLength(1);
  });

  it('wechselt die Passphrase auf allen Geräten', async () => {
    const { mac, phone } = await pair();
    await mac.on(() => switchPassphrase(mac.syncer.remote, mac.session.account, PASS, 'neue-lange-passphrase'));
    await mac.sync();
    const old = new Device();
    await expect(old.login('ich@example.test')).rejects.toBeInstanceOf(RejectedError);
    await old.login('ich@example.test', 'neue-lange-passphrase');
    await old.sync();
    expect(await old.names()).toEqual(await mac.names());
    await expect(phone.on(() => switchPassphrase(phone.syncer.remote, phone.session.account, 'falsch-falsch-falsch', 'x'))).rejects.toBeInstanceOf(WrongSecretError);
  });

  it('stellt mit dem Wiederherstellungsschlüssel auf einem leeren Gerät her, der alte Schlüssel verfällt', async () => {
    const { mac, made } = await pair();
    const fresh = new Device();
    await fresh.on(async () => {
      const r = await recoverAccount(server, 'ich@example.test', made.recovery.toLowerCase(), 'wieder-hergestellt-neu');
      fresh.session = new Session(r.account, r.keys);
      fresh.syncer = new Syncer(fresh.session, r.remote);
    });
    await fresh.sync();
    expect(await fresh.names()).toEqual(await mac.names());
    const next = await fresh.on(() => prepareRecovery(fresh.syncer.remote, fresh.session.account, 'wieder-hergestellt-neu'));
    await fresh.on(next.activate);
    await expect(recoverAccount(server, 'ich@example.test', made.recovery, 'noch-eine-passphrase')).rejects.toBeInstanceOf(RejectedError);
    await fresh.on(() => recoverAccount(server, 'ich@example.test', next.recovery, 'noch-eine-passphrase'));
  });

  it('löscht alles vom Server', async () => {
    const { mac } = await pair();
    await expect(deleteOnServer(mac.syncer.remote, 'falsch-falsch-falsch')).rejects.toBeInstanceOf(RejectedError);
    await deleteOnServer(mac.syncer.remote, PASS);
    for (const t of ['auth.users', 'public.accounts', 'public.records', 'public.reminders', 'public.recovery']) expect((await fake.db.query(`select * from ${t}`)).rows).toHaveLength(0);
  });

  it('löscht beim Löschen des Kontos auch die Dokumente', async () => {
    const { mac, contracts } = await pair();
    await mac.addDoc(contracts[0].id, 'Inhalt');
    await mac.sync();
    expect(fake.files.size).toBe(1);
    await deleteOnServer(mac.syncer.remote, PASS);
    expect(fake.files.size).toBe(0);
    expect((await fake.db.query('select * from storage.objects')).rows).toHaveLength(0);
  });
});

describe('Dokumente', () => {
  it('gleicht Dokumente verschlüsselt ab und löscht sie überall', async () => {
    const { mac, phone, contracts } = await pair();
    const doc = await mac.addDoc(contracts[0].id, 'Kündigung bestätigt zum 31.01.2027');
    expect(await mac.sync()).toMatchObject({ uploaded: 1, quotaFull: false });
    expect(fake.files.size).toBe(1);
    const [[path, bytes]] = [...fake.files];
    expect(path).not.toContain('Fitness');
    expect(new TextDecoder().decode(bytes)).not.toContain('bestätigt');
    const dump = JSON.stringify([(await fake.db.query('select * from public.records')).rows, (await fake.db.query('select * from storage.objects')).rows]);
    for (const secret of ['Bestätigung Fitness', 'application/pdf', 'confirmation']) expect(dump).not.toContain(secret);

    await phone.sync();
    expect(await phone.docs()).toEqual([doc.id]);
    expect(await phone.read(doc.id)).toBe('Kündigung bestätigt zum 31.01.2027');
    expect(await mac.syncer.remote.usage()).toMatchObject({ files: 1, bytes: bytes.length, limit: { bytes: 209715200 } });

    await phone.on(() => phone.session.removeDocuments([doc.id]));
    await phone.sync();
    expect(fake.files.size).toBe(0);
    expect(await phone.syncer.remote.usage()).toMatchObject({ files: 0, bytes: 0 });
    await mac.sync();
    expect(await mac.docs()).toEqual([]);
    await expect(mac.on(() => mac.session.readDocument(doc.id, null))).rejects.toBeInstanceOf(DocumentMissingError);
  });

  it('hält Platzgrenzen ein und lässt keine Datei ohne Anmeldung, über fremde Ordner oder zum Überschreiben zu', async () => {
    const { mac, phone, contracts } = await pair();
    await fake.db.exec(`create or replace function public.document_limit() returns jsonb language sql immutable set search_path = '' as $$ select jsonb_build_object('bytes', 150, 'files', 1000, 'fileBytes', 11534336) $$`);
    const first = await mac.addDoc(contracts[0].id, 'x'.repeat(60));
    const second = await mac.addDoc(contracts[0].id, 'y'.repeat(60));
    expect(await mac.sync()).toMatchObject({ uploaded: 1, quotaFull: true });
    await phone.sync();
    // Eines kommt an, das andere wartet auf dem Mac, statt ohne Inhalt anzukommen.
    const arrived = await phone.docs();
    expect(arrived).toHaveLength(1);
    expect((await mac.on(() => mac.session.load())).pending).toEqual([first.id, second.id].filter((id) => id !== arrived[0]));
    await expect(mac.syncer.remote.rpc('reserve_document', { p_id: crypto.randomUUID(), p_size: 20_000_000 })).rejects.toBeInstanceOf(QuotaError);

    const remote = mac.syncer.remote;
    const token = await remote.accessToken();
    const me = (await fake.db.query<{ id: string }>(`select id from auth.users where email like 'ich%'`)).rows[0].id;
    const put = (name: string, t = token) =>
      fetch(`${server.url}/storage/v1/object/dokumente/${name}`, { method: 'POST', headers: { apikey: server.key, Authorization: `Bearer ${t}`, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(10) });
    expect((await put(`${me}/${crypto.randomUUID()}`)).ok).toBe(false); // ohne Anmeldung
    const [existing] = [...fake.files.keys()];
    const before = fake.files.get(existing);
    await put(existing.slice('dokumente/'.length));
    expect(fake.files.get(existing)).toBe(before); // kein Überschreiben

    const other = new Device();
    await other.create('familie@example.test');
    const foreign = await other.syncer.remote.accessToken();
    const slot = crypto.randomUUID();
    await other.syncer.remote.rpc('reserve_document', { p_id: slot, p_size: 10 });
    expect((await put(`${me}/${slot}`, foreign)).ok).toBe(false); // nicht in fremden Ordner
    const get = await fetch(`${server.url}/storage/v1/object/authenticated/${existing}`, { headers: { apikey: server.key, Authorization: `Bearer ${foreign}` } });
    expect(get.ok).toBe(false);
    await fetch(`${server.url}/storage/v1/object/dokumente`, { method: 'DELETE', headers: { apikey: server.key, Authorization: `Bearer ${foreign}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [existing.slice('dokumente/'.length)] }) });
    expect(fake.files.has(existing)).toBe(true);
    const anon = await fetch(`${server.url}/storage/v1/object/authenticated/${existing}`, { headers: { apikey: server.key } });
    expect(anon.ok).toBe(false);
  });
});

describe('Zugriffsregeln', () => {
  it('trennt Konten und sperrt Serverfunktionen für Außenstehende', async () => {
    const { mac } = await pair();
    const other = new Device();
    await other.create('familie@example.test');
    await other.sync();
    expect((await other.syncer.remote.load()).records).toEqual([]);

    const as = (role: string, sub: string, sql: string) =>
      fake.db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.sub', $1, true)`, [sub]);
        await tx.exec(`set local role ${role}`);
        return (await tx.query(sql)).rows;
      });
    const users = (await fake.db.query<{ id: string; email: string }>('select id, email from auth.users')).rows;
    const family = users.find((u) => u.email.startsWith('familie'))!.id;
    const own = users.find((u) => u.email.startsWith('ich'))!.id;
    expect(await as('authenticated', family, 'select * from public.records')).toEqual([]);
    expect((await as('authenticated', own, 'select * from public.records')).length).toBeGreaterThan(5);
    await expect(as('authenticated', family, `insert into public.records (user_id, id, iv, data) values ('${own}', 'x', 'a', 'b')`)).rejects.toThrow('row-level security');
    expect(await as('authenticated', family, `update public.records set data = 'x' returning id`)).toEqual([]);

    for (const t of ['server_secrets', 'recovery', 'invites']) await expect(as('authenticated', family, `select * from public.${t}`)).rejects.toThrow('permission denied');
    await expect(as('authenticated', family, `update public.accounts set header = '{}'`)).rejects.toThrow('permission denied');
    for (const t of ['records', 'accounts', 'reminders', 'push_devices']) await expect(as('anon', '', `select * from public.${t}`)).rejects.toThrow('permission denied');

    const allowed = ['load_vault', 'save_vault', 'save_push_device', 'remove_push_device', 'document_usage', 'reserve_document', 'may_upload', 'forget_documents'];
    const rights = (await fake.db.query<{ name: string; anon: boolean; user: boolean }>(
      `select proname as name, has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as user from pg_proc where pronamespace = 'public'::regnamespace`,
    )).rows;
    expect(rights.filter((r) => r.anon)).toEqual([]);
    expect(rights.filter((r) => r.user).map((r) => r.name).sort()).toEqual(allowed.sort());
    const open = (await fake.db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)).rows;
    expect(open).toEqual([]);
    await expect(mac.syncer.remote.rpc('save_push_device', { p_endpoint: 'https://boese.example/x', p_p256dh: 'a', p_auth: 'b' })).rejects.toThrow();
  });
});

/** Entschlüsselt wie ein iPhone, nach RFC 8291. */
async function receive(body: Uint8Array, keys: CryptoKeyPair, auth: string): Promise<string> {
  const b = new Uint8Array(body);
  const hkdf = async (secret: BufferSource, salt: BufferSource, info: Uint8Array<ArrayBuffer>, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), n * 8));
  const salt = b.slice(0, 16);
  const sender = b.slice(21, 21 + b[20]);
  const own = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', sender, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, keys.privateKey, 256);
  const text = (s: string) => [...new TextEncoder().encode(s)];
  const ikm = await hkdf(shared, fromUrl64(auth), new Uint8Array([...text('WebPush: info\0'), ...own, ...sender]), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(ikm, salt, new Uint8Array(text('Content-Encoding: aes128gcm\0')), 16), 'AES-GCM', false, ['decrypt']);
  const iv = await hkdf(ikm, salt, new Uint8Array(text('Content-Encoding: nonce\0')), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, b.slice(21 + b[20])));
  return new TextDecoder().decode(plain.slice(0, -1));
}

describe('Push', () => {
  const at = (iso: string) => new Date(iso);

  it('verschlüsselt genau wie das Beispiel in RFC 8291', async () => {
    const pub = fromUrl64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
    const jwk = { kty: 'EC', crv: 'P-256', x: toUrl64(pub.slice(1, 33)), y: toUrl64(pub.slice(33)) };
    const alg = { name: 'ECDH', namedCurve: 'P-256' };
    const sender = {
      publicKey: await crypto.subtle.importKey('jwk', jwk, alg, true, []),
      privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, alg, false, ['deriveBits']),
    };
    const out = await encrypt(
      'When I grow up, I want to be a watermelon',
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      sender,
      fromUrl64('DGv6ra1nlYgDCS1FRnbzlw'),
    );
    expect(toUrl64(out)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });

  it('unterschreibt Anfragen prüfbar', async () => {
    const vapid = await newVapid();
    const header = await vapidHeader('https://web.push.apple.com/abc', vapid, 'https://x.test', 0);
    const [, jwt, key] = header.match(/^vapid t=(.+), k=(.+)$/)!;
    const [h, p, s] = jwt.split('.');
    const verify = await crypto.subtle.importKey('raw', fromUrl64(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verify, fromUrl64(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
    expect(JSON.parse(new TextDecoder().decode(fromUrl64(p)))).toEqual({ aud: 'https://web.push.apple.com', exp: 43200, sub: 'https://x.test' });
  });

  it('verschickt fällige Erinnerungen einmal, tagsüber und nur lesbar fürs eigene Gerät', async () => {
    const { mac } = await pair();
    const keys = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const auth = toUrl64(crypto.getRandomValues(new Uint8Array(16)));
    const device = { p_endpoint: 'https://web.push.apple.com/geraet1', p_p256dh: toUrl64(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))), p_auth: auth };
    await mac.syncer.remote.rpc('save_push_device', device);

    const first = (await fake.db.query<{ d: string }>(`select min(due)::text as d from public.reminders`)).rows[0].d;
    const expected = (await fake.db.query(`select * from public.reminders where due = '${first}'`)).rows.length;
    expect(await sendDue(fake.env, at(`${first}T03:00:00Z`))).toEqual({ sent: 0 });
    pushStatus = 500;
    expect(await sendDue(fake.env, at(`${first}T09:00:00Z`))).toEqual({ sent: 0 });
    pushStatus = 201;
    pushed = [];
    expect(await sendDue(fake.env, at(`${first}T10:00:00Z`))).toEqual({ sent: expected });
    // Ein erneuter Abgleich darf Verschicktes nicht wiederholen.
    const again = new Device();
    await again.login('ich@example.test');
    await again.sync();
    expect(await sendDue(fake.env, at(`${first}T11:00:00Z`))).toEqual({ sent: 0 });

    const outer = JSON.parse(await receive(pushed[0].body, keys, auth));
    expect(JSON.stringify(outer)).not.toMatch(/Kündigungsfrist|Vertrag/);
    const inner = (await openNotice(mac.session.keys.notice, outer.a, outer.t, outer)) as { title: string };
    expect(inner.title).toMatch(/^(Bestätigung fehlt|Preiserhöhung|Probezeit endet|Kündigungsfrist|Vertragsende|Quartals-Check|Sicherung)/);
    expect(pushed[0].headers.get('content-encoding')).toBe('aes128gcm');

    pushStatus = 410;
    await fake.db.exec('update public.reminders set sent_at = null');
    await sendDue(fake.env, at(`${first}T12:00:00Z`));
    expect((await fake.db.query('select * from public.push_devices')).rows).toHaveLength(0);
  });

  it('verlangt beim Versand das Geheimnis des Zeitplans', async () => {
    const send = (secret?: string) => fake.handle(new Request(`${fake.env.url}/functions/v1/reminders`, { method: 'POST', body: '{"action":"send"}', headers: secret ? { 'x-cron-secret': secret } : {} }));
    expect((await send()).status).toBe(401);
    await fake.db.exec(`insert into public.server_secrets values ('cron', '"geheim"')`);
    expect((await send('falsch')).status).toBe(401);
    expect((await send('geheim')).status).toBe(200);
    const a = await callFunction<{ publicKey: string }>(server, 'reminders', { action: 'key' });
    expect(a).toEqual(await callFunction(server, 'reminders', { action: 'key' }));
    expect(JSON.stringify(a)).not.toContain('"d"');
  });

  it('rechnet in deutscher Zeit, im Sommer wie im Winter', () => {
    expect(berlin(at('2026-12-10T08:00:00Z'))).toEqual({ day: '2026-12-10', hour: 9 });
    expect(berlin(at('2026-07-10T22:30:00Z'))).toEqual({ day: '2026-07-11', hour: 0 });
  });
});
