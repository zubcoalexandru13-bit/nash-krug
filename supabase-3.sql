-- НАШ КРУГ, этап 3: чаты. Запускать после supabase-2.sql.
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  recipient_id uuid references public.profiles(id) on delete cascade, -- пусто = общий чат
  body text not null default '' check (char_length(body) <= 4000),
  media_path text,
  media_type text check (media_type in ('image','video','audio')),
  created_at timestamptz not null default now(),
  check (body <> '' or media_path is not null)
);
create index if not exists messages_family on public.messages(family_id, created_at desc);
create index if not exists messages_media on public.messages(media_path);
create table if not exists public.reads (
  user_id uuid not null references public.profiles(id) on delete cascade,
  chat uuid not null, -- собеседник или семья (общий чат)
  read_at timestamptz not null default now(),
  primary key (user_id, chat)
);

create or replace function public.today() returns date language sql stable set search_path = '' as
$$ select (now() at time zone 'Europe/Chisinau')::date $$;

do $$ declare t text; p record; begin
  foreach t in array array['messages','reads'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    for p in select policyname from pg_policies where schemaname='public' and tablename=t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
  end loop;
end $$;
grant insert (recipient_id, body, media_path, media_type) on public.messages to authenticated;

create policy p_sel on public.messages for select to authenticated using (
  family_id = public.my_family()
  and (recipient_id is null or sender_id = (select auth.uid()) or recipient_id = (select auth.uid())));
create policy p_ins on public.messages for insert to authenticated with check (
  family_id = public.my_family() and sender_id = (select auth.uid())
  and (recipient_id is null or (recipient_id <> sender_id and exists
       (select 1 from public.members m where m.user_id = recipient_id and m.family_id = public.my_family())))
  and (media_path is null or media_path like sender_id::text || '/%'));

-- Свои отметки и отметки собеседника о прочтении переписки со мной.
create policy p_sel on public.reads for select to authenticated using
  (user_id = (select auth.uid()) or chat = (select auth.uid()));




create or replace function public.mark_read(p_chat uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.reads(user_id, chat, read_at) select auth.uid(), p_chat, now() where public.my_family() is not null
  on conflict (user_id, chat) do update set read_at = now() $$;

-- Последнее сообщение и число непрочитанных по каждому диалогу (RLS действует).
create or replace function public.chat_list() returns table(chat uuid, body text, media_type text, created_at timestamptz, unread bigint)
language sql stable security invoker set search_path = '' as $$
  with m as (
    select case when recipient_id is null then family_id when sender_id = auth.uid() then recipient_id else sender_id end as chat,
           sender_id, body, media_type, created_at
    from public.messages)
  select distinct on (m.chat) m.chat, m.body, m.media_type, m.created_at,
    count(*) filter (where m.sender_id <> auth.uid() and m.created_at > coalesce(r.read_at, '-infinity')) over (partition by m.chat)
  from m left join public.reads r on r.user_id = auth.uid() and r.chat = m.chat
  order by m.chat, m.created_at desc $$;

do $$ declare f text; begin
  foreach f in array array['today()','mark_read(uuid)','chat_list()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

drop policy if exists "profiles_select_authors" on public.profiles;
create policy "profiles_select_authors" on public.profiles for select to authenticated using (
  exists (select 1 from public.messages m where m.sender_id = profiles.id));

-- Отдельная приватная папка: файл виден только тому, кто видит само сообщение.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('chat','chat',false,52428800, array['image/jpeg','video/mp4','video/quicktime','video/webm','audio/webm','audio/mp4','audio/ogg'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists nk_chat_sel on storage.objects;
drop policy if exists nk_chat_ins on storage.objects;
create policy nk_chat_sel on storage.objects for select to authenticated using (bucket_id = 'chat' and (
  (storage.foldername(name))[1] = (select auth.uid())::text
  or exists (select 1 from public.messages m where m.media_path = objects.name)));
create policy nk_chat_ins on storage.objects for insert to authenticated with check
  (bucket_id = 'chat' and public.my_family() is not null and (storage.foldername(name))[1] = (select auth.uid())::text);

do $$ declare t text; begin
  foreach t in array array['messages','reads'] loop
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
