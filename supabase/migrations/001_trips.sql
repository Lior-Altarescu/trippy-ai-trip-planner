create table public.trips (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 brief jsonb not null,
 plan jsonb not null
);
create index trips_owner_created on public.trips(user_id, created_at desc);
alter table public.trips enable row level security;
revoke all on public.trips from public, anon, authenticated;
grant select, delete, insert(brief,plan), update(brief,plan) on public.trips to authenticated;
create policy own_trips on public.trips for all to authenticated
 using (user_id = (select auth.uid()))
 with check (user_id = (select auth.uid()));
