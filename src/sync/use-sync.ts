import { useCallback, useEffect, useRef, useState } from 'react';
import type { ISODate } from '../domain/types';
import { refreshPush } from './push';
import { RejectedError } from './remote';
import type { SyncResult, Syncer } from './sync';

/** local: ohne Server · rejected: Passphrase wurde woanders geändert */
export interface SyncStatus {
  state: 'local' | 'busy' | 'ok' | 'offline' | 'rejected';
  at: Date | null;
}

const AFTER_CHANGE_MS = 800;
const EVERY_MS = 2 * 60_000;

/** Gleicht nach dem Entsperren, nach Änderungen, beim Zurückkehren und sonst alle zwei Minuten ab. */
export function useSync(syncer: Syncer | null, today: ISODate, onResult: (r: SyncResult) => Promise<void>) {
  const [status, setStatus] = useState<SyncStatus>({ state: syncer ? 'busy' : 'local', at: null });
  const handler = useRef(onResult);
  handler.current = onResult;
  // Eine abgelehnte Anmeldung wird nur durch neues Entsperren besser; weitere Versuche könnten das Konto bremsen.
  const rejected = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const syncNow = useCallback(async () => {
    if (!syncer || rejected.current) return;
    setStatus((s) => ({ ...s, state: 'busy' }));
    try {
      await handler.current(await syncer.sync(today));
      setStatus({ state: 'ok', at: new Date() });
    } catch (e) {
      rejected.current = e instanceof RejectedError;
      setStatus((s) => ({ ...s, state: rejected.current ? 'rejected' : 'offline' }));
    }
  }, [syncer, today]);

  const syncSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void syncNow(), AFTER_CHANGE_MS);
  }, [syncNow]);

  useEffect(() => {
    if (!syncer) return;
    void syncNow();
    const onVisible = () => document.visibilityState === 'visible' && void syncNow();
    const interval = setInterval(onVisible, EVERY_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      clearTimeout(timer.current);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [syncer, syncNow]);

  return { status, syncNow, syncSoon };
}

export function usePushRefresh(syncer: Syncer | null, session: Parameters<typeof refreshPush>[0]) {
  useEffect(() => {
    if (syncer) void refreshPush(session, syncer.remote).catch(() => {});
  }, [syncer, session]);
}
