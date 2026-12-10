import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { fakeSupabase } from './fake-supabase.ts';

it('erzeugt Einladungscodes, deren Prüfwert zur Funktion passt', async () => {
  const { db } = await fakeSupabase();
  const { rows } = await db.query<{ einladungscode: string }>(readFileSync(new URL('../einladung.sql', import.meta.url), 'utf8'));
  const hash = createHash('sha256').update(rows[0].einladungscode).digest('hex');
  expect(rows[0].einladungscode).toMatch(/^[0-9A-F]{20}$/);
  expect((await db.query('select public.invite_valid($1) as ok', [hash])).rows).toEqual([{ ok: true }]);
});
