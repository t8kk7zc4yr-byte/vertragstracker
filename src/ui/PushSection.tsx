import { useEffect, useState } from 'react';
import { disablePush, enablePush, pushState, testPush, type PushState } from '../sync/push';
import { useVault } from './vault-context';

const HINT: Record<PushState, string> = {
  on: 'Auf diesem Gerät eingeschaltet. Nachrichten kommen ab 9 Uhr und zeigen Vertragsname und Termin auch auf dem Sperrbildschirm.',
  off: 'Erinnert dich 30, 14 und 3 Tage vor einer Frist, auch wenn die App geschlossen ist. Schalte es auf jedem Gerät einzeln ein.',
  blocked: 'Mitteilungen sind für diese App gesperrt. Erlaube sie in den Einstellungen deines Geräts unter „Mitteilungen“.',
  install: 'Auf dem iPhone geht das nur vom Home-Bildschirm aus: In Safari auf „Teilen“ tippen, dann „Zum Home-Bildschirm“, und die App von dort öffnen.',
  unsupported: 'Dieser Browser unterstützt keine Push-Nachrichten.',
};

export function PushSection() {
  const { session, remote, notify } = useVault();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    pushState(session.account.id).then(setState, () => setState('unsupported'));
  }, [session]);

  if (!remote) {
    return (
      <section className="block">
        <h2>Push-Nachrichten</h2>
        <p className="hint">Brauchen den Server, der noch nicht eingerichtet ist.</p>
      </section>
    );
  }
  const act = async (work: () => Promise<void>, message: string) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch {
      setError(message);
    }
    setBusy(false);
  };
  return (
    <section className="block">
      <h2>Push-Nachrichten</h2>
      {state && <p>{HINT[state]}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        {state === 'off' && (
          <button type="button" className="button" disabled={busy} onClick={() => act(async () => setState(await enablePush(session, remote)), 'Einschalten hat nicht geklappt. Prüfe die Internetverbindung und versuche es erneut.')}>
            Push einschalten
          </button>
        )}
        {state === 'on' && (
          <>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  if (!(await testPush(session, remote))) throw new Error();
                  notify('Testnachricht ist unterwegs');
                }, 'Die Testnachricht kam nicht durch. Schalte Push einmal aus und wieder ein.')
              }
            >
              Testnachricht senden
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => act(async () => (await disablePush(session.account.id, remote), setState('off')), 'Ausschalten hat nicht geklappt.')}>Ausschalten</button>
          </>
        )}
      </div>
    </section>
  );
}
