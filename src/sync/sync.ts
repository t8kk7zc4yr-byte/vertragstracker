import { sealNotice, toBase64, utf8 } from '../crypto/aes';
import type { Account } from '../crypto/vault';
import { noticePlan, type PlannedNotice } from '../domain/plan';
import type { ISODate } from '../domain/types';
import { applySync, clearBlobDeletes, dropBlobs, getBlob, listBlobDeletes, listRecords, markUploaded, pendingUploads, putAccount, type StoredRecord, type SyncStep } from '../storage/db';
import { docRecordId, isDocRecord, type Session } from '../storage/session';
import { ConflictError, QuotaError, type Remote, type RemoteRecord, type RemoteReminder } from './remote';

export interface SyncResult {
  /** Hier ist etwas Neues angekommen. */
  pulled: boolean;
  /** Auf zwei Geräten geändert; es gilt die neuere Fassung. */
  conflicts: string[];
  account: Account;
  /** So viele Dokumente sind jetzt auch auf dem Server. */
  uploaded: number;
  /** Dokumente warten, weil der Speicher auf dem Server voll ist. */
  quotaFull: boolean;
}

interface Merge {
  pulls: SyncStep[];
  pushes: StoredRecord[];
  deletes: StoredRecord[];
  conflicts: string[];
}

/** Entscheidet je Eintrag, wer recht hat. Eine Änderung schlägt eine Löschung, sonst die neuere Fassung. */
export function merge(accountId: string, local: StoredRecord[], remote: RemoteRecord[]): Merge {
  const out: Merge = { pulls: [], pushes: [], deletes: [], conflicts: [] };
  const here = new Map(local.map((r) => [r.id, r]));
  const there = new Map(remote.map((r) => [r.id, r]));

  for (const r of remote) {
    const l = here.get(r.id) ?? null;
    const take = () => out.pulls.push({ id: r.id, seen: l, next: { accountId, id: r.id, rev: r.rev, updatedAt: r.updatedAt, iv: r.iv, data: r.data, dirty: false, deleted: false } });
    if (!l) take();
    else if (!l.dirty) {
      if (l.rev !== r.rev) take();
    } else if (!l.deleted && l.iv === r.iv) take(); // schon angekommen, nur die Bestätigung ging verloren
    else if (l.rev === r.rev) (l.deleted ? out.deletes : out.pushes).push(l);
    else if (l.deleted) take();
    else {
      out.conflicts.push(r.id);
      if (Date.parse(l.updatedAt) > Date.parse(r.updatedAt)) out.pushes.push({ ...l, rev: r.rev });
      else take();
    }
  }
  for (const l of local) {
    if (there.has(l.id)) continue;
    // Auf einem anderen Gerät gelöscht, oder hier neu.
    if (l.deleted || !l.dirty) out.pulls.push({ id: l.id, seen: l, next: null });
    else out.pushes.push({ ...l, rev: 0 });
  }
  return out;
}

async function tagFor(key: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(key)));
  return toBase64(hash.slice(0, 18)).replace(/\+/g, '-').replace(/\//g, '_');
}

const signature = (plan: PlannedNotice[]) => JSON.stringify(plan);

/** Ein Fehler nach erfolgreichen Uploads; die Zahl soll trotzdem ankommen. */
class Partial extends Error {
  constructor(
    readonly uploaded: number,
    readonly cause: unknown,
  ) {
    super('partial');
  }
}

/** Gleicht ein entsperrtes Konto mit dem Server ab. Nie zweimal gleichzeitig für dieselbe Sitzung. */
export class Syncer {
  private lastPlan: string | null = null;
  private running: Promise<SyncResult> | null = null;
  private queued: Promise<SyncResult> | null = null;
  private account: Account;

  constructor(
    private readonly session: Session,
    readonly remote: Remote,
  ) {
    this.account = session.account;
  }

  /** Läuft gerade ein Abgleich, folgt danach genau ein weiterer. */
  sync(today: ISODate): Promise<SyncResult> {
    if (!this.running) {
      this.running = this.attempt(today).finally(() => (this.running = null));
      return this.running;
    }
    this.queued ??= this.running.catch(() => {}).then(() => {
      this.queued = null;
      return this.sync(today);
    });
    return this.queued;
  }

  private async attempt(today: ISODate): Promise<SyncResult> {
    const conflicts = new Set<string>();
    let pulled = false;
    let uploaded = 0;
    for (let round = 0; ; round++) {
      try {
        const r = await this.once(today);
        for (const c of r.conflicts) conflicts.add(c);
        return { pulled: pulled || r.pulled, conflicts: [...conflicts], account: this.account, uploaded: uploaded + r.uploaded, quotaFull: r.quotaFull };
      } catch (e) {
        if (e instanceof Partial) uploaded += e.uploaded;
        const cause = e instanceof Partial ? e.cause : e;
        if (!(cause instanceof ConflictError) || round >= 4) throw cause;
        pulled = true;
      }
    }
  }

  /** Inhalte hochladen, bevor ihre Angaben andere Geräte erreichen. Liefert Einträge, die warten müssen. */
  private async uploadPending(local: StoredRecord[]): Promise<{ uploaded: number; blocked: Set<string>; quotaFull: boolean }> {
    const id = this.session.account.id;
    const exists = new Set(local.filter((r) => !r.deleted).map((r) => r.id));
    const out = { uploaded: 0, blocked: new Set<string>(), quotaFull: false };
    for (const docId of await pendingUploads(id)) {
      if (!exists.has(docRecordId(docId))) continue;
      const blob = await getBlob(id, docId);
      if (!blob) continue;
      try {
        await this.remote.uploadBlob(docId, new Uint8Array(blob.bytes));
        await markUploaded(id, docId);
        out.uploaded++;
      } catch (e) {
        if (!(e instanceof QuotaError)) throw new Partial(out.uploaded, e);
        out.quotaFull = true;
        out.blocked.add(docRecordId(docId));
      }
    }
    return out;
  }

  private async once(today: ISODate): Promise<{ pulled: boolean; conflicts: string[]; uploaded: number; quotaFull: boolean }> {
    const id = this.session.account.id;
    const vault = await this.remote.load();
    if (vault.account?.id !== id) throw new Error('Falsches Konto auf dem Server');
    if (JSON.stringify(vault.account) !== JSON.stringify(this.account)) {
      // Zum Beispiel ein neuer Wiederherstellungsschlüssel von einem anderen Gerät.
      await putAccount(vault.account);
      this.account = vault.account;
    }

    const m = merge(id, await listRecords(id), vault.records);
    if (m.pulls.length > 0) await applySync(id, m.pulls);
    // Auf einem anderen Gerät gelöschte Dokumente; der Server weiß es schon.
    const goneDocs = m.pulls.filter((p) => p.next === null && isDocRecord(p.id)).map((p) => p.id.slice(4));
    if (goneDocs.length > 0) await dropBlobs(id, goneDocs, false);
    const toDelete = await listBlobDeletes(id);
    if (toDelete.length > 0) {
      await this.remote.deleteBlobs(toDelete);
      await clearBlobDeletes(id, toDelete);
    }
    const up = await this.uploadPending(await listRecords(id));
    m.pushes = m.pushes.filter((r) => !up.blocked.has(r.id));

    const { contracts, prefs, unreadable } = await this.session.load();
    const plan = noticePlan(contracts, today, prefs.lastBackup);
    // Mit unlesbaren Einträgen wäre der Plan unvollständig; dann gilt der bisherige weiter.
    const planChanged = unreadable === 0 && signature(plan) !== this.lastPlan;
    if (m.pushes.length > 0 || m.deletes.length > 0 || planChanged) {
      const reminders: RemoteReminder[] | null = planChanged
        ? await Promise.all(
            plan.map(async (n) => {
              const tag = await tagFor(n.key);
              return { tag, due: n.due, ...(await sealNotice(this.session.keys.notice, id, tag, { title: n.title, body: n.body, url: n.url })) };
            }),
          )
        : null;
      await this.remote.save(
        m.pushes.map(({ id, rev, iv, data }) => ({ id, rev, iv, data })),
        m.deletes.map(({ id, rev }) => ({ id, rev })),
        reminders,
      );
      if (planChanged) this.lastPlan = signature(plan);
      await applySync(id, [
        ...m.pushes.map((r) => ({ id: r.id, seen: r, next: { ...r, rev: r.rev + 1, dirty: false }, pushed: true })),
        ...m.deletes.map((r) => ({ id: r.id, seen: r, next: null, pushed: true })),
      ]);
    }
    return { pulled: m.pulls.length > 0, conflicts: m.conflicts, uploaded: up.uploaded, quotaFull: up.quotaFull };
  }
}
