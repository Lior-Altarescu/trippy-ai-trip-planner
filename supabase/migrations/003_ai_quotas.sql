create table public.ai_daily_calls (
  day date not null,
  subject text not null,
  calls integer not null check (calls between 1 and 50),
  primary key (day, subject)
);
alter table public.ai_daily_calls enable row level security;
revoke all on public.ai_daily_calls from public, anon, authenticated;
grant select,insert,update,delete on public.ai_daily_calls to service_role;

-- Count only admitted dispatches. The global budget and caller quota commit together.
create function public.reserve_ai_call(p_subject text)
returns text language plpgsql security invoker set search_path='' as $$
declare
  d date := (now() at time zone 'UTC')::date;
  cap integer;
  ticket uuid;
begin
  if p_subject ~ '^guest:[a-f0-9]{64}$' then cap := 20;
  elsif p_subject ~ '^account:[a-f0-9-]{36}$' then cap := 50;
  else raise exception 'Invalid quota subject'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_subject, 0));
  if exists(select 1 from public.ai_daily_calls where day=d and subject=p_subject and calls>=cap)
    then return 'quota'; end if;
  ticket := public.reserve_ai();
  if ticket is null then return 'budget'; end if;
  insert into public.ai_daily_calls(day,subject,calls) values(d,p_subject,1)
    on conflict(day,subject) do update set calls=public.ai_daily_calls.calls+1;
  delete from public.ai_daily_calls where day < d;
  return ticket::text;
end $$;
revoke execute on function public.reserve_ai_call(text) from public,anon,authenticated;
grant execute on function public.reserve_ai_call(text) to service_role;
