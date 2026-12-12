-- Gelöschte Dateien geben ihren Platz sofort frei: Die App meldet ihre Reservierungen ab.
-- Offene Reservierungen zählen nur noch 15 Minuten, denn das Hochladen folgt sofort.
create function public.forget_documents(p_ids jsonb) returns void language sql security definer set search_path = '' as $$
  delete from public.document_slots where user_id = (select auth.uid()) and id::text in (select jsonb_array_elements_text(p_ids));
$$;

create or replace function public.document_usage_of(p_user uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with files as (
    select coalesce((o.metadata ->> 'size')::bigint, 0) as size from storage.objects o
    where o.bucket_id = 'dokumente' and (storage.foldername(o.name))[1] = p_user::text
  ), pending as (
    select s.size from public.document_slots s
    where s.user_id = p_user and s.created_at > now() - interval '15 minutes'
      and not exists (select 1 from storage.objects o where o.bucket_id = 'dokumente' and o.name = p_user::text || '/' || s.id::text)
  )
  select jsonb_build_object(
    'bytes', (select coalesce(sum(size), 0) from files) + (select coalesce(sum(size), 0) from pending),
    'files', (select count(*) from files) + (select count(*) from pending)
  ) || jsonb_build_object('limit', public.document_limit());
$$;

revoke execute on function public.forget_documents(jsonb), public.document_usage_of(uuid) from public, anon, authenticated;
grant execute on function public.forget_documents(jsonb) to authenticated;
grant execute on function public.document_usage_of(uuid) to service_role;
