import { HttpError, rpc, str, type Env, type Handler } from '../_shared/server.ts';
import { newVapid, send, type Device, type Vapid } from '../_shared/webpush.ts';

interface Due {
  user_id: string;
  tag: string;
  iv: string;
  data: string;
  account: string;
  devices: Device[];
}

async function vapidKeys(env: Env): Promise<Vapid> {
  // Beim ersten Aufruf erzeugt; der private Teil verlässt die Datenbank nur in Richtung dieser Funktion.
  return (await rpc<Vapid | null>(env, 'server_secret', { p_name: 'vapid', p_default: null })) ?? (await rpc<Vapid>(env, 'server_secret', { p_name: 'vapid', p_default: await newVapid() }));
}

/** Schickt an alle Geräte; true, sobald eines die Nachricht angenommen hat. */
async function deliver(env: Env, devices: Device[], text: string, vapid: Vapid): Promise<boolean> {
  const results = await Promise.all(
    devices.map(async (d) => {
      const result = await send(d, text, vapid, env.url);
      if (result === 'gone') await rpc(env, 'drop_device', { p_endpoint: d.endpoint });
      return result;
    }),
  );
  return results.includes('ok');
}

/** Datum und Stunde in Deutschland, unabhängig von Sommer- und Winterzeit. */
export function berlin(now: Date): { day: string; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export async function sendDue(env: Env, now: Date): Promise<{ sent: number }> {
  const { day, hour } = berlin(now);
  // Auch nachts abfragen: Das hält das Gratis-Projekt wach. Verschickt wird nur von 9 bis 21 Uhr.
  const due = await rpc<Due[]>(env, 'due_reminders', { p_today: day });
  if (hour < 9 || hour >= 21 || due.length === 0) return { sent: 0 };
  const vapid = await vapidKeys(env);
  let sent = 0;
  for (const r of due) {
    if (await deliver(env, r.devices, JSON.stringify({ a: r.account, t: r.tag, iv: r.iv, data: r.data }), vapid)) {
      await rpc(env, 'mark_sent', { p_user: r.user_id, p_tag: r.tag });
      sent++;
    }
  }
  return { sent };
}

export const handle: Handler = async (body, env, headers) => {
  if (body.action === 'key') return { publicKey: (await vapidKeys(env)).publicKey };

  if (body.action === 'send') {
    const secret = await rpc<string | null>(env, 'server_secret', { p_name: 'cron', p_default: null });
    if (!secret || headers.get('x-cron-secret') !== secret) throw new HttpError(401, 'secret');
    return sendDue(env, new Date());
  }

  if (body.action === 'test') {
    const me = await fetch(`${env.url}/auth/v1/user`, { headers: { apikey: env.publicKey, Authorization: headers.get('Authorization') ?? '' } });
    if (!me.ok) throw new HttpError(401, 'session');
    const { id } = (await me.json()) as { id: string };
    const { account, devices } = await rpc<{ account: string; devices: Device[] }>(env, 'user_devices', { p_user: id });
    const text = JSON.stringify({ a: account, t: 'test', iv: str(body, 'iv'), data: str(body, 'data', 1500) });
    return { ok: await deliver(env, devices, text, await vapidKeys(env)) };
  }
  throw new HttpError(400, 'action');
};
