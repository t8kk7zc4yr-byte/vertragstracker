import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sealNotice } from './crypto/aes';
import { createAccount } from './crypto/vault';
import { putNoticeKey } from './storage/db';

const handlers: Record<string, (e: any) => void> = {};
const showNotification = vi.fn(async () => {});
const openWindow = vi.fn(async () => {});
let clients: { url: string; postMessage: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn> }[] = [];
const store = new Map<string, Response>();
const START = 'https://name.github.io/vertraege/';
let network: (url: string) => Response | Promise<Response>;
const url = (r: Request | string) => (typeof r === 'string' ? r : r.url);

beforeAll(async () => {
  vi.stubGlobal('location', { href: `${START}sw.js` });
  vi.stubGlobal('self', {
    addEventListener: (t: string, h: (e: any) => void) => (handlers[t] = h),
    registration: { showNotification },
    clients: { matchAll: async () => clients, openWindow, claim: async () => {} },
    skipWaiting: async () => {},
  });
  vi.stubGlobal('fetch', async (r: Request | string) => network(url(r)));
  const cache = {
    keys: async () => [...store.keys()].map((u) => ({ url: u })),
    addAll: async (urls: string[]) => void (await Promise.all(urls.map(async (u) => store.set(u, await network(u))))),
    put: async (u: string, r: Response) => void store.set(u, r),
    delete: async (u: string) => store.delete(u),
  };
  vi.stubGlobal('caches', { open: async () => cache, match: async (r: Request | string) => store.get(url(r))?.clone() });
  await import('./sw');
});
beforeEach(() => {
  showNotification.mockClear();
  openWindow.mockClear();
});

async function fire(type: string, event: object = {}): Promise<Response | undefined> {
  const waits: Promise<unknown>[] = [];
  let answer: Promise<Response> | undefined;
  handlers[type]({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => (answer = p) });
  const res = await answer;
  await Promise.all(waits);
  return res;
}

describe('Service Worker', () => {
  it('zeigt den entschlüsselten Text und sonst einen allgemeinen Hinweis', async () => {
    const { account, keys } = await createAccount('a@example.test', 'lomira-tesuda-bikofe-nurapo');
    const payload = { a: account.id, t: 'tag1', ...(await sealNotice(keys.notice, account.id, 'tag1', { title: 'Kündigungsfrist: Gym', body: 'Bis morgen.', url: '#/vertrag/1' })) };
    await fire('push', { data: { json: () => payload } });
    expect(showNotification).toHaveBeenLastCalledWith('Vertragstracker', expect.objectContaining({ tag: 'tag1' }));
    await putNoticeKey(account.id, keys.notice);
    await fire('push', { data: { json: () => payload } });
    expect(showNotification).toHaveBeenLastCalledWith('Kündigungsfrist: Gym', expect.objectContaining({ body: 'Bis morgen.', data: { url: '#/vertrag/1' } }));
    await fire('push', { data: { json: () => ({ ...payload, t: 'vertauscht' }) } });
    expect(showNotification).toHaveBeenLastCalledWith('Vertragstracker', expect.anything());
    await fire('push', { data: null });
    expect(showNotification).toHaveBeenCalledTimes(4);
  });

  it('öffnet beim Antippen den Vertrag', async () => {
    const notification = { close: () => {}, data: { url: '#/vertrag/1' } };
    await fire('notificationclick', { notification });
    expect(openWindow).toHaveBeenCalledWith(`${START}#/vertrag/1`);
    clients = [{ url: `${START}#/kosten`, postMessage: vi.fn(), focus: vi.fn() }];
    await fire('notificationclick', { notification });
    expect(clients[0].postMessage).toHaveBeenCalledWith({ goTo: '#/vertrag/1' });
    expect(clients[0].focus).toHaveBeenCalled();
  });

  it('startet offline und übernimmt neue Fassungen ohne alte Reste', async () => {
    let version = 'alt';
    network = (u) => new Response(u === START ? `<script src="./assets/${version}.js"></script>` : `code ${u}`);
    await fire('install');
    const visit = () => fire('fetch', { request: { method: 'GET', mode: 'navigate', url: START } });
    version = 'neu';
    expect(await (await visit())!.text()).toContain('neu.js');
    expect([...store.keys()].sort()).toEqual([START, `${START}assets/neu.js`].sort());
    network = () => Promise.reject(new TypeError('offline'));
    expect(await (await visit())!.text()).toContain('neu.js');
    expect(await (await fire('fetch', { request: { method: 'GET', mode: 'cors', url: `${START}assets/neu.js` } }))!.text()).toContain('code');
    // Anfragen an den Server fasst er nicht an.
    expect(await fire('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://x.supabase.co/rest' } })).toBeUndefined();
  });
});
