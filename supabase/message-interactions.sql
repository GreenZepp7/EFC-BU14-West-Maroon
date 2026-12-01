create table if not exists public.beta_message_likes (
  message_id bigint not null references public.beta_messages (id) on delete cascade,
  user_id uuid not null references public.beta_members (user_id) on delete cascade,
  emoji text not null default '❤️'
    constraint beta_message_likes_emoji_check check (emoji in ('👍', '❤️', '😂', '😮', '😢', '🙏')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

alter table public.beta_message_likes
  add column if not exists emoji text not null default '❤️';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'beta_message_likes_emoji_check'
      and conrelid = 'public.beta_message_likes'::regclass
  ) then
    alter table public.beta_message_likes
      add constraint beta_message_likes_emoji_check
      check (emoji in ('👍', '❤️', '😂', '😮', '😢', '🙏'));
  end if;
end
$$;

alter table public.beta_message_likes enable row level security;

drop policy if exists "Coaches can remove messages" on public.beta_messages;
drop policy if exists "Members can remove their own messages and coaches can remove any" on public.beta_messages;
drop policy if exists "Members can remove their own messages and coaches can remove an" on public.beta_messages;
drop policy if exists "Message owners and coaches can delete messages" on public.beta_messages;
create policy "Message owners and coaches can delete messages"
  on public.beta_messages for delete to authenticated
  using (public.is_beta_coach() or (public.is_beta_member() and sender_id = auth.uid()));

drop policy if exists "Members can edit their own messages" on public.beta_messages;
create policy "Members can edit their own messages"
  on public.beta_messages for update to authenticated
  using (public.is_beta_member() and sender_id = auth.uid())
  with check (public.is_beta_member() and sender_id = auth.uid());

drop policy if exists "Approved members can view message likes" on public.beta_message_likes;
create policy "Approved members can view message likes"
  on public.beta_message_likes for select to authenticated
  using (public.is_beta_member());

drop policy if exists "Members can like messages as themselves" on public.beta_message_likes;
create policy "Members can like messages as themselves"
  on public.beta_message_likes for insert to authenticated
  with check (public.is_beta_member() and user_id = auth.uid());

drop policy if exists "Members can remove their own message likes" on public.beta_message_likes;
create policy "Members can remove their own message likes"
  on public.beta_message_likes for delete to authenticated
  using (public.is_beta_member() and user_id = auth.uid());

drop policy if exists "Members can change their own message reactions" on public.beta_message_likes;
create policy "Members can change their own message reactions"
  on public.beta_message_likes for update to authenticated
  using (public.is_beta_member() and user_id = auth.uid())
  with check (public.is_beta_member() and user_id = auth.uid());

revoke all on public.beta_message_likes from anon, authenticated;
grant select, insert, delete on public.beta_message_likes to authenticated;
grant update (emoji) on public.beta_message_likes to authenticated;
grant update (body) on public.beta_messages to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'beta_message_likes'
  ) then
    alter publication supabase_realtime add table public.beta_message_likes;
  end if;
end
$$;
