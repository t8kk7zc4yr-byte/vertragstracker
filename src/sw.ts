/** Service Worker: zeigt Push-Nachrichten und hält die App offline bereit. */
import { openNotice } from './crypto/aes';
import { getNoticeKey } from './storage/db';

interface WorkerScope {
  registration: ServiceWorkerRegistration;
  clients: { matchAll(o: object): Promise<{ url: string; postMessage(m: unknown): void; focus(): Promise<unknown> }[]>; openWindow(url: string): Promise<unknown>; claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: string, handler: (e: any) => void): void;
}
const worker = self as unknown as WorkerScope;
const CACHE = 'app';
const START = new URL('./', location.href).href;

worker.addEventListener('push', (e: { data: { json(): unknown } | null; waitUntil(p: Promise<unknown>): void }) => {
  e.waitUntil(show(e.data));
});

async function show(data: { json(): unknown } | null) {
  // iOS entzieht die Erlaubnis, wenn eine Nachricht unsichtbar bleibt. Deshalb immer etwas zeigen.
  let notice = { title: 'Vertragstracker', body: 'Ein Termin steht an. Öffne die App für Einzelheiten.', url: '#/' };
  let tag = 'termin';
  try {
    const { a, t, iv, data: text } = data!.json() as { a: string; t: string; iv: string; data: string };
    tag = t;
    const key = await getNoticeKey(a);
    if (key) notice = (await openNotice(key, a, t, { iv, data: text })) as typeof notice;
  } catch {
    // Text nicht lesbar, der allgemeine Hinweis genügt
  }
  await worker.registration.showNotification(notice.title, { body: notice.body, tag, icon: './icon-192.png', data: { url: notice.url } });
}

worker.addEventListener('notificationclick', (e: { notification: Notification; waitUntil(p: Promise<unknown>): void }) => {
  e.notification.close();
  const hash = String((e.notification.data as { url?: string } | null)?.url ?? '#/');
  e.waitUntil(
    worker.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const open = clients.find((c) => c.url.startsWith(START));
      if (!open) return worker.clients.openWindow(START + (hash.startsWith('#/') ? hash : ''));
      open.postMessage({ goTo: hash });
      return open.focus();
    }),
  );
});

// Offline ------------------------------------------------------------------------------------

/** Merkt sich die Startseite samt den Dateien, die sie lädt, und räumt alte Fassungen weg. */
async function storeApp(page: Response) {
  const html = await page.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => new URL(m[1], START).href);
  const cache = await caches.open(CACHE);
  const known = new Set((await cache.keys()).map((r) => r.url));
  await cache.addAll(files.filter((f) => !known.has(f)));
  await cache.put(START, page.clone());
  const keep = new Set([START, ...files]);
  for (const url of known) if (!keep.has(url)) await cache.delete(url);
}

worker.addEventListener('install', (e) => {
  e.waitUntil(fetch(START, { cache: 'no-cache' }).then(storeApp).then(() => worker.skipWaiting()));
});
worker.addEventListener('activate', (e) => e.waitUntil(worker.clients.claim()));

worker.addEventListener('fetch', (e: { request: Request; respondWith(r: Promise<Response>): void; waitUntil(p: Promise<unknown>): void }) => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(START)) return;
  if (request.mode !== 'navigate') {
    e.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
    return;
  }
  // Seite zuerst aus dem Netz, damit Aktualisierungen ankommen; nach drei Sekunden aus dem Speicher.
  const fresh = fetch(request, { cache: 'no-cache' }).then((res) => {
    if (res.ok) e.waitUntil(storeApp(res.clone()).catch(() => {}));
    return res;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(
    caches.match(START).then((saved) =>
      saved
        ? Promise.race([fresh.then((r) => (r.ok ? r : saved)), new Promise<Response>((r) => setTimeout(() => r(saved), 3000))]).catch(() => saved)
        : fresh,
    ),
  );
});
