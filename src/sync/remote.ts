import type { Account, Sealed } from '../crypto/vault';
import type { Server } from './config';

/** Anmeldedaten passen nicht (mehr). */
export class RejectedError extends Error {}
/** Kein Platz mehr für Dokumente auf dem Server. */
export class QuotaError extends Error {}
/** Das Dokument liegt nicht (mehr) auf dem Server. */
export class MissingError extends Error {}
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
  /** Kennung beim Server; benennt den eigenen Ordner für Dokumente. */
  private userId: string | null = null;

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
    const body = (await res.json()) as { access_token: string; expires_in: number; user?: { id: string } };
    this.userId = body.user?.id ?? null;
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
    if (res.status === 507 || res.status === 413) throw new QuotaError();
    if (!res.ok) throw new ServerError(String(res.status));
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  load = () => this.rpc<{ account: Account | null; records: RemoteRecord[] }>('load_vault');

  save = (items: ({ id: string; rev: number } & Sealed)[], deleted: { id: string; rev: number }[], reminders: RemoteReminder[] | null) =>
    this.rpc<void>('save_vault', { p_items: items, p_deleted: deleted, p_reminders: reminders });

  /** Anfrage an den Dateispeicher, bei abgelaufener Anmeldung ein zweiter Versuch. */
  private async storage(method: string, path: string, body?: BodyInit, type = 'application/json'): Promise<Response> {
    const send = async () =>
      fetch(`${this.server.url}/storage/v1/object${path.replace('{me}', await this.folder())}`, {
        method,
        headers: { apikey: this.server.key, Authorization: `Bearer ${await this.accessToken()}`, ...(body ? { 'Content-Type': type } : {}) },
        body,
        signal: AbortSignal.timeout(120_000),
      });
    let res = await send();
    if (res.status === 401 || res.status === 403) {
      this.token = null;
      res = await send();
    }
    return res;
  }

  private async folder(): Promise<string> {
    if (!this.userId) {
      this.token = null;
      await this.accessToken();
    }
    if (!this.userId) throw new ServerError('user');
    return this.userId;
  }

  /** Lädt einen verschlüsselten Inhalt hoch. Liegt er schon dort, gilt das als erledigt. */
  async uploadBlob(id: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.rpc('reserve_document', { p_id: id, p_size: bytes.byteLength });
    const res = await this.storage('POST', `/dokumente/{me}/${id}`, new Blob([bytes]), 'application/octet-stream');
    if (res.ok) return;
    const text = await res.text().catch(() => '');
    if (res.status === 409 || /duplicate|already exists/i.test(text)) return;
    if (res.status === 413 || /too large|maximum allowed size/i.test(text)) throw new QuotaError();
    throw new ServerError(String(res.status));
  }

  async downloadBlob(id: string): Promise<Uint8Array<ArrayBuffer>> {
    const res = await this.storage('GET', `/authenticated/dokumente/{me}/${id}`);
    if (res.status === 400 || res.status === 404) throw new MissingError();
    if (!res.ok) throw new ServerError(String(res.status));
    return new Uint8Array(await res.arrayBuffer());
  }

  async deleteBlobs(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const me = await this.folder();
    const res = await this.storage('DELETE', '/dokumente', JSON.stringify({ prefixes: ids.map((id) => `${me}/${id}`) }));
    if (!res.ok) throw new ServerError(String(res.status));
    await this.rpc('forget_documents', { p_ids: ids });
  }

  usage = () => this.rpc<{ bytes: number; files: number; limit: { bytes: number; files: number; fileBytes: number } }>('document_usage');

  /** Beendet die Anmeldung auf dem Server; ohne Netz läuft sie von selbst ab. */
  close() {
    if (this.token) void post(this.server, '/auth/v1/logout?scope=local', {}, this.token.value).catch(() => {});
    this.token = null;
  }
}
