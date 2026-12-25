-- НАШ КРУГ, этап 2: семья, приглашения, лента. SQL Editor → Run (после supabase.sql).
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
create table if not exists public.members (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  joined_at timestamptz not null default now()
);
create index if not exists members_family on public.members(family_id);

create or replace function public.my_family() returns uuid language sql stable security definer set search_path = '' as
$$ select family_id from public.members where user_id = auth.uid() $$;
create or replace function public.my_role() returns text language sql stable security definer set search_path = '' as
$$ select role from public.members where user_id = auth.uid() $$;

create table if not exists public.invites (
  code text primary key default upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  family_id uuid not null references public.families(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days',
  used_by uuid references public.profiles(id) on delete set null,
  used_at timestamptz
);
create table if not exists public.join_requests (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null default public.my_family() references public.families(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 4000),
  media_path text,
  media_type text check (media_type in ('image','video')),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  check (body <> '' or media_path is not null)
);
create index if not exists posts_feed on public.posts(family_id, created_at desc);
create table if not exists public.reactions (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('❤️','😂','😮','😢','👍')),
  primary key (post_id, user_id)
);
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists comments_post on public.comments(post_id, created_at);

-- Действия с семьёй идут только через эти функции.
create or replace function public.create_family(p_name text) returns void language plpgsql security definer set search_path = '' as $$
declare f uuid;
begin
  if auth.uid() is null then raise exception 'Нужен вход'; end if;
  perform pg_advisory_xact_lock(1001);
  -- Одна семья на проект: посторонние не смогут занимать ваше хранилище.
  if exists (select 1 from public.families) then raise exception 'Семья уже создана. Попросите приглашение'; end if;
  insert into public.families(name) values (trim(p_name)) returning id into f;
  insert into public.members(user_id, family_id, role) values (auth.uid(), f, 'owner');
end $$;

create or replace function public.create_invite() returns text language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if coalesce(public.my_role(),'') not in ('owner','admin') then raise exception 'Нет прав'; end if;
  insert into public.invites(family_id) values (public.my_family()) returning code into c;
  return c;
end $$;

create or replace function public.request_join(p_code text) returns void language plpgsql security definer set search_path = '' as $$
declare f uuid;
begin
  if auth.uid() is null or public.my_family() is not null then raise exception 'Вы уже в семье или не вошли'; end if;
  update public.invites set used_by = auth.uid(), used_at = now()
   where code = upper(trim(p_code)) and used_at is null and expires_at > now()
   returning family_id into f;
  if f is null then raise exception 'Код неверный, уже использован или просрочен'; end if;
  insert into public.join_requests(user_id, family_id) values (auth.uid(), f)
  on conflict (user_id) do update set family_id = f, created_at = now();
end $$;

create or replace function public.decide_request(p_user uuid, p_accept boolean) returns void language plpgsql security definer set search_path = '' as $$
declare f uuid;
begin
  if coalesce(public.my_role(),'') not in ('owner','admin') then raise exception 'Нет прав'; end if;
  delete from public.join_requests where user_id = p_user and family_id = public.my_family() returning family_id into f;
  if f is not null and p_accept then
    insert into public.members(user_id, family_id) values (p_user, f) on conflict (user_id) do nothing;
  end if;
end $$;

create or replace function public.remove_member(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.members m where m.user_id = p_user and m.family_id = public.my_family() and m.role <> 'owner'
    and (public.my_role() = 'owner' or (public.my_role() = 'admin' and m.role = 'member'));
  if not found then raise exception 'Нет прав'; end if;
end $$;

create or replace function public.set_role(p_user uuid, p_role text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.my_role(),'') <> 'owner' or p_role not in ('admin','member') then raise exception 'Нет прав'; end if;
  update public.members set role = p_role where user_id = p_user and family_id = public.my_family() and role <> 'owner';
end $$;

create or replace function public.mark_edited() returns trigger language plpgsql set search_path = '' as
$$ begin new.edited_at := now(); return new; end $$;
drop trigger if exists posts_edited on public.posts;
create trigger posts_edited before update of body on public.posts for each row execute function public.mark_edited();

do $$ declare f text; begin
  foreach f in array array['my_family()','my_role()','create_family(text)','create_invite()','request_join(text)',
    'decide_request(uuid,boolean)','remove_member(uuid)','set_role(uuid,text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Права и RLS
do $$ declare t text; p record; begin
  foreach t in array array['families','members','invites','join_requests','posts','reactions','comments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    for p in select policyname from pg_policies where schemaname='public' and tablename=t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
  end loop;
end $$;
grant insert (body, media_path, media_type), update (body), delete on public.posts to authenticated;
grant insert (post_id, emoji), update (post_id, emoji), delete on public.reactions to authenticated;
grant insert (post_id, body), delete on public.comments to authenticated;

create policy p_sel on public.families for select to authenticated using (id = public.my_family());
create policy p_sel on public.members for select to authenticated using (user_id = (select auth.uid()) or family_id = public.my_family());
create policy p_sel on public.invites for select to authenticated using (family_id = public.my_family() and public.my_role() in ('owner','admin'));
create policy p_sel on public.join_requests for select to authenticated using
  (user_id = (select auth.uid()) or (family_id = public.my_family() and public.my_role() in ('owner','admin')));

create policy p_sel on public.posts for select to authenticated using (family_id = public.my_family());
create policy p_ins on public.posts for insert to authenticated with check (
  family_id = public.my_family() and author_id = (select auth.uid())
  and (media_path is null or media_path like family_id::text || '/' || author_id::text || '/%'));
create policy p_upd on public.posts for update to authenticated
  using (family_id = public.my_family() and author_id = (select auth.uid()))
  with check (family_id = public.my_family() and author_id = (select auth.uid()));
create policy p_del on public.posts for delete to authenticated
  using (family_id = public.my_family() and (author_id = (select auth.uid()) or public.my_role() = 'owner'));

-- Подзапрос к posts сам проходит через RLS: чужие посты не видны.
create policy p_sel on public.reactions for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
create policy p_ins on public.reactions for insert to authenticated with check (user_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));
create policy p_upd on public.reactions for update to authenticated using (user_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));
create policy p_del on public.reactions for delete to authenticated using (user_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));
create policy p_sel on public.comments for select to authenticated using (exists (select 1 from public.posts p where p.id = post_id));
create policy p_ins on public.comments for insert to authenticated with check (author_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));
create policy p_del on public.comments for delete to authenticated using (author_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));

-- Профили видны семье; админам — ещё и те, кто подал заявку.
drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_select_family" on public.profiles;
create policy "profiles_select_family" on public.profiles for select to authenticated using (
  id = (select auth.uid())
  or exists (select 1 from public.members m where m.user_id = profiles.id and m.family_id = public.my_family())
  or exists (select 1 from public.join_requests r where r.user_id = profiles.id and r.family_id = public.my_family() and public.my_role() in ('owner','admin'))
  -- авторы старых публикаций и комментариев после удаления из семьи
  or exists (select 1 from public.posts p where p.author_id = profiles.id)
  or exists (select 1 from public.comments c where c.author_id = profiles.id));
alter table public.profiles drop constraint if exists avatar_own_folder;
alter table public.profiles add constraint avatar_own_folder check (avatar_path is null or avatar_path like id::text || '/%');

-- Хранилище (приватное)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars','avatars',false,2097152, array['image/jpeg']),
  ('media','media',false,52428800, array['image/jpeg','video/mp4','video/quicktime','video/webm'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists nk_avatar_sel on storage.objects;
drop policy if exists nk_avatar_ins on storage.objects;
drop policy if exists nk_avatar_del on storage.objects;
drop policy if exists nk_media_sel on storage.objects;
drop policy if exists nk_media_ins on storage.objects;
drop policy if exists nk_media_del on storage.objects;
create policy nk_avatar_sel on storage.objects for select to authenticated using
  (bucket_id = 'avatars' and exists (select 1 from public.profiles p where p.id::text = (storage.foldername(objects.name))[1]));
create policy nk_avatar_ins on storage.objects for insert to authenticated with check
  (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy nk_avatar_del on storage.objects for delete to authenticated using
  (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy nk_media_sel on storage.objects for select to authenticated using
  (bucket_id = 'media' and (storage.foldername(name))[1] = public.my_family()::text);
create policy nk_media_ins on storage.objects for insert to authenticated with check
  (bucket_id = 'media' and (storage.foldername(name))[1] = public.my_family()::text and (storage.foldername(name))[2] = (select auth.uid())::text);
create policy nk_media_del on storage.objects for delete to authenticated using
  (bucket_id = 'media' and (storage.foldername(name))[1] = public.my_family()::text
   and ((storage.foldername(name))[2] = (select auth.uid())::text or public.my_role() = 'owner'));

-- Realtime
do $$ declare t text; begin
  foreach t in array array['posts','reactions','comments','members','join_requests'] loop
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
