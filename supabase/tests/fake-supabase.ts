/**
 * Nachbau der benutzten Supabase-Teile für Tests: echtes Postgres (PGlite) mit dem echten Schema,
 * die echten Serverfunktionen und eine vereinfachte Anmeldung. Kein Ersatz für den Test am echten Projekt.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { respond, type Env } from '../functions/_shared/server.ts';
import { handle as account } from '../functions/account/handler.ts';
import { handle as reminders } from '../functions/reminders/handler.ts';

const SETUP = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text unique not null, password text not null);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  -- Wie bei Supabase: neue Tabellen und Funktionen sind zunächst für alle Rollen frei.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  -- Dateispeicher wie bei Supabase: Metadaten in Postgres mit RLS, die Bytes woanders.
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (
    id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text not null,
    owner uuid, metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name)
  );
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)] $$;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, delete on storage.objects to authenticated;
  grant all on storage.objects, storage.buckets to service_role;
`;

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export interface FakeSupabase {
  env: Env;
  db: PGlite;
  handle: (req: Request) => Promise<Response>;
  invite: () => Promise<string>;
  /** Gespeicherte Bytes je <bucket>/<name>, so wie der Server sie sieht. */
  files: Map<string, Uint8Array>;
}

export async function fakeSupabase(url = 'https://fake.test'): Promise<FakeSupabase> {
  const db = new PGlite();
  await db.exec(SETUP);
  for (const m of ['0001_vault.sql', '0002_documents.sql', '0003_document_slots.sql']) await db.exec(readFileSync(new URL(`../migrations/${m}`, import.meta.url), 'utf8'));
  const files = new Map<string, Uint8Array>();
  const env: Env = { url, serviceKey: 'sb_secret_test', publicKey: 'sb_publishable_test' };
  const tokens = new Map<string, string>();

  async function rpc(name: string, args: Record<string, unknown>, role: string, sub: string): Promise<Response> {
    if (!/^[a-z_]+$/.test(name)) return json(404, {});
    const keys = Object.keys(args);
    const values = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
    try {
      // server_secret nimmt jsonb an; einfache Texte kämen sonst ohne Anführungszeichen an.
      const result = await db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.sub', $1, true)`, [sub]);
        await tx.exec(`set local role ${role}`);
        return tx.query<{ r: unknown }>(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, values);
      });
      const r = result.rows[0]?.r;
      return r === '' || r === undefined ? new Response(null, { status: 204, headers: CORS }) : json(200, r);
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      return json(code.startsWith('PT') ? Number(code.slice(2)) : code === '42501' ? 403 : 400, { code, message: (e as Error).message });
    }
  }

  async function handle(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const { pathname } = new URL(req.url);
    const apikey = req.headers.get('apikey');
    const bearer = req.headers.get('authorization')?.replace('Bearer ', '') ?? '';
    const admin = apikey === env.serviceKey;

    if (pathname === '/functions/v1/account') return respond(req, env, account);
    if (pathname === '/functions/v1/reminders') return respond(req, env, reminders);
    if (!admin && apikey !== env.publicKey) return json(401, { message: 'apikey' });

    if (pathname === '/auth/v1/token') {
      const body = (await req.json()) as { email: string; password: string };
      const found = await db.query<{ id: string }>('select id from auth.users where email = $1 and password = $2', [body.email, body.password]);
      if (!found.rows[0]) return json(400, { error_code: 'invalid_credentials' });
      const token = randomUUID();
      tokens.set(token, found.rows[0].id);
      return json(200, { access_token: token, expires_in: 3600, user: { id: found.rows[0].id } });
    }
    if (pathname === '/auth/v1/logout') {
      tokens.delete(bearer);
      return new Response(null, { status: 204, headers: CORS });
    }
    if (pathname === '/auth/v1/user') return tokens.has(bearer) ? json(200, { id: tokens.get(bearer) }) : json(401, {});
    if (pathname.startsWith('/auth/v1/admin/users')) {
      if (!admin) return json(403, {});
      const id = pathname.split('/')[5];
      if (req.method === 'DELETE') {
        await db.query('delete from auth.users where id = $1', [id]);
        return json(200, {});
      }
      const body = (await req.json()) as { email: string; password: string };
      if (req.method === 'PUT') {
        await db.query('update auth.users set password = $2 where id = $1', [id, body.password]);
        return json(200, {});
      }
      const fresh = randomUUID();
      const made = await db.query('insert into auth.users values ($1, $2, $3) on conflict do nothing returning id', [fresh, body.email, body.password]);
      return made.rows.length ? json(200, { id: fresh }) : json(422, { error_code: 'email_exists' });
    }
    if (pathname.startsWith('/storage/v1/object/')) {
      if (bearer && !tokens.has(bearer)) return json(401, {});
      const sub = tokens.get(bearer) ?? '';
      const role = admin ? 'service_role' : sub ? 'authenticated' : 'anon';
      const as = <T,>(sql: string, args: unknown[]) =>
        db.transaction(async (tx) => {
          await tx.query(`select set_config('request.jwt.sub', $1, true)`, [sub]);
          await tx.exec(`set local role ${role}`);
          return (await tx.query<T>(sql, args)).rows;
        });
      const rest = pathname.slice('/storage/v1/object/'.length);
      try {
        if (req.method === 'DELETE') {
          const bucket = rest;
          const { prefixes } = (await req.json()) as { prefixes: string[] };
          const gone = await as<{ name: string }>('delete from storage.objects where bucket_id = $1 and name = any($2) returning name', [bucket, prefixes]);
          for (const g of gone) files.delete(`${bucket}/${g.name}`);
          return json(200, gone);
        }
        if (req.method === 'GET') {
          const [, bucket, ...path] = rest.split('/'); // authenticated/<bucket>/<name>
          const name = path.join('/');
          const found = await as<{ name: string }>('select name from storage.objects where bucket_id = $1 and name = $2', [bucket, name]);
          if (!found.length) return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
          return new Response(files.get(`${bucket}/${name}`) as BodyInit, { status: 200, headers: CORS });
        }
        const [bucket, ...path] = rest.split('/');
        const name = path.join('/');
        const body = new Uint8Array(await req.arrayBuffer());
        const b = (await db.query<{ file_size_limit: number; allowed_mime_types: string[] }>('select * from storage.buckets where id = $1', [bucket])).rows[0];
        if (!b) return json(400, { statusCode: '404', message: 'Bucket not found' });
        if (body.length > Number(b.file_size_limit)) return json(413, { statusCode: '413', message: 'The object exceeded the maximum allowed size' });
        if (b.allowed_mime_types && !b.allowed_mime_types.includes(req.headers.get('content-type') ?? '')) return json(415, { statusCode: '415', message: 'mime type not supported' });
        await as('insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, nullif($3, \'\')::uuid, $4)', [bucket, name, sub, JSON.stringify({ size: body.length })]);
        files.set(`${bucket}/${name}`, body);
        return json(200, { Key: `${bucket}/${name}` });
      } catch (e) {
        const code = (e as { code?: string }).code ?? '';
        if (code === '23505') return json(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
        if (code === '42501') return json(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
        throw e;
      }
    }
    if (pathname.startsWith('/rest/v1/rpc/')) {
      if (bearer && !tokens.has(bearer)) return json(401, {});
      const sub = tokens.get(bearer) ?? '';
      return rpc(pathname.slice('/rest/v1/rpc/'.length), (await req.json()) as Record<string, unknown>, admin ? 'service_role' : sub ? 'authenticated' : 'anon', sub);
    }
    return json(404, {});
  }

  let n = 0;
  const invite = async () => {
    const code = `TEST${String(++n).padStart(4, '0')}`;
    await db.query('insert into public.invites (code_hash) values ($1)', [createHash('sha256').update(code).digest('hex')]);
    return code;
  };
  return { env, db, handle, invite, files };
}
