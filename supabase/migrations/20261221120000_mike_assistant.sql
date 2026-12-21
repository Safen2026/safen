-- Mike (AI assistant): kill switch, tester list and a separate daily limit.
-- app_settings stays readable by authenticated (existing policy) and writable
-- only by the service role; the new columns hold nothing sensitive.

alter table public.app_settings
  add column if not exists mike_mode text not null default 'off',
  add column if not exists mike_daily_limit integer not null default 40,
  add column if not exists mike_model text not null default 'claude-opus-5-5';

alter table public.app_settings
  add constraint app_settings_mike_mode_check check (mike_mode in ('off', 'testers', 'on')),
  add constraint app_settings_mike_daily_limit_check check (mike_daily_limit > 0),
  add constraint app_settings_mike_model_check check (mike_model in ('claude-opus-5-5', 'claude-haiku-5-5'));

create table if not exists public.mike_testers (
  user_id uuid primary key references public.profiles(id) on delete cascade
);
alter table public.mike_testers enable row level security;
revoke all on public.mike_testers from public, anon, authenticated;

create or replace function public.mike_access_for(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_user is null then false
    else coalesce((
      select case s.mike_mode
        when 'on' then true
        when 'testers' then exists (select 1 from public.mike_testers t where t.user_id = p_user)
        else false
      end
      from public.app_settings s limit 1
    ), false)
  end;
$$;

create or replace function public.mike_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mike_access_for(auth.uid());
$$;

-- Counts per function, from the start of today in Lagos. ai_calls_today is
-- left as it was for the deployed report checker.
create or replace function public.ai_calls_today_for(p_user uuid, p_function text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from public.ai_usage_log
   where user_id = p_user
     and function_name = p_function
     and created_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
$$;

-- Takes one of today's places for Mike. The per-user advisory lock makes the
-- count and the insert one step, so two requests at the limit cannot both pass.
create or replace function public.claim_mike_message(p_user uuid)
returns table (allowed boolean, remaining integer, usage_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer;
  v_model text;
  v_used  integer;
  v_id    uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('mike:' || p_user::text, 0));

  select s.mike_daily_limit, s.mike_model into v_limit, v_model from public.app_settings s limit 1;

  select count(*)::int into v_used from public.ai_usage_log l
   where l.user_id = p_user
     and l.function_name = 'mike-chat'
     and l.outcome <> 'unavailable'
     and l.created_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';

  if v_used >= v_limit then
    return query select false, 0, null::uuid;
    return;
  end if;

  insert into public.ai_usage_log (user_id, function_name, model, outcome)
  values (p_user, 'mike-chat', v_model, 'pending')
  returning id into v_id;

  return query select true, v_limit - v_used - 1, v_id;
end;
$$;

revoke execute on function public.mike_access_for(uuid)           from public, anon, authenticated;
revoke execute on function public.ai_calls_today_for(uuid, text)  from public, anon, authenticated;
revoke execute on function public.claim_mike_message(uuid)        from public, anon, authenticated;
revoke execute on function public.mike_access()                   from public, anon;
grant execute on function public.mike_access_for(uuid)          to service_role;
grant execute on function public.ai_calls_today_for(uuid, text) to service_role;
grant execute on function public.claim_mike_message(uuid)       to service_role;
grant execute on function public.mike_access()                  to authenticated;
