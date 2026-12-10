import { sealNotice } from '../crypto/aes';
import { deleteNoticeKey, putNoticeKey } from '../storage/db';
import type { Session } from '../storage/session';
import { callFunction, type Remote } from './remote';

/** install: iPhone/iPad, App liegt noch nicht auf dem Home-Bildschirm */
export type PushState = 'on' | 'off' | 'blocked' | 'install' | 'unsupported';

const isApple = () => /iPhone|iPad/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
const ACTIVE = 'vertragstracker.push-konto';

export async function pushState(accountId: string): Promise<PushState> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isApple() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  return subscription && Notification.permission === 'granted' && localStorage.getItem(ACTIVE) === accountId ? 'on' : 'off';
}

const toBytes = (url64: string) => Uint8Array.from(atob(url64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function report(remote: Remote, subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON();
  await remote.rpc('save_push_device', { p_endpoint: endpoint, p_p256dh: keys!.p256dh, p_auth: keys!.auth });
}

/** Muss direkt aus einem Klick heraus starten, sonst fragt Safari nicht nach der Erlaubnis. */
export async function enablePush(session: Session, remote: Remote): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return pushState(session.account.id);
  const { publicKey } = await callFunction<{ publicKey: string }>(remote.server, 'reminders', { action: 'key' });
  const registration = await navigator.serviceWorker.ready;
  await putNoticeKey(session.account.id, session.keys.notice);
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) });
  await report(remote, subscription);
  localStorage.setItem(ACTIVE, session.account.id);
  return 'on';
}

/** Push-Dienste tauschen Adressen gelegentlich aus; nach dem Entsperren melden wir die aktuelle. */
export async function refreshPush(session: Session, remote: Remote): Promise<void> {
  if ((await pushState(session.account.id)) !== 'on') return;
  const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (subscription) await report(remote, subscription);
}

export async function disablePush(accountId: string, remote: Remote | null): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  if (subscription) {
    await remote?.rpc('remove_push_device', { p_endpoint: subscription.endpoint }).catch(() => {});
    await subscription.unsubscribe();
  }
  await deleteNoticeKey(accountId);
  localStorage.removeItem(ACTIVE);
}

export async function testPush(session: Session, remote: Remote): Promise<boolean> {
  const sealed = await sealNotice(session.keys.notice, session.account.id, 'test', { title: 'Test: Kündigungsfrist', body: 'So sehen deine Erinnerungen aus.', url: '#/' });
  return (await callFunction<{ ok: boolean }>(remote.server, 'reminders', { action: 'test', ...sealed }, await remote.accessToken())).ok;
}
