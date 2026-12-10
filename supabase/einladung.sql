-- Erzeugt einen Einladungscode (14 Tage gültig, einmal benutzbar). Der Code wird nur hier angezeigt.
with code as (select upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)) as c),
     saved as (insert into public.invites (code_hash) select encode(sha256(convert_to(c, 'UTF8')), 'hex') from code)
select c as einladungscode from code;
