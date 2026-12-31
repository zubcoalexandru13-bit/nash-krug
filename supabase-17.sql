-- НАШ КРУГ: ответы на сообщения и реакции. Запускать после supabase-16.sql. Существующие данные не меняются.
alter table public.messages add column if not exists reply_to uuid references public.messages(id) on delete set null;
grant insert (reply_to) on public.messages to authenticated;

-- Отвечать можно только на сообщение из этой же переписки.
create or replace function private.check_reply() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reply_to is not null and not exists (
    select 1 from public.messages o where o.id = new.reply_to and o.family_id = new.family_id and (
      (new.recipient_id is null and o.recipient_id is null)
      or (o.sender_id = new.sender_id and o.recipient_id = new.recipient_id)
      or (o.sender_id = new.recipient_id and o.recipient_id = new.sender_id)))
  then raise exception 'Нельзя ответить на это сообщение'; end if;
  return new;
end $$;
drop trigger if exists messages_check_reply on public.messages;
create trigger messages_check_reply before insert on public.messages for each row execute function private.check_reply();

-- Одна реакция от человека на сообщение.
create table if not exists public.message_reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('❤️','😂','😮','😢','👍','🔥')),
  primary key (message_id, user_id)
);
alter table public.message_reactions enable row level security;
revoke all on public.message_reactions from anon, authenticated;
grant select on public.message_reactions to authenticated; -- изменения только через функцию ниже
drop policy if exists p_sel on public.message_reactions;
-- Видят только те, кто видит само сообщение.
create policy p_sel on public.message_reactions for select to authenticated using
  (exists (select 1 from public.messages m where m.id = message_reactions.message_id and m.deleted_at is null));

-- Поставить, сменить или убрать (p_emoji = null) СВОЮ реакцию.
create or replace function public.react_message(p_message uuid, p_emoji text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.messages m where m.id = p_message and m.deleted_at is null and m.family_id = public.my_family()
      and (m.recipient_id is null or auth.uid() in (m.sender_id, m.recipient_id)))
    then raise exception 'Нет доступа к сообщению'; end if;
  if p_emoji is null then
    delete from public.message_reactions where message_id = p_message and user_id = auth.uid();
  else
    insert into public.message_reactions(message_id, user_id, emoji) values (p_message, auth.uid(), p_emoji)
      on conflict (message_id, user_id) do update set emoji = excluded.emoji;
  end if;
end $$;
revoke execute on function public.react_message(uuid, text) from public, anon;
grant execute on function public.react_message(uuid, text) to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='message_reactions') then
    alter publication supabase_realtime add table public.message_reactions;
  end if;
end $$;
