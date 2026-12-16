create table if not exists public.dashboard_daily_visitors (
  visit_date date not null,
  visitor_id uuid not null,
  primary key (visit_date, visitor_id)
);

alter table public.dashboard_daily_visitors enable row level security;
revoke all on public.dashboard_daily_visitors from anon, authenticated;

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
