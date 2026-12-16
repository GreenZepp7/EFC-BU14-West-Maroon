create table if not exists public.game_teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 3 and 24),
  invite_code text not null unique,
  captain_id uuid not null references public.beta_members (user_id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.game_team_members (
  team_id uuid not null references public.game_teams (id) on delete cascade,
  user_id uuid not null unique references public.beta_members (user_id) on delete cascade,
  slot smallint not null check (slot between 0 and 4),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id),
  unique (team_id, slot)
);

create table if not exists public.game_matches (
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

create index if not exists game_matches_open_created_idx
  on public.game_matches (created_at desc) where status = 'open';
create index if not exists game_matches_team_a_updated_idx
  on public.game_matches (team_a, updated_at desc);
create index if not exists game_matches_team_b_updated_idx
  on public.game_matches (team_b, updated_at desc);

alter table public.game_teams enable row level security;
alter table public.game_team_members enable row level security;
alter table public.game_matches enable row level security;

revoke all on public.game_teams, public.game_team_members, public.game_matches from anon, authenticated;
