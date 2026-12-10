/** Zugang der Funktionen zur eigenen Datenbank. Läuft unter Deno und für Tests unter Node. */
export interface Env {
  url: string;
  serviceKey: string;
  publicKey: string;
}

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function envFromDeno(): Env {
  const named = (list: string, legacy: string) => {
    const json = Deno.env.get(list);
    return (json ? (JSON.parse(json) as Record<string, string>).default : undefined) ?? Deno.env.get(legacy) ?? '';
  };
  return {
    url: Deno.env.get('SUPABASE_URL')!,
    serviceKey: named('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'),
    publicKey: named('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'),
  };
}

export type Handler = (body: Record<string, unknown>, env: Env, headers: Headers) => Promise<unknown>;

export async function respond(req: Request, env: Env, handler: Handler): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const json = (status: number, value: unknown) => new Response(JSON.stringify(value ?? null), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'method');
    const text = await req.text();
    if (text.length > 20_000) throw new HttpError(413, 'size');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'json');
    }
    if (typeof body !== 'object' || body === null) throw new HttpError(400, 'json');
    return json(200, await handler(body as Record<string, unknown>, env, req.headers));
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    console.error(e instanceof Error ? e.message : 'unbekannter Fehler');
    return json(500, { error: 'server' });
  }
}

export const start = (handler: Handler) => Deno.serve((req) => respond(req, envFromDeno(), handler));

export async function call(env: Env, path: string, body: unknown, method = 'POST', key = env.serviceKey): Promise<Response> {
  return fetch(env.url + path, {
    method,
    headers: {
      apikey: key,
      // Neue Schlüssel (sb_…) gehören nur in apikey, alte JWT-Schlüssel auch hierher.
      ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function rpc<T>(env: Env, name: string, args: Record<string, unknown>): Promise<T> {
  const res = await call(env, `/rest/v1/rpc/${name}`, args);
  const text = await res.text();
  if (!res.ok) throw [401, 403, 404, 409].includes(res.status) ? new HttpError(res.status, name) : new Error(`${name}: ${res.status}`);
  return (text ? JSON.parse(text) : null) as T;
}

export async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function str(body: Record<string, unknown>, key: string, max = 300): string {
  const v = body[key];
  if (typeof v !== 'string' || !v || v.length > max) throw new HttpError(400, key);
  return v;
}
