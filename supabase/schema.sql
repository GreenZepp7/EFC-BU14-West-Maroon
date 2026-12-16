create type public.beta_role as enum ('parent', 'coach', 'player');

create table public.beta_members (
  user_id uuid primary key references auth.users (id) on delete restrict,
  email text,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  role public.beta_role not null,
  active boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.beta_members (user_id, email, display_name, role, active)
  values (
    new.id,
    new.email,
    left(coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Google user'
    ), 80),
    'parent'::public.beta_role,
    false
  )
  on conflict (user_id) do update
  set email = excluded.email, display_name = excluded.display_name;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert or update of email, raw_user_meta_data on auth.users
  for each row execute function public.handle_new_auth_user();

insert into public.beta_members (user_id, email, display_name, role, active)
select
  id,
  email,
  left(coalesce(
    nullif(btrim(raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(email, ''), '@', 1), ''),
    'Google user'
  ), 80),
  'parent'::public.beta_role,
  false
from auth.users
on conflict (user_id) do update
set email = excluded.email, display_name = excluded.display_name;

create table public.beta_messages (
  id bigint generated always as identity primary key,
  sender_id uuid not null references public.beta_members (user_id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index beta_messages_created_at_idx on public.beta_messages (created_at);

create table public.beta_message_likes (
  message_id bigint not null references public.beta_messages (id) on delete cascade,
  user_id uuid not null references public.beta_members (user_id) on delete cascade,
  emoji text not null default '❤️'
    constraint beta_message_likes_emoji_check check (emoji in ('👍', '❤️', '😂', '😮', '😢', '🙏')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table public.beta_push_subscriptions (
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, endpoint)
);

create table public.ai_assistant_users (
  client_id uuid primary key,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  request_count integer not null default 1 check (request_count >= 1)
);

create table public.dashboard_daily_visitors (
  visit_date date not null,
  visitor_id uuid not null,
  primary key (visit_date, visitor_id)
);

create table public.game_teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 3 and 24),
  invite_code text not null unique,
  captain_id uuid not null references public.beta_members (user_id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.game_team_members (
  team_id uuid not null references public.game_teams (id) on delete cascade,
  user_id uuid not null unique references public.beta_members (user_id) on delete cascade,
  slot smallint not null check (slot between 0 and 4),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id),
  unique (team_id, slot)
);

create table public.game_matches (
  id uuid primary key default gen_random_uuid(),
  team_a uuid not null references public.game_teams (id) on delete cascade,
  team_b uuid references public.game_teams (id) on delete cascade,
  status text not null check (status in ('open', 'active', 'finished')),
  turn_index integer not null default 0 check (turn_index >= 0),
  score_a smallint not null default 0 check (score_a >= 0),
  score_b smallint not null default 0 check (score_b >= 0),
  state jsonb,
  last_event text not null default 'Challenge created',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (team_b is null or team_a <> team_b)
);

create index game_matches_open_created_idx
  on public.game_matches (created_at desc) where status = 'open';
create index game_matches_team_a_updated_idx
  on public.game_matches (team_a, updated_at desc);
create index game_matches_team_b_updated_idx
  on public.game_matches (team_b, updated_at desc);

create or replace function public.is_beta_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.beta_members
    where user_id = auth.uid() and active
  );
$$;

create or replace function public.is_beta_coach()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.beta_members
    where user_id = auth.uid() and active and role = 'coach'
  );
$$;

revoke all on function public.is_beta_member() from public, anon;
revoke all on function public.is_beta_coach() from public, anon;
grant execute on function public.is_beta_member() to authenticated;
grant execute on function public.is_beta_coach() to authenticated;

create or replace function public.record_ai_assistant_user(p_client_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.ai_assistant_users (client_id)
  values (p_client_id)
  on conflict (client_id) do update
  set
    last_seen_at = now(),
    request_count = public.ai_assistant_users.request_count + 1;
$$;

revoke all on function public.record_ai_assistant_user(uuid) from public, anon, authenticated;
grant execute on function public.record_ai_assistant_user(uuid) to service_role;

create or replace function public.record_dashboard_visit(p_visitor_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.dashboard_daily_visitors (visit_date, visitor_id)
  values ((timezone('America/Los_Angeles', now()))::date, p_visitor_id)
  on conflict (visit_date, visitor_id) do nothing;
$$;

revoke all on function public.record_dashboard_visit(uuid) from public, anon, authenticated;
grant execute on function public.record_dashboard_visit(uuid) to service_role;

create or replace function public.get_dashboard_daily_visitors(p_days integer default 30)
returns table(day date, distinct_users bigint)
language sql
security definer
set search_path = ''
as $$
  with bounds as (
    select
      (timezone('America/Los_Angeles', now()))::date as today,
      greatest(1, least(coalesce(p_days, 30), 90)) as days,
      (select min(visit_date) from public.dashboard_daily_visitors) as first_visit
  ), day_range as (
    select generate_series(
      greatest(bounds.today - (bounds.days - 1), bounds.first_visit),
      bounds.today,
      interval '1 day'
    )::date as day
    from bounds
    where bounds.first_visit is not null
  )
  select day_range.day, count(visitors.visitor_id)::bigint
  from day_range
  left join public.dashboard_daily_visitors as visitors
    on visitors.visit_date = day_range.day
  group by day_range.day
  order by day_range.day desc;
$$;

revoke all on function public.get_dashboard_daily_visitors(integer) from public, anon, authenticated;
grant execute on function public.get_dashboard_daily_visitors(integer) to service_role;

alter table public.beta_members enable row level security;
alter table public.beta_messages enable row level security;
alter table public.beta_message_likes enable row level security;
alter table public.beta_push_subscriptions enable row level security;
alter table public.ai_assistant_users enable row level security;
alter table public.dashboard_daily_visitors enable row level security;
alter table public.game_teams enable row level security;
alter table public.game_team_members enable row level security;
alter table public.game_matches enable row level security;

create policy "Approved members can view member names"
  on public.beta_members for select to authenticated
  using (user_id = auth.uid() or public.is_beta_member());

create policy "Approved members can view messages"
  on public.beta_messages for select to authenticated
  using (public.is_beta_member());

create policy "Approved members can send messages as themselves"
  on public.beta_messages for insert to authenticated
  with check (public.is_beta_member() and sender_id = auth.uid());

create policy "Message owners and coaches can delete messages"
  on public.beta_messages for delete to authenticated
  using (public.is_beta_coach() or (public.is_beta_member() and sender_id = auth.uid()));

create policy "Members can edit their own messages"
  on public.beta_messages for update to authenticated
  using (public.is_beta_member() and sender_id = auth.uid())
  with check (public.is_beta_member() and sender_id = auth.uid());

create policy "Approved members can view message likes"
  on public.beta_message_likes for select to authenticated
  using (public.is_beta_member());

create policy "Members can like messages as themselves"
  on public.beta_message_likes for insert to authenticated
  with check (public.is_beta_member() and user_id = auth.uid());

create policy "Members can remove their own message likes"
  on public.beta_message_likes for delete to authenticated
  using (public.is_beta_member() and user_id = auth.uid());

create policy "Members can change their own message reactions"
  on public.beta_message_likes for update to authenticated
  using (public.is_beta_member() and user_id = auth.uid())
  with check (public.is_beta_member() and user_id = auth.uid());

create policy "Members can view their push subscriptions"
  on public.beta_push_subscriptions for select to authenticated
  using (user_id = auth.uid() and public.is_beta_member());

create policy "Members can add their push subscriptions"
  on public.beta_push_subscriptions for insert to authenticated
  with check (user_id = auth.uid() and public.is_beta_member());

create policy "Members can update their push subscriptions"
  on public.beta_push_subscriptions for update to authenticated
  using (user_id = auth.uid() and public.is_beta_member())
  with check (user_id = auth.uid() and public.is_beta_member());

create policy "Members can remove their push subscriptions"
  on public.beta_push_subscriptions for delete to authenticated
  using (user_id = auth.uid() and public.is_beta_member());

revoke all on public.beta_members, public.beta_messages, public.beta_message_likes from anon, authenticated;
revoke all on public.beta_push_subscriptions from anon, authenticated;
revoke all on public.game_teams, public.game_team_members, public.game_matches from anon, authenticated;
grant select (user_id, display_name, role, active, created_at) on public.beta_members to authenticated;
grant select, insert, delete on public.beta_messages to authenticated;
grant update (body) on public.beta_messages to authenticated;
grant select, insert, delete on public.beta_message_likes to authenticated;
grant update (emoji) on public.beta_message_likes to authenticated;
grant select, insert, update, delete on public.beta_push_subscriptions to authenticated;
grant usage, select on sequence public.beta_messages_id_seq to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'beta_messages'
  ) then
    alter publication supabase_realtime add table public.beta_messages;
  end if;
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
