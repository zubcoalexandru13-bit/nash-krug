-- НАШ КРУГ, этап 1. Supabase → SQL Editor → Run. Можно запускать повторно.
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  first_name  text not null default '' check (char_length(first_name) <= 50),
  last_name   text not null default '' check (char_length(last_name) <= 50),
  bio         text not null default '' check (char_length(bio) <= 500),
  birth_date  date,
  avatar_path text,
  created_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Пока каждый видит только себя; доступ для семьи появится на этапе 2.
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (first_name, last_name, bio, birth_date, avatar_path) on public.profiles to authenticated;

-- Профиль создаётся автоматически при регистрации.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, first_name, last_name)
  values (new.id,
          left(coalesce(new.raw_user_meta_data ->> 'first_name', ''), 50),
          left(coalesce(new.raw_user_meta_data ->> 'last_name', ''), 50))
  on conflict (id) do nothing;
  return new;
end $$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Для тех, кто зарегистрировался до запуска скрипта.
insert into public.profiles (id, first_name, last_name)
select id,
       left(coalesce(raw_user_meta_data ->> 'first_name', ''), 50),
       left(coalesce(raw_user_meta_data ->> 'last_name', ''), 50)
from auth.users on conflict (id) do nothing;
