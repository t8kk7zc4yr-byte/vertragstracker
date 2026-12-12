-- Dokumente: verschlüsselte Dateien im Speicher "dokumente", je Konto im Ordner <user_id>/.
-- Der Server sieht nur Anzahl, Größe und Zeitpunkt, keine Namen und keinen Inhalt.

-- Jede Datei höchstens 11 MiB (die App erlaubt 10 MiB, dazu kommt die Verschlüsselung).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dokumente', 'dokumente', false, 11534336, array['application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Angemeldete Uploads. Ohne Platz dafür lässt der Speicher keine Datei herein.
create table public.document_slots (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  size bigint not null check (size between 1 and 11534336),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.document_slots enable row level security;
revoke all on public.document_slots from anon, authenticated;
grant all on public.document_slots to service_role;

create function public.document_limit() returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('bytes', 209715200, 'files', 1000, 'fileBytes', 11534336);
$$;

-- Belegt: tatsächliche Größe hochgeladener Dateien plus offene Anmeldungen der letzten 24 Stunden.
create function public.document_usage_of(p_user uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with files as (
    select coalesce((o.metadata ->> 'size')::bigint, 0) as size from storage.objects o
    where o.bucket_id = 'dokumente' and (storage.foldername(o.name))[1] = p_user::text
  ), pending as (
    select s.size from public.document_slots s
    where s.user_id = p_user and s.created_at > now() - interval '1 day'
      and not exists (select 1 from storage.objects o where o.bucket_id = 'dokumente' and o.name = p_user::text || '/' || s.id::text)
  )
  select jsonb_build_object(
    'bytes', (select coalesce(sum(size), 0) from files) + (select coalesce(sum(size), 0) from pending),
    'files', (select count(*) from files) + (select count(*) from pending)
  ) || jsonb_build_object('limit', public.document_limit());
$$;

create function public.document_usage() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = 'PT401'; end if;
  return public.document_usage_of(auth.uid());
end $$;

-- Platz für eine Datei anmelden. Gezählt wird die echte Größe, darum hilft eine falsche Angabe höchstens für eine Datei.
create function public.reserve_document(p_id uuid, p_size bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  used jsonb;
  lim jsonb := public.document_limit();
begin
  if me is null then raise exception 'not signed in' using errcode = 'PT401'; end if;
  if p_size is null or p_size < 1 or p_size > (lim ->> 'fileBytes')::bigint then raise exception 'file too large' using errcode = 'PT413'; end if;
  delete from public.document_slots s where s.user_id = me and (s.id = p_id or s.created_at < now() - interval '1 day'
    or exists (select 1 from storage.objects o where o.bucket_id = 'dokumente' and o.name = me::text || '/' || s.id::text));
  used := public.document_usage_of(me);
  if (used ->> 'bytes')::bigint + p_size > (lim ->> 'bytes')::bigint or (used ->> 'files')::int >= (lim ->> 'files')::int then
    raise exception 'quota' using errcode = 'PT507';
  end if;
  insert into public.document_slots (user_id, id, size) values (me, p_id, p_size);
end $$;

-- Für die Speicherregel: Gibt es eine Anmeldung für genau diese Datei?
create function public.may_upload(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.document_slots s
    where s.user_id = auth.uid() and p_name = auth.uid()::text || '/' || s.id::text and s.created_at > now() - interval '1 day'
  );
$$;

-- Alle Dateien eines Kontos, für das Löschen des Kontos durch die Serverfunktion.
create function public.document_names(p_user uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(o.name), '[]'::jsonb) from (
    select name from storage.objects where bucket_id = 'dokumente' and (storage.foldername(name))[1] = p_user::text limit 1000
  ) o;
$$;

revoke execute on function public.document_limit(), public.document_usage_of(uuid), public.document_usage(), public.reserve_document(uuid, bigint),
  public.may_upload(text), public.document_names(uuid) from public, anon, authenticated;
grant execute on function public.document_usage(), public.reserve_document(uuid, bigint), public.may_upload(text) to authenticated;
grant execute on function public.document_usage_of(uuid), public.document_names(uuid), public.document_limit() to service_role;

-- Regeln im Speicher: nur der eigene Ordner, Hochladen nur nach Anmeldung, kein Überschreiben.
create policy "dokumente lesen" on storage.objects for select to authenticated
  using (bucket_id = 'dokumente' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "dokumente hochladen" on storage.objects for insert to authenticated
  with check (bucket_id = 'dokumente' and (storage.foldername(name))[1] = (select auth.uid())::text and public.may_upload(name));
create policy "dokumente loeschen" on storage.objects for delete to authenticated
  using (bucket_id = 'dokumente' and (storage.foldername(name))[1] = (select auth.uid())::text);
