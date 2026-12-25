-- НАШ КРУГ: счётчик места и автоочистка. Запускать после supabase-3.sql.
-- Альбом, капсулы времени и фото профилей НИКОГДА не удаляются.
create or replace function public.storage_used() returns bigint language sql stable security definer set search_path = '' as $$
  select case when public.my_family() is null then 0 else
    coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0)::bigint end $$;

-- Что пора удалить: видео старше 90 дней, фото и голосовые из чатов старше года.
-- Если занято 95% и больше: самые старые файлы чатов и ленты (старше 7 дней), пока не станет 80%.
create or replace function public.cleanup_list() returns table(bucket text, path text)
language sql stable security definer set search_path = '' as $$
  with f as (
    select 'chat' as b, m.media_path as p, m.media_type as t, m.created_at as at, false as feed
      from public.messages m where m.family_id = public.my_family() and m.media_path is not null
    union all
    select 'media', s.media_path, s.media_type, s.created_at, true
      from public.posts s where s.family_id = public.my_family() and s.media_path is not null
  ), g as (
    select f.b, f.p, min(f.at) as at, coalesce((max(o.metadata->>'size'))::bigint, 0) as size,
      bool_or((f.t = 'video' and f.at < now() - interval '90 days') or (not f.feed and f.at < now() - interval '365 days')) as old
    from f join storage.objects o on o.bucket_id = f.b and o.name = f.p
    where not exists (select 1 from public.memories a where a.media_path = f.p)
    group by f.b, f.p
  ), r as (
    select g.*, coalesce(sum(size) over (order by at, p rows between unbounded preceding and 1 preceding), 0) as before from g
  )
  select r.b, r.p from r
  where public.my_role() = 'owner' and (r.old or (
    public.storage_used() >= 950000000 and r.at < now() - interval '7 days' and r.before < public.storage_used() - 800000000))
  order by r.at limit 100 $$;

create or replace function public.is_cleanup(p_bucket text, p_path text) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.cleanup_list() c where c.bucket = p_bucket and c.path = p_path) $$;

-- Помечает сообщения и публикации, файлы которых уже удалены.
create or replace function public.cleanup_mark() returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.my_role(), '') <> 'owner' then return; end if;
  update public.messages m set media_path = null, media_type = null,
    body = case when m.body = '' then '🗑 Файл удалён для экономии места' else m.body end
  where m.family_id = public.my_family() and m.media_path is not null
    and not exists (select 1 from storage.objects o where o.bucket_id = 'chat' and o.name = m.media_path);
  update public.posts s set media_path = null, media_type = null,
    body = case when s.body = '' then '🗑 Файл удалён для экономии места' else s.body end
  where s.family_id = public.my_family() and s.media_path is not null
    and not exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = s.media_path);
end $$;

-- Автоочистка не должна ставить пометку «изменено».
create or replace function public.mark_edited() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.media_path is not distinct from old.media_path then new.edited_at := now(); end if;
  return new;
end $$;

do $$ declare f text; begin
  foreach f in array array['storage_used()','cleanup_list()','is_cleanup(text,text)','cleanup_mark()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Создатель может только УДАЛИТЬ такие файлы: чтение разрешено лишь внутри операции удаления.
drop policy if exists nk_clean_sel on storage.objects;
drop policy if exists nk_clean_del on storage.objects;
create policy nk_clean_sel on storage.objects for select to authenticated using (
  bucket_id in ('chat','media') and storage.allow_only_operation('storage.object.delete_many')
  and public.is_cleanup(bucket_id, name));
create policy nk_clean_del on storage.objects for delete to authenticated using (
  bucket_id in ('chat','media') and public.is_cleanup(bucket_id, name));
