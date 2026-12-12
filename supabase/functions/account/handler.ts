import { call, HttpError, rpc, sha256, str, type Env, type Handler } from '../_shared/server.ts';

/**
 * Anlegen und Schlüsselwechsel. `password` und `recoveryProof` sind abgeleitete Werte:
 * Aus ihnen lässt sich weder die Passphrase noch ein Datenschlüssel berechnen.
 */
const header = (body: Record<string, unknown>) => {
  const h = body.account;
  if (typeof h !== 'object' || h === null || typeof (h as { id?: unknown }).id !== 'string') throw new HttpError(400, 'account');
  return h;
};
const email = (body: Record<string, unknown>) => str(body, 'email').trim().toLowerCase();

async function setPassword(env: Env, user: string, password: string) {
  const res = await call(env, `/auth/v1/admin/users/${user}`, { password }, 'PUT');
  if (!res.ok) throw new Error(`Passwort: ${res.status}`);
}

/** Wer darf ändern: bisheriges Passwort oder Wiederherstellungsschlüssel. */
async function identify(env: Env, body: Record<string, unknown>): Promise<{ user: string; oldPassword: string | null }> {
  if (body.recoveryProof) {
    const found = await rpc<{ user_id: string } | null>(env, 'account_by_recovery', { p_email: email(body), p_proof_hash: await sha256(str(body, 'recoveryProof')) });
    if (!found) throw new HttpError(401, 'credentials');
    return { user: found.user_id, oldPassword: null };
  }
  const oldPassword = str(body, 'password');
  const res = await call(env, '/auth/v1/token?grant_type=password', { email: email(body), password: oldPassword }, 'POST', env.publicKey);
  if (!res.ok) throw new HttpError(res.status === 429 ? 429 : 401, 'credentials');
  return { user: ((await res.json()) as { user: { id: string } }).user.id, oldPassword };
}

/** Dateien müssen über den Speicher gelöscht werden, sonst bleiben sie dort liegen. */
async function deleteDocuments(env: Env, user: string) {
  for (let round = 0; round < 20; round++) {
    const names = await rpc<string[]>(env, 'document_names', { p_user: user });
    if (names.length === 0) return;
    const res = await call(env, '/storage/v1/object/dokumente', { prefixes: names }, 'DELETE');
    if (!res.ok) throw new Error(`Dokumente: ${res.status}`);
  }
  throw new Error('Dokumente: zu viele');
}

export const handle: Handler = async (body, env) => {
  if (body.action === 'register') {
    const code = await sha256(str(body, 'invite').replace(/[^0-9A-Za-z]/g, '').toUpperCase());
    const account = header(body);
    const proof = await sha256(str(body, 'recoveryProof'));
    if (!(await rpc<boolean>(env, 'invite_valid', { p_code_hash: code }))) throw new HttpError(403, 'invite');
    const res = await call(env, '/auth/v1/admin/users', { email: email(body), password: str(body, 'password'), email_confirm: true });
    if (res.status === 422) throw new HttpError(409, 'email');
    if (!res.ok) throw new Error(`Anlegen: ${res.status}`);
    const { id } = (await res.json()) as { id: string };
    try {
      await rpc(env, 'register_account', { p_user: id, p_header: account, p_proof_hash: proof, p_code_hash: code });
    } catch (e) {
      await call(env, `/auth/v1/admin/users/${id}`, undefined, 'DELETE');
      throw e;
    }
    return { ok: true };
  }

  if (body.action === 'recover') {
    const found = await rpc<{ header: unknown } | null>(env, 'account_by_recovery', { p_email: email(body), p_proof_hash: await sha256(str(body, 'recoveryProof')) });
    if (!found) throw new HttpError(401, 'credentials');
    return { account: found.header };
  }

  if (body.action === 'rekey') {
    const account = header(body);
    const { user, oldPassword } = await identify(env, body);
    const newPassword = body.newPassword ? str(body, 'newPassword') : null;
    const proof = body.newRecoveryProof ? await sha256(str(body, 'newRecoveryProof')) : null;
    if (newPassword) await setPassword(env, user, newPassword);
    try {
      await rpc(env, 'update_account', { p_user: user, p_header: account, p_proof_hash: proof });
    } catch (e) {
      // Passwort und verpackter Schlüssel müssen zusammenpassen, sonst wäre das Konto zu.
      if (newPassword && oldPassword) await setPassword(env, user, oldPassword);
      throw e;
    }
    return { ok: true };
  }
  if (body.action === 'delete') {
    const { user } = await identify(env, body);
    await deleteDocuments(env, user);
    const res = await call(env, `/auth/v1/admin/users/${user}`, undefined, 'DELETE');
    if (!res.ok) throw new Error(`Löschen: ${res.status}`);
    return { ok: true };
  }
  throw new HttpError(400, 'action');
};
