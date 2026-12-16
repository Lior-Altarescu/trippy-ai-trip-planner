-- Backend only. The trip client continues to use each user's own JWT.
create table public.place_cache (
  key text primary key check(length(key) between 1 and 2048),
  updated bigint not null,
  payload text not null check(octet_length(payload) between 1 and 10000000),
  bytes integer generated always as (octet_length(payload)) stored
);
create index place_cache_recent on public.place_cache(updated desc,key);
create table public.ai_spend (
  day date primary key,
  usd numeric(16,9) not null default 0 check(usd >= 0)
);
create table public.ai_pending (
  id uuid primary key default gen_random_uuid(),
  day date not null references public.ai_spend(day)
);
create index ai_pending_day on public.ai_pending(day);
alter table public.place_cache enable row level security;
alter table public.ai_spend enable row level security;
alter table public.ai_pending enable row level security;
revoke all on public.place_cache, public.ai_spend, public.ai_pending from public,anon,authenticated;
grant select,insert,update,delete on public.place_cache,public.ai_spend,public.ai_pending to service_role;

create function public.store_venues(p_key text,p_updated bigint,p_payload text)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(8314761);
  insert into public.place_cache(key,updated,payload) values(p_key,p_updated,p_payload)
    on conflict(key) do update set updated=excluded.updated,payload=excluded.payload
    where place_cache.updated < excluded.updated;
  delete from public.place_cache where key in (
    select key from (
      select key,updated,row_number() over w as n,sum(bytes) over w as used
      from public.place_cache window w as (order by updated desc,key)
    ) ranked where n>512 or used>100000000 or updated<extract(epoch from now()-interval '30 days')*1000
  );
end $$;

-- Reserve before dispatch. Row locking serializes admissions across all workers.
create function public.reserve_ai()
returns uuid language plpgsql security invoker set search_path='' as $$
declare d date := (now() at time zone 'UTC')::date; ticket uuid;
begin
  insert into public.ai_spend(day) values(d) on conflict do nothing;
  update public.ai_spend set usd=usd+0.12 where day=d and usd+0.12<=10;
  if not found then return null; end if;
  insert into public.ai_pending(day) values(d) returning id into ticket;
  delete from public.ai_pending where day<d-2;
  return ticket;
end $$;
create function public.settle_ai(p_id uuid,p_cost numeric)
returns void language plpgsql security invoker set search_path='' as $$
declare d date;
begin
  if p_cost is null or p_cost<0 then raise exception 'invalid cost'; end if;
  delete from public.ai_pending where id=p_id returning day into d;
  if found then
    update public.ai_spend set usd=usd-0.12+ceil(p_cost*1000000000)/1000000000 where day=d;
  end if;
end $$;
revoke execute on function public.store_venues(text,bigint,text),public.reserve_ai(),public.settle_ai(uuid,numeric) from public,anon,authenticated;
grant execute on function public.store_venues(text,bigint,text),public.reserve_ai(),public.settle_ai(uuid,numeric) to service_role;
