import type { Account, Sealed } from '../crypto/vault';
import type { Server } from './config';

/** Anmeldedaten passen nicht (mehr). */
export class RejectedError extends Error {}
/** Ein anderes Gerät war schneller. */
export class ConflictError extends Error {}
export class ServerError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export interface RemoteRecord extends Sealed {
  id: string;
  rev: number;
  updatedAt: string;
}
export interface RemoteReminder extends Sealed {
  tag: string;
  due: string;
}

async function post(server: Server, path: string, body: unknown, token?: string): Promise<Response> {
  return fetch(server.url + path, {
    method: 'POST',
    headers: { apikey: server.key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
}

/** Serverfunktion ohne Anmeldung; sie prüft die mitgeschickten Nachweise selbst. */
export async function callFunction<T>(server: Server, name: 'account' | 'reminders', body: Record<string, unknown>, token?: string): Promise<T> {
  const res = await post(server, `/functions/v1/${name}`, body, token);
  if (res.ok) return (await res.json()) as T;
  const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
  if (error === 'credentials') throw new RejectedError();
  throw new ServerError(error ?? String(res.status));
}

/** Verbindung eines entsperrten Kontos. Zugangstoken bleiben im Arbeitsspeicher und werden nie abgelegt. */
export class Remote {
  private token: { value: string; until: number } | null = null;

  constructor(
    readonly server: Server,
    readonly email: string,
    /** Abgeleitetes Anmeldepasswort, nie die Passphrase. */
    private password: string | Promise<string>,
  ) {}

  setPassword(password: string) {
    this.password = password;
    this.token = null;
  }

  async accessToken(): Promise<string> {
    if (this.token && this.token.until > Date.now() + 60_000) return this.token.value;
    const res = await post(this.server, '/auth/v1/token?grant_type=password', { email: this.email.trim().toLowerCase(), password: await this.password });
    if (res.status === 400 || res.status === 401) throw new RejectedError();
    if (!res.ok) throw new ServerError(String(res.status));
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, until: Date.now() + body.expires_in * 1000 };
    return this.token.value;
  }

  async rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    let res = await post(this.server, `/rest/v1/rpc/${name}`, args, await this.accessToken());
    if (res.status === 401) {
      this.token = null;
      res = await post(this.server, `/rest/v1/rpc/${name}`, args, await this.accessToken());
    }
    if (res.status === 409) throw new ConflictError();
    if (!res.ok) throw new ServerError(String(res.status));
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  load = () => this.rpc<{ account: Account | null; records: RemoteRecord[] }>('load_vault');

  save = (items: ({ id: string; rev: number } & Sealed)[], deleted: { id: string; rev: number }[], reminders: RemoteReminder[] | null) =>
    this.rpc<void>('save_vault', { p_items: items, p_deleted: deleted, p_reminders: reminders });

  /** Beendet die Anmeldung auf dem Server; ohne Netz läuft sie von selbst ab. */
  close() {
    if (this.token) void post(this.server, '/auth/v1/logout?scope=local', {}, this.token.value).catch(() => {});
    this.token = null;
  }
}
