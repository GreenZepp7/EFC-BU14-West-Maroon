create table if not exists public.ai_assistant_users (
  client_id uuid primary key,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  request_count integer not null default 1 check (request_count >= 1)
);

alter table public.ai_assistant_users enable row level security;

revoke all on public.ai_assistant_users from anon, authenticated;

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
