-- Einmalig nach dem Veröffentlichen der Funktionen ausführen; PROJEKT durch die Projektkennung ersetzen.
-- Läuft stündlich: verschickt fällige Erinnerungen und hält das Gratis-Projekt durch Abfragen wach.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

insert into public.server_secrets (name, value)
values ('cron', to_jsonb(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))) on conflict do nothing;

select cron.schedule('erinnerungen', '5 * * * *', $$
  select net.http_post(
    url := 'https://PROJEKT.supabase.co/functions/v1/reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value #>> '{}' from public.server_secrets where name = 'cron')),
    body := '{"action":"send"}'::jsonb,
    timeout_milliseconds := 30000
  );
$$);
