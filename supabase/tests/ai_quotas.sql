begin;
do $$
declare
  who text; cap integer; result text;
begin
  if has_function_privilege('authenticated','public.reserve_ai_call(text)','execute')
     or has_function_privilege('anon','public.reserve_ai_call(text)','execute')
     or has_table_privilege('authenticated','public.ai_daily_calls','select')
    then raise exception 'public quota permissions'; end if;
  foreach cap in array array[20,50] loop
    who := case when cap=20 then 'guest:'||md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text)
                else 'account:'||gen_random_uuid()::text end;
    for i in 1..cap loop
      result := public.reserve_ai_call(who);
      perform public.settle_ai(result::uuid,0);
    end loop;
    if public.reserve_ai_call(who) is distinct from 'quota' then raise exception 'over quota'; end if;
  end loop;
end $$;
rollback;
