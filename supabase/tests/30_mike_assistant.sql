-- Mike assistant: settings, tester access and per-function AI limits.
begin;

select set_config('t.u1', (select id::text from public.profiles order by id limit 1), true);
select set_config('t.u2', (select id::text from public.profiles order by id offset 1 limit 1), true);
select set_config('t.u3', (select id::text from public.profiles order by id offset 2 limit 1), true);

delete from public.ai_usage_log
 where user_id in (current_setting('t.u1')::uuid, current_setting('t.u2')::uuid, current_setting('t.u3')::uuid);
delete from public.mike_testers;

-- defaults and access modes
do $$
declare u1 uuid := current_setting('t.u1')::uuid; u2 uuid := current_setting('t.u2')::uuid;
begin
  if (select mike_mode from public.app_settings) <> 'off' then raise exception 'default mike_mode must be off'; end if;
  if (select mike_daily_limit from public.app_settings) <> 40 then raise exception 'default limit must be 40'; end if;
  if (select mike_model from public.app_settings) <> 'claude-opus-5-5' then raise exception 'default model wrong'; end if;

  if public.mike_access_for(u1) or public.mike_access_for(u2) then
    raise exception 'mode off: nobody gets access';
  end if;

  insert into public.mike_testers (user_id) values (u1);
  if public.mike_access_for(u1) then raise exception 'mode off: a listed tester still gets no access'; end if;

  update public.app_settings set mike_mode = 'testers';
  if not public.mike_access_for(u1) then raise exception 'testers mode: listed user must get access'; end if;
  if public.mike_access_for(u2) then raise exception 'testers mode: unlisted user must not get access'; end if;
  if public.mike_access_for(null) then raise exception 'null user must not get access'; end if;

  update public.app_settings set mike_mode = 'on';
  if not (public.mike_access_for(u1) and public.mike_access_for(u2)) then
    raise exception 'on mode: everyone gets access';
  end if;

  begin update public.app_settings set mike_mode = 'maybe'; raise exception 'bad mode accepted';
  exception when check_violation then null; end;
  begin update public.app_settings set mike_model = 'gpt-4'; raise exception 'bad model accepted';
  exception when check_violation then null; end;
  begin update public.app_settings set mike_daily_limit = 0; raise exception 'zero limit accepted';
  exception when check_violation then null; end;
  update public.app_settings set mike_model = 'claude-haiku-5-5';
  update public.app_settings set mike_model = 'claude-opus-5-5';
  update public.app_settings set mike_mode = 'testers';
end $$;

-- mike_access() follows auth.uid()
select set_config('request.jwt.claims', json_build_object('sub', current_setting('t.u1'), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$
begin
  if not public.mike_access() then raise exception 'mike_access: listed tester must get true'; end if;
end $$;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('t.u2'), 'role', 'authenticated')::text, true);
do $$
begin
  if public.mike_access() then raise exception 'mike_access: unlisted user must get false'; end if;
end $$;

-- authenticated is locked out of the tester list, settings writes and server functions
do $$
declare n integer; u2 uuid := current_setting('t.u2')::uuid;
begin
  begin perform 1 from public.mike_testers; raise exception 'authenticated could select mike_testers';
  exception when insufficient_privilege then null; end;
  begin insert into public.mike_testers (user_id) values (u2); raise exception 'authenticated could insert mike_testers';
  exception when insufficient_privilege then null; end;

  update public.app_settings set mike_mode = 'on';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'authenticated updated app_settings'; end if;

  if has_function_privilege('authenticated', 'public.mike_access_for(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.ai_calls_today_for(uuid, text)', 'execute')
     or has_function_privilege('authenticated', 'public.claim_mike_message(uuid)', 'execute') then
    raise exception 'authenticated must not execute the service-only functions';
  end if;
  if has_function_privilege('anon', 'public.mike_access()', 'execute') then
    raise exception 'anon must not execute mike_access';
  end if;
  if not has_function_privilege('authenticated', 'public.mike_access()', 'execute') then
    raise exception 'authenticated must execute mike_access';
  end if;
end $$;
reset role;
do $$
begin
  if (select mike_mode from public.app_settings) <> 'testers' then raise exception 'mike_mode was changed by authenticated'; end if;
end $$;

-- claims against a limit of 2
do $$
declare u3 uuid := current_setting('t.u3')::uuid; r record; n integer; id1 uuid;
begin
  update public.app_settings set mike_daily_limit = 2;

  select * into r from public.claim_mike_message(u3);
  if not (r.allowed and r.remaining = 1 and r.usage_id is not null) then raise exception 'claim 1 wrong: %', r; end if;
  id1 := r.usage_id;
  select * into r from public.claim_mike_message(u3);
  if not (r.allowed and r.remaining = 0 and r.usage_id is not null) then raise exception 'claim 2 wrong: %', r; end if;
  select count(*) into n from public.ai_usage_log where user_id = u3 and function_name = 'mike-chat';
  if n <> 2 then raise exception 'expected 2 rows, got %', n; end if;

  select * into r from public.claim_mike_message(u3);
  if r.allowed or r.remaining <> 0 or r.usage_id is not null then raise exception 'claim 3 must be refused: %', r; end if;
  select count(*) into n from public.ai_usage_log where user_id = u3 and function_name = 'mike-chat';
  if n <> 2 then raise exception 'refused claim added a row (%)', n; end if;
  if (select outcome from public.ai_usage_log where id = id1) <> 'pending' then raise exception 'claim row must be pending'; end if;

  -- an unavailable claim stops counting
  update public.ai_usage_log set outcome = 'unavailable' where id = id1;
  select * into r from public.claim_mike_message(u3);
  if not (r.allowed and r.remaining = 0) then raise exception 'unavailable row must not count: %', r; end if;

  -- yesterday (Lagos) does not count
  delete from public.ai_usage_log where user_id = u3;
  insert into public.ai_usage_log (user_id, function_name, model, outcome, created_at)
  select u3, 'mike-chat', 'm', 'ok',
         date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos' - interval '1 minute'
  from generate_series(1, 5);
  select * into r from public.claim_mike_message(u3);
  if not (r.allowed and r.remaining = 1) then raise exception 'rows before Lagos midnight must not count: %', r; end if;

  -- per-function counts stay separate
  if public.ai_calls_today_for(u3, 'mike-chat') <> 1 then raise exception 'mike-chat count wrong'; end if;
  insert into public.ai_usage_log (user_id, function_name, model, outcome) values (u3, 'check-report-quality', 'm', 'ok');
  if public.ai_calls_today_for(u3, 'check-report-quality') <> 1 then raise exception 'checker count wrong'; end if;
  insert into public.ai_usage_log (user_id, function_name, model, outcome) values (u3, 'mike-chat', 'm', 'ok');
  if public.ai_calls_today_for(u3, 'check-report-quality') <> 1 then
    raise exception 'a mike-chat row changed the checker count';
  end if;
  if public.ai_calls_today(u3) is null then raise exception 'ai_calls_today must still exist'; end if;
end $$;

rollback;
