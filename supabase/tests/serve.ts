/** Testserver für den Browser: node supabase/tests/serve.ts */
import { createServer } from 'node:http';
import { fakeSupabase } from './fake-supabase.ts';

const PORT = 5190;
const fake = await fakeSupabase(`http://localhost:${PORT}`);
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => (String(input).startsWith(fake.env.url) ? fake.handle(new Request(String(input), init)) : realFetch(input, init));

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks);
  const answer = await fake.handle(
    new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: body.length ? body : undefined }),
  );
  res.writeHead(answer.status, Object.fromEntries(answer.headers));
  res.end(Buffer.from(await answer.arrayBuffer()));
}).listen(PORT, '127.0.0.1');

console.log(`Testserver: http://localhost:${PORT}, Einladungen: ${[await fake.invite(), await fake.invite(), await fake.invite()].join(', ')}`);
