import { useEffect, useState, type ReactNode } from 'react';
import { changePassphrase, createAccount, loginPassword, passphraseProblem, suggestPassphrase, unlock, WrongSecretError, type Account, type Keys } from '../crypto/vault';
import { localToday } from '../domain/dates';
import { sampleContracts } from '../domain/sample';
import { listAccounts, putAccount } from '../storage/db';
import { Session } from '../storage/session';
import { recoverAccount, register, signIn } from '../sync/account';
import { SERVER } from '../sync/config';
import { RejectedError, Remote, ServerError } from '../sync/remote';
import { PassphraseField } from './PassphraseField';
import { RecoverySheet } from './RecoverySheet';

type OnOpen = (account: Account, keys: Keys, remote: Remote | null) => void;

const NO_CONNECTION = 'Der Server ist gerade nicht erreichbar. Prüfe die Internetverbindung und versuche es erneut.';

/** Alles vor dem Entsperren: anlegen, öffnen, wiederherstellen. */
export function Gate({ onOpen, lockedByTimer }: { onOpen: OnOpen; lockedByTimer: boolean }) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<'unlock' | 'signin' | 'create' | 'recover'>('unlock');
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    listAccounts().then(setAccounts, () => setFailed(true));
  }, []);

  if (failed) {
    return (
      <Frame title="Kein Speicher verfügbar">
        <p>Dieser Browser erlaubt der App nicht, Daten abzulegen. Öffne sie außerhalb eines privaten Fensters.</p>
      </Frame>
    );
  }
  if (!accounts) return <main className="gate" aria-busy="true" />;

  const open: OnOpen = (account, keys, remote) => {
    // Ein anderes Konto soll nicht auf der zuletzt geöffneten Seite des vorigen landen.
    if (account.id !== lastUsed()) location.hash = '';
    remember(account.id);
    onOpen(account, keys, remote);
  };
  const account = accounts.find((a) => a.id === (selected ?? lastUsed())) ?? accounts[0];

  const back = () => setView('unlock');
  if (view === 'create' || (!account && !SERVER)) return <Create onOpen={open} taken={accounts.map((a) => a.email)} onBack={account || SERVER ? back : null} />;
  if (view === 'recover') return <Recover account={account ?? null} onOpen={open} onBack={back} />;
  if (SERVER && (!account || view === 'signin')) return <SignIn onOpen={open} onCreate={() => setView('create')} onRecover={() => setView('recover')} onBack={account ? back : null} />;
  return (
    <Unlock
      key={account.id}
      accounts={accounts}
      account={account}
      onSelect={setSelected}
      onOpen={open}
      onCreate={() => setView(SERVER ? 'signin' : 'create')}
      onRecover={() => setView('recover')}
      lockedByTimer={lockedByTimer}
    />
  );
}

const LAST = 'vertragstracker.letztes-konto';
function lastUsed() {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
}
function remember(id: string) {
  try {
    localStorage.setItem(LAST, id);
  } catch {
    // nur Bequemlichkeit
  }
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="gate">
      <div className="gate-box">
        <p className="brand">Vertragstracker</p>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

function Unlock({ accounts, account, onSelect, onOpen, onCreate, onRecover, lockedByTimer }: {
  accounts: Account[]; account: Account; onSelect: (id: string) => void; onOpen: OnOpen; onCreate: () => void; onRecover: () => void; lockedByTimer: boolean;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Frame title="Entsperren">
      {lockedByTimer && <p className="hint">Nach fünf Minuten ohne Eingabe gesperrt.</p>}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            onOpen(...(await openHere(account, passphrase)));
          } catch (err) {
            setError(err instanceof WrongSecretError || err instanceof RejectedError ? 'Diese Passphrase passt nicht zum Konto.' : 'Entsperren hat nicht geklappt. Lade die Seite neu.');
            setBusy(false);
          }
        }}
      >
        {accounts.length > 1 ? (
          <label className="field">
            <span>Konto</span>
            <select value={account.id} onChange={(e) => onSelect(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.email}</option>
              ))}
            </select>
          </label>
        ) : null}
        {/* Für die Passwörter-App: sie ordnet die Passphrase über den Benutzernamen zu. */}
        <label className={accounts.length > 1 ? 'visually-hidden' : 'field'}>
          <span>Konto</span>
          <input type="email" name="username" autoComplete="username" value={account.email} readOnly tabIndex={accounts.length > 1 ? -1 : undefined} />
        </label>
        <PassphraseField label="Passphrase" value={passphrase} onChange={setPassphrase} autoComplete="current-password" autoFocus />
        {error && <p className="error-text" role="alert">{error}</p>}
        <button type="submit" className="button primary" disabled={busy || !passphrase}>{busy ? 'Wird entsperrt …' : 'Entsperren'}</button>
      </form>
      <p className="gate-links">
        <button type="button" className="link" onClick={onRecover}>Passphrase vergessen</button>
        <button type="button" className="link" onClick={onCreate}>{SERVER ? 'Anderes Konto' : 'Weiteres Konto anlegen'}</button>
      </p>
    </Frame>
  );
}

/** Öffnet mit den Schlüsseln auf diesem Gerät. Passt die Passphrase nicht, galt der Wechsel vielleicht auf einem anderen. */
async function openHere(account: Account, passphrase: string): Promise<Parameters<OnOpen>> {
  try {
    const keys = await unlock(account, { passphrase });
    return [account, keys, SERVER && new Remote(SERVER, account.email, loginPassword(account.email, passphrase))];
  } catch (wrong) {
    if (!SERVER || !(wrong instanceof WrongSecretError)) throw wrong;
    const found = await signIn(SERVER, account.email, passphrase).catch(() => Promise.reject(wrong));
    return [found.account, found.keys, found.remote];
  }
}

function SignIn({ onOpen, onCreate, onRecover, onBack }: { onOpen: OnOpen; onCreate: () => void; onRecover: () => void; onBack: (() => void) | null }) {
  const [email, setEmail] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Frame title="Anmelden">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const { account, keys, remote } = await signIn(SERVER!, email, passphrase);
            void navigator.storage?.persist?.();
            onOpen(account, keys, remote);
          } catch (err) {
            setError(err instanceof RejectedError ? 'E-Mail oder Passphrase stimmt nicht.' : NO_CONNECTION);
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>E-Mail</span>
          <input type="email" name="username" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </label>
        <PassphraseField label="Passphrase" value={passphrase} onChange={setPassphrase} autoComplete="current-password" />
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="button primary" disabled={busy || !email || !passphrase}>{busy ? 'Wird angemeldet …' : 'Anmelden'}</button>
          {onBack && <button type="button" className="button" onClick={onBack}>Zurück</button>}
        </div>
      </form>
      <p className="gate-links">
        <button type="button" className="link" onClick={onRecover}>Passphrase vergessen</button>
        <button type="button" className="link" onClick={onCreate}>Konto mit Einladung anlegen</button>
      </p>
    </Frame>
  );
}

const REGISTER_ERRORS: Record<string, string> = {
  invite: 'Dieser Einladungscode ist falsch, abgelaufen oder schon benutzt.',
  email: 'Für diese Adresse gibt es schon ein Konto. Melde dich damit an.',
};

function Create({ onOpen, onBack, taken }: { onOpen: OnOpen; onBack: (() => void) | null; taken: string[] }) {
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState('');
  const [remote, setRemote] = useState<Remote | null>(null);
  const [passphrase, setPassphrase] = useState(suggestPassphrase);
  const [withSamples, setWithSamples] = useState(!SERVER);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<Awaited<ReturnType<typeof createAccount>> | null>(null);
  const problem = passphraseProblem(passphrase);
  const duplicate = taken.some((t) => t.toLowerCase() === email.trim().toLowerCase());

  if (created) {
    return (
      <Frame title="Wiederherstellungsschlüssel sichern">
        <p>
          Vergisst du deine Passphrase, kommst du nur hiermit noch an deine Verträge. Niemand sonst kann sie zurücksetzen. Drucke den Schlüssel aus oder schreib ihn ab,
          er wird nur jetzt angezeigt.
        </p>
        <RecoverySheet
          email={created.account.email}
          recovery={created.recovery}
          confirmLabel="Konto öffnen"
          onConfirmed={async () => {
            try {
              await putAccount(created.account);
              if (withSamples) await new Session(created.account, created.keys).save(sampleContracts(localToday()));
              void navigator.storage?.persist?.();
              onOpen(created.account, created.keys, remote);
            } catch {
              setError('Das Konto konnte nicht gespeichert werden.');
            }
          }}
        />
        {error && <p className="error-text" role="alert">{error}</p>}
      </Frame>
    );
  }

  return (
    <Frame title="Konto anlegen">
      <p>Deine Verträge werden auf diesem Gerät verschlüsselt, bevor sie gespeichert werden. Jedes Konto hat seinen eigenen Schlüssel.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (problem || duplicate) return;
          setBusy(true);
          setError('');
          try {
            const made = await createAccount(email, passphrase);
            if (SERVER) setRemote(await register(SERVER, made.account, passphrase, made.recovery, invite));
            setCreated(made);
          } catch (err) {
            setError(err instanceof ServerError && REGISTER_ERRORS[err.code] ? REGISTER_ERRORS[err.code] : SERVER ? NO_CONNECTION : 'Das Konto konnte nicht angelegt werden. Lade die Seite neu.');
          }
          setBusy(false);
        }}
      >
        <label className="field">
          <span>E-Mail</span>
          <input type="email" name="username" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          <small>{SERVER ? 'Dient nur zur Anmeldung, du bekommst keine Mails.' : 'Bleibt vorerst auf diesem Gerät. Später meldest du dich damit an.'}</small>
        </label>
        {SERVER && (
          <label className="field">
            <span>Einladungscode</span>
            <input required value={invite} onChange={(e) => setInvite(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          </label>
        )}
        {duplicate && <p className="error-text" role="alert">Für diese Adresse gibt es hier schon ein Konto.</p>}
        <PassphraseField label="Passphrase" value={passphrase} onChange={setPassphrase} autoComplete="new-password" visible />
        <p className={problem ? 'error-text' : 'hint'}>{problem ?? 'Speichere sie in der Passwörter-App, dann musst du sie nie tippen.'}</p>
        <button type="button" className="link" onClick={() => setPassphrase(suggestPassphrase())}>Andere vorschlagen</button>
        <label className="check">
          <input type="checkbox" checked={withSamples} onChange={(e) => setWithSamples(e.target.checked)} />
          <span>Mit erfundenen Beispielverträgen füllen</span>
        </label>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="button primary" disabled={busy || !!problem || duplicate}>{busy ? 'Schlüssel werden erzeugt …' : 'Weiter'}</button>
          {onBack && <button type="button" className="button" onClick={onBack}>Zurück</button>}
        </div>
      </form>
    </Frame>
  );
}

function Recover({ account, onOpen, onBack }: { account: Account | null; onOpen: OnOpen; onBack: () => void }) {
  const [email, setEmail] = useState(account?.email ?? '');
  const [recovery, setRecovery] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const problem = passphrase ? passphraseProblem(passphrase) : null;
  return (
    <Frame title="Neue Passphrase setzen">
      <p>Gib den Wiederherstellungsschlüssel{account && ` für ${account.email}`} ein und wähle eine neue Passphrase.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (passphraseProblem(passphrase)) return;
          setBusy(true);
          setError('');
          try {
            if (SERVER) {
              const found = await recoverAccount(SERVER, email, recovery, passphrase);
              onOpen(found.account, found.keys, found.remote);
              return;
            }
            const changed = await changePassphrase(account!, { recovery }, passphrase);
            await putAccount(changed);
            onOpen(changed, await unlock(changed, { recovery }), null);
          } catch (err) {
            setError(err instanceof WrongSecretError || err instanceof RejectedError ? 'Dieser Schlüssel passt nicht zum Konto. Prüfe jede Vierergruppe.' : SERVER ? NO_CONNECTION : 'Das hat nicht geklappt. Lade die Seite neu.');
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>Wiederherstellungsschlüssel</span>
          <textarea rows={2} required value={recovery} onChange={(e) => setRecovery(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus />
        </label>
        {account ? (
          <input className="visually-hidden" type="email" name="username" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" />
        ) : (
          <label className="field">
            <span>E-Mail</span>
            <input type="email" name="username" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
        )}
        <PassphraseField label="Neue Passphrase" value={passphrase} onChange={setPassphrase} autoComplete="new-password" />
        {problem && <p className="error-text">{problem}</p>}
        <button type="button" className="link" onClick={() => setPassphrase(suggestPassphrase())}>Passphrase vorschlagen</button>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="actions">
          <button type="submit" className="button primary" disabled={busy || !recovery || !passphrase || !!problem}>{busy ? 'Wird geprüft …' : 'Passphrase setzen'}</button>
          <button type="button" className="button" onClick={onBack}>Zurück</button>
        </div>
      </form>
    </Frame>
  );
}
