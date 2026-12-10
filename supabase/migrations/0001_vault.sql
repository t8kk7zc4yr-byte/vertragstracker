-- Der Server kennt nur verschlüsselte Einträge, Erinnerungstage und Push-Adressen.

create table public.accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Verpackte Schlüssel; ohne Passphrase oder Wiederherstellungsschlüssel wertlos.
  header jsonb not null check (pg_column_size(header) < 4000),
  created_at timestamptz not null default now()
);

create table public.records (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 64),
  rev bigint not null default 1,
  updated_at timestamptz not null default now(),
  iv text not null check (length(iv) < 40),
  data text not null check (length(data) < 200000),
  primary key (user_id, id)
);

create table public.reminders (
  user_id uuid not null references auth.users (id) on delete cascade,
  tag text not null check (length(tag) between 1 and 64),
  due date not null,
  iv text not null check (length(iv) < 40),
  data text not null check (length(data) < 1500),
  sent_at timestamptz,
  primary key (user_id, tag)
);
create index reminders_open on public.reminders (due) where sent_at is null;

create table public.push_devices (
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Nur bekannte Push-Dienste, damit die Funktion keine beliebigen Adressen aufruft.
  endpoint text primary key check (
    length(endpoint) < 1000
    and endpoint ~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com)/'
  ),
  p256dh text not null check (length(p256dh) < 120),
  auth text not null check (length(auth) < 40),
  created_at timestamptz not null default now()
);
create index push_devices_user on public.push_devices (user_id);

-- Nur für Serverfunktionen: keine Freigabe und keine Regel für angemeldete Konten.
create table public.server_secrets (
  name text primary key,
  value jsonb not null
);
create table public.recovery (
  user_id uuid primary key references auth.users (id) on delete cascade,
  proof_hash text not null
);
create table public.invites (
  code_hash text primary key,
  expires_at timestamptz not null default now() + interval '14 days',
  used_at timestamptz
);

alter table public.accounts enable row level security;
alter table public.records enable row level security;
alter table public.reminders enable row level security;
alter table public.push_devices enable row level security;
alter table public.server_secrets enable row level security;
alter table public.recovery enable row level security;
alter table public.invites enable row level security;

create policy own on public.accounts for select to authenticated using (user_id = (select auth.uid()));
create policy own on public.records for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own on public.reminders for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy own on public.push_devices for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on all tables in schema public from anon, authenticated;
grant select on public.accounts to authenticated;
grant select, insert, update, delete on public.records, public.reminders, public.push_devices to authenticated;
grant all on all tables in schema public to service_role;

-- Aufrufe der App, alle unter den Regeln oben ------------------------------------------------

create function public.load_vault() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'account', (select header from public.accounts where user_id = (select auth.uid())),
    'records', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'rev', rev, 'updatedAt', updated_at, 'iv', iv, 'data', data))
      from public.records where user_id = (select auth.uid())
    ), '[]'::jsonb)
  );
$$;

-- Speichert alles oder nichts. Hat ein anderes Gerät einen Eintrag inzwischen geändert, bricht sie ab.
-- p_items: [{id, rev, iv, data}] mit der zuletzt gesehenen rev (0 = neu); p_deleted: [{id, rev}];
-- p_reminders: kompletter neuer Plan [{tag, due, iv, data}] oder null.
create function public.save_vault(p_items jsonb, p_deleted jsonb, p_reminders jsonb) returns void
language plpgsql set search_path = '' as $$
declare
  me uuid := auth.uid();
  item jsonb;
begin
  if me is null then raise exception 'not signed in' using errcode = 'PT401'; end if;

  for item in select * from jsonb_array_elements(p_items) loop
    if (item ->> 'rev')::bigint = 0 then
      insert into public.records (user_id, id, iv, data)
      values (me, item ->> 'id', item ->> 'iv', item ->> 'data') on conflict do nothing;
    else
      update public.records set rev = rev + 1, updated_at = now(), iv = item ->> 'iv', data = item ->> 'data'
      where user_id = me and id = item ->> 'id' and rev = (item ->> 'rev')::bigint;
    end if;
    if not found then raise exception 'conflict' using errcode = 'PT409'; end if;
  end loop;

  for item in select * from jsonb_array_elements(p_deleted) loop
    delete from public.records where user_id = me and id = item ->> 'id' and rev = (item ->> 'rev')::bigint;
    if not found and exists (select 1 from public.records where user_id = me and id = item ->> 'id') then
      raise exception 'conflict' using errcode = 'PT409';
    end if;
  end loop;

  if p_reminders is not null then
    delete from public.reminders r where r.user_id = me
      and not exists (select 1 from jsonb_array_elements(p_reminders) n where n ->> 'tag' = r.tag);
    -- Bereits Verschicktes behält sent_at und kommt nicht doppelt.
    insert into public.reminders (user_id, tag, due, iv, data)
    select me, n ->> 'tag', (n ->> 'due')::date, n ->> 'iv', n ->> 'data' from jsonb_array_elements(p_reminders) n
    on conflict (user_id, tag) do update set iv = excluded.iv, data = excluded.data;
  end if;

  if (select count(*) from public.records where user_id = me) > 2000
    or (select count(*) from public.reminders where user_id = me) > 5000 then
    raise exception 'too many' using errcode = 'PT413';
  end if;
end $$;

-- Ein Gerät gehört zu dem Konto, das sich zuletzt darauf angemeldet hat.
create function public.save_push_device(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = 'PT401'; end if;
  insert into public.push_devices (user_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create function public.remove_push_device(p_endpoint text) returns void language sql set search_path = '' as $$
  delete from public.push_devices where user_id = (select auth.uid()) and endpoint = p_endpoint;
$$;

-- Nur für Serverfunktionen --------------------------------------------------------------------

create function public.invite_valid(p_code_hash text) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.invites where code_hash = p_code_hash and used_at is null and expires_at > now());
$$;

create function public.register_account(p_user uuid, p_header jsonb, p_proof_hash text, p_code_hash text) returns void
language plpgsql set search_path = '' as $$
begin
  update public.invites set used_at = now() where code_hash = p_code_hash and used_at is null and expires_at > now();
  if not found then raise exception 'invite' using errcode = 'PT403'; end if;
  insert into public.accounts (user_id, header) values (p_user, p_header);
  insert into public.recovery (user_id, proof_hash) values (p_user, p_proof_hash);
end $$;

create function public.account_by_recovery(p_email text, p_proof_hash text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id', a.user_id, 'header', a.header)
  from auth.users u join public.accounts a on a.user_id = u.id join public.recovery r on r.user_id = u.id
  where u.email = lower(p_email) and r.proof_hash = p_proof_hash;
$$;

create function public.update_account(p_user uuid, p_header jsonb, p_proof_hash text) returns void language plpgsql set search_path = '' as $$
begin
  update public.accounts set header = p_header where user_id = p_user;
  if not found then raise exception 'missing' using errcode = 'PT404'; end if;
  if p_proof_hash is not null then update public.recovery set proof_hash = p_proof_hash where user_id = p_user; end if;
end $$;

create function public.server_secret(p_name text, p_default jsonb) returns jsonb language plpgsql set search_path = '' as $$
begin
  if p_default is not null then insert into public.server_secrets values (p_name, p_default) on conflict do nothing; end if;
  return (select value from public.server_secrets where name = p_name);
end $$;

-- Fällige Erinnerungen samt Geräten. Bis zu drei Tage alte werden nachgeholt.
create function public.due_reminders(p_today date) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', r.user_id, 'tag', r.tag, 'iv', r.iv, 'data', r.data, 'account', a.header ->> 'id',
    'devices', (select jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth)) from public.push_devices d where d.user_id = r.user_id)
  )), '[]'::jsonb)
  from public.reminders r join public.accounts a on a.user_id = r.user_id
  where r.sent_at is null and r.due between p_today - 3 and p_today
    and exists (select 1 from public.push_devices d where d.user_id = r.user_id);
$$;

create function public.mark_sent(p_user uuid, p_tag text) returns void language sql set search_path = '' as $$
  update public.reminders set sent_at = now() where user_id = p_user and tag = p_tag;
$$;

create function public.user_devices(p_user uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('account', (select header ->> 'id' from public.accounts where user_id = p_user),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)) from public.push_devices where user_id = p_user), '[]'::jsonb));
$$;

create function public.drop_device(p_endpoint text) returns void language sql set search_path = '' as $$
  delete from public.push_devices where endpoint = p_endpoint;
$$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.load_vault(), public.save_vault(jsonb, jsonb, jsonb), public.save_push_device(text, text, text), public.remove_push_device(text) to authenticated;
grant execute on all functions in schema public to service_role;
