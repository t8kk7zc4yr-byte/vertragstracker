import { changePassphrase, cleanEmail, loginPassword, recoveryProof, renewRecovery, unlock, type Account, type Keys } from '../crypto/vault';
import { putAccount } from '../storage/db';
import type { Server } from './config';
import { callFunction, Remote } from './remote';

/** Alle Wechsel gehen zuerst an den Server. Scheitert er, bleibt auch hier alles beim Alten. */

export async function register(server: Server, account: Account, passphrase: string, recovery: string, invite: string): Promise<Remote> {
  const password = await loginPassword(account.email, passphrase);
  await callFunction(server, 'account', {
    action: 'register',
    email: cleanEmail(account.email),
    password,
    recoveryProof: await recoveryProof(account.email, recovery),
    account,
    invite,
  });
  return new Remote(server, account.email, password);
}

/** Anmelden auf einem neuen Gerät, oder nachdem die Passphrase woanders geändert wurde. */
export async function signIn(server: Server, email: string, passphrase: string): Promise<{ account: Account; keys: Keys; remote: Remote }> {
  const remote = new Remote(server, email, await loginPassword(email, passphrase));
  const { account } = await remote.load();
  if (!account) throw new Error('Konto ohne Schlüssel');
  const keys = await unlock(account, { passphrase });
  await putAccount(account);
  return { account, keys, remote };
}

/** Neue Passphrase mit Wiederherstellungsschlüssel, auch auf einem Gerät, das das Konto nicht kennt. */
export async function recoverAccount(server: Server, email: string, recovery: string, passphrase: string): Promise<{ account: Account; keys: Keys; remote: Remote }> {
  const proof = await recoveryProof(email, recovery);
  const found = await callFunction<{ account: Account }>(server, 'account', { action: 'recover', email: cleanEmail(email), recoveryProof: proof });
  const account = await changePassphrase(found.account, { recovery }, passphrase);
  const newPassword = await loginPassword(email, passphrase);
  await callFunction(server, 'account', { action: 'rekey', email: cleanEmail(email), recoveryProof: proof, newPassword, account });
  await putAccount(account);
  return { account, keys: await unlock(account, { recovery }), remote: new Remote(server, email, newPassword) };
}

export async function switchPassphrase(remote: Remote | null, account: Account, current: string, next: string): Promise<Account> {
  const changed = await changePassphrase(account, { passphrase: current }, next);
  if (remote) {
    const [password, newPassword] = [await loginPassword(account.email, current), await loginPassword(account.email, next)];
    await callFunction(remote.server, 'account', { action: 'rekey', email: cleanEmail(account.email), password, newPassword, account: changed });
    remote.setPassword(newPassword);
  }
  await putAccount(changed);
  return changed;
}

/** Erzeugt den neuen Schlüssel; gültig wird er erst mit `activate`. */
export async function prepareRecovery(remote: Remote | null, account: Account, passphrase: string): Promise<{ recovery: string; activate: () => Promise<Account> }> {
  const renewed = await renewRecovery(account, passphrase);
  return {
    recovery: renewed.recovery,
    activate: async () => {
      if (remote) {
        await callFunction(remote.server, 'account', {
          action: 'rekey',
          email: cleanEmail(account.email),
          password: await loginPassword(account.email, passphrase),
          newRecoveryProof: await recoveryProof(account.email, renewed.recovery),
          account: renewed.account,
        });
      }
      await putAccount(renewed.account);
      return renewed.account;
    },
  };
}

/** Löscht Konto, Verträge, Erinnerungen und Geräte vom Server. */
export const deleteOnServer = async (remote: Remote, passphrase: string): Promise<void> => {
  await callFunction(remote.server, 'account', { action: 'delete', email: cleanEmail(remote.email), password: await loginPassword(remote.email, passphrase) });
};
