-- Other users' reports in the feed: they appear at once as unverified, upgrade
-- with more reporters, and never expose text, media, exact pins or who filed.
begin;

-- Isolation: the assertions below count rows near Ikeja, so start from no
-- clusters at all. Everything is rolled back at the end.
update public.app_settings set quality_gate_mode = 'advisory';
delete from public.reports;
delete from public.incident_clusters;

-- A is the viewer; B..F are other reporters.
do $$
declare
  u uuid;
begin
  foreach u in array array[
    '00000000-0000-4000-a000-00000000000a',
    '00000000-0000-4000-a000-00000000000b',
    '00000000-0000-4000-a000-00000000000c',
    '00000000-0000-4000-a000-00000000000d',
    '00000000-0000-4000-a000-00000000000e',
    '00000000-0000-4000-a000-00000000000f']::uuid[]
  loop
    insert into auth.users (id, email) values (u, u::text || '@community.test');
    insert into public.profiles (id, full_name) values (u, 'Community ' || u::text)
      on conflict (id) do nothing;
  end loop;
end $$;

-- B files one security report near Ikeja.
insert into public.reports (user_id, category, description, address, status, latitude, longitude)
values ('00000000-0000-4000-a000-00000000000b', 'security',
        'SECRETDESC two men robbing people at the junction near the market',
        'SECRETADDR 12 Allen Avenue', 'open', 6.6040, 3.3515);

select set_config('t.ikeja', (select cluster_id::text from public.reports
  where description like 'SECRETDESC%'), true);

-- Expected opaque per-viewer ids (computed as postgres, which can read the
-- server-only key; clients cannot).
create function pg_temp.cid(p_cluster uuid, p_viewer uuid) returns uuid
language sql as $f$
  select substr(encode(extensions.hmac(
           p_cluster::text || ':' || p_viewer::text,
           (select community_id_key from public.feed_secrets), 'sha256'), 'hex'), 1, 32)::uuid
$f$;
select set_config('t.ikeja_a', pg_temp.cid(current_setting('t.ikeja')::uuid,
  '00000000-0000-4000-a000-00000000000a')::text, true);
select set_config('t.ikeja_b', pg_temp.cid(current_setting('t.ikeja')::uuid,
  '00000000-0000-4000-a000-00000000000b')::text, true);

-- single report from another user appears unverified
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n integer; r public.feed_row;
begin
  select count(*) into n from public.get_area_community_items(6.6018, 3.3515, 10, null);
  if n <> 1 then raise exception 'single report: expected 1 community row, got %', n; end if;

  select * into r from public.get_area_community_items(6.6018, 3.3515, 10, null);
  if r.id is distinct from current_setting('t.ikeja_a')::uuid then
    raise exception 'single report: wrong cluster returned';
  end if;
  if r.source_label is distinct from 'Unverified · 1 report' then
    raise exception 'single report: source_label was %', r.source_label;
  end if;
  if r.severity is distinct from 'info' then
    raise exception 'single report: severity was %', r.severity;
  end if;
  if r.headline is distinct from 'Security incident reported nearby' then
    raise exception 'single report: headline was %', r.headline;
  end if;
  if r.summary is distinct from 'Reported by a Safen user under 1 km from you' then
    raise exception 'single report: summary was %', r.summary;
  end if;
  if r.kind is distinct from 'community' then
    raise exception 'single report: kind was %', r.kind;
  end if;
  -- occurred_at is minute-truncated.
  if extract(second from r.occurred_at) <> 0 then
    raise exception 'occurred_at must have zero seconds, got %', r.occurred_at;
  end if;
end $$;
reset role;

-- The viewer's own joining report must not move the card time. Age B's
-- report by 10 minutes so a bump to now() would be visible at minute grain.
update public.reports set created_at = now() - interval '10 minutes'
 where description like 'SECRETDESC two men%';
select set_config('t.b_minute', (select date_trunc('minute', created_at)::text
  from public.reports where description like 'SECRETDESC two men%'), true);

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare r public.feed_row;
begin
  select * into r from public.get_area_community_items(6.6018, 3.3515, 10, null)
   where id = current_setting('t.ikeja_a')::uuid;
  if r.occurred_at is distinct from current_setting('t.b_minute')::timestamptz then
    raise exception 'own join: before joining, occurred_at was % not %',
      r.occurred_at, current_setting('t.b_minute');
  end if;
  -- Boundary probe: from here cell 6.60 reads "under 1 km", cell 6.61
  -- would read "about 2 km".
  select * into r from public.get_area_community_items(6.5918, 3.3500, 10, null)
   where id = current_setting('t.ikeja_a')::uuid;
  if r.summary is distinct from 'Reported by a Safen user under 1 km from you' then
    raise exception 'own join: baseline summary from the boundary probe was %', r.summary;
  end if;
end $$;
reset role;

-- The score must not leak the exact report time: it is recomputable from the
-- minute-truncated occurred_at alone. Mirrors the RPC's formula; the snapped
-- qualifying centroid is (6.60, 3.35).
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare r public.feed_row; expected double precision;
begin
  select * into r from public.get_area_community_items(6.6018, 3.3515, 10, null)
   where id = current_setting('t.ikeja_a')::uuid;
  expected := public.feed_severity_weight(r.severity)
    * public.feed_recency_decay(r.occurred_at)
    * public.feed_distance_weight(public.haversine_meters(6.6018, 3.3515, 6.60, 3.35));
  if abs(r.score - expected) > 1e-12 then
    raise exception 'score leaks sub-minute time: got %, expected % from occurred_at %',
      r.score, expected, r.occurred_at;
  end if;
end $$;
reset role;

-- A files their own same-category report close enough to join the cluster.
insert into public.reports (user_id, category, description, status, latitude, longitude)
values ('00000000-0000-4000-a000-00000000000a', 'security',
        'SECRETDESC viewer own join', 'open', 6.6076, 3.3515);
do $$
begin
  if (select cluster_id from public.reports where description = 'SECRETDESC viewer own join')
     is distinct from current_setting('t.ikeja')::uuid then
    raise exception 'own join: setup failed, the viewer report did not join the cluster';
  end if;
end $$;

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare r public.feed_row;
begin
  select * into r from public.get_area_community_items(6.6018, 3.3515, 10, null)
   where id = current_setting('t.ikeja_a')::uuid;
  if r.occurred_at is distinct from current_setting('t.b_minute')::timestamptz then
    raise exception 'own join: viewer''s own report moved occurred_at to % (expected %)',
      r.occurred_at, current_setting('t.b_minute');
  end if;
  if r.source_label is distinct from 'Unverified · 1 report' then
    raise exception 'own join: badge was %', r.source_label;
  end if;

  -- Centroid oracle: the viewer's own report ~400 m away must not move the
  -- snapped cell (the raw cluster centroid now snaps to 6.61).
  select * into r from public.get_area_community_items(6.5918, 3.3500, 10, null)
   where id = current_setting('t.ikeja_a')::uuid;
  if r.summary is distinct from 'Reported by a Safen user under 1 km from you' then
    raise exception 'own join: the viewer''s own report moved the centroid; summary was %', r.summary;
  end if;

  -- Cluster-id oracle: the viewer can read cluster_id on their own report,
  -- and it must not match the id of any card they see.
  if not exists (select 1 from public.reports mine
                  where mine.user_id = '00000000-0000-4000-a000-00000000000a'
                    and mine.cluster_id is not null) then
    raise exception 'own join: viewer could not read their own cluster_id (test is vacuous)';
  end if;
  if exists (
    select 1 from public.reports mine
     where mine.user_id = '00000000-0000-4000-a000-00000000000a'
       and mine.cluster_id in (
         select c.id from public.get_area_community_items(6.6018, 3.3515, 50, null) c)
  ) then
    raise exception 'own join: a card id equals the viewer''s own reports.cluster_id';
  end if;
end $$;
reset role;

-- Remove the viewer's report so the reporter counts below stay as designed.
delete from public.reports where description = 'SECRETDESC viewer own join';

-- A rejected report joining ~400 m away must not change what A sees either.
insert into public.reports (user_id, category, description, status, latitude, longitude)
values ('00000000-0000-4000-a000-00000000000d', 'security',
        'SECRETDESC rejected join', 'open', 6.6076, 3.3515);
update public.reports set verification_status = 'rejected'
 where description = 'SECRETDESC rejected join';
do $$
begin
  if (select cluster_id from public.reports where description = 'SECRETDESC rejected join')
     is distinct from current_setting('t.ikeja')::uuid then
    raise exception 'rejected join: setup failed, the report did not join the cluster';
  end if;
end $$;

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare r public.feed_row;
begin
  select * into r from public.get_area_community_items(6.5918, 3.3500, 10, null)
   where id = current_setting('t.ikeja_a')::uuid;
  if r.summary is distinct from 'Reported by a Safen user under 1 km from you' then
    raise exception 'rejected join: a rejected report moved the centroid; summary was %', r.summary;
  end if;
  if r.source_label is distinct from 'Unverified · 1 report' then
    raise exception 'rejected join: badge was %', r.source_label;
  end if;
  if r.occurred_at is distinct from current_setting('t.b_minute')::timestamptz then
    raise exception 'rejected join: occurred_at moved to %', r.occurred_at;
  end if;
end $$;
reset role;
delete from public.reports where description = 'SECRETDESC rejected join';

-- own report does not appear to its author
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000b","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n integer;
begin
  select count(*) into n from public.get_area_community_items(6.6018, 3.3515, 10, null)
   where id = current_setting('t.ikeja_b')::uuid or category = 'security';
  if n <> 0 then raise exception 'own report: author saw their own report, % rows', n; end if;
end $$;
reset role;

-- rejected reports do not count
update public.reports set verification_status = 'rejected'
 where cluster_id = current_setting('t.ikeja')::uuid;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare n integer;
begin
  select count(*) into n from public.get_area_community_items(6.6018, 3.3515, 10, null);
  if n <> 0 then raise exception 'rejected: expected 0 rows, got %', n; end if;
end $$;
reset role;
update public.reports set verification_status = 'pending'
 where cluster_id = current_setting('t.ikeja')::uuid;

-- badge upgrades with more reporters: C joins (within the 500 m dupe radius).
insert into public.reports (user_id, category, description, status, latitude, longitude)
values ('00000000-0000-4000-a000-00000000000c', 'security',
        'SECRETDESC robbery at the junction', 'open', 6.6020, 3.3517);

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare r public.feed_row;
begin
  select * into r from public.get_area_community_items(6.6018, 3.3515, 10, null)
   where id = current_setting('t.ikeja_a')::uuid;
  if r.source_label is distinct from 'Unverified · 2 reports' then
    raise exception 'two reporters: source_label was %', r.source_label;
  end if;
  if r.severity is distinct from 'caution' then
    raise exception 'two reporters: severity was %', r.severity;
  end if;
  if r.summary is distinct from 'Reported by 2 Safen users under 1 km from you' then
    raise exception 'two reporters: summary was %', r.summary;
  end if;
end $$;
reset role;

insert into public.reports (user_id, category, description, status, latitude, longitude)
values
  ('00000000-0000-4000-a000-00000000000d', 'security', 'SECRETDESC d', 'open', 6.6019, 3.3516),
  ('00000000-0000-4000-a000-00000000000e', 'security', 'SECRETDESC e', 'open', 6.6017, 3.3514),
  ('00000000-0000-4000-a000-00000000000f', 'security', 'SECRETDESC f', 'open', 6.6016, 3.3513);

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare r public.feed_row;
begin
  select * into r from public.get_area_community_items(6.6018, 3.3515, 10, null)
   where id = current_setting('t.ikeja_a')::uuid;
  if r.source_label is distinct from 'Confirmed by 5 reports' then
    raise exception 'five reporters: source_label was %', r.source_label;
  end if;
  if r.severity is distinct from 'warning' then
    raise exception 'five reporters: severity was %', r.severity;
  end if;
end $$;
reset role;

-- The author's own report never counts toward the number they see.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000b","role":"authenticated"}', true);
set local role authenticated;
do $$
declare r public.feed_row;
begin
  select * into r from public.get_area_community_items(6.6018, 3.3515, 10, null)
   where category = 'security';
  if r.source_label is distinct from 'Unverified · 4 reports' then
    raise exception 'author view: expected 4 other reporters, got %', r.source_label;
  end if;
  -- A second viewer sees a different id for the same cluster, and neither
  -- equals the cluster uuid.
  if r.id is distinct from current_setting('t.ikeja_b')::uuid then
    raise exception 'author view: id was not B''s per-viewer id';
  end if;
  if r.id = current_setting('t.ikeja_a')::uuid
     or r.id = current_setting('t.ikeja')::uuid then
    raise exception 'author view: id is shared across viewers or equals the cluster uuid';
  end if;
end $$;
reset role;

-- probing cannot resolve below the grid cell: two clusters ~311 m apart in
-- the 6.60 / 3.37 cell. Unsnapped, this probe would label one "under 1 km"
-- and the other "about 1 km".
insert into public.reports (user_id, category, description, status, latitude, longitude)
values
  ('00000000-0000-4000-a000-00000000000b', 'medical', 'SECRETDESC grid one', 'open', 6.5960, 3.3700),
  ('00000000-0000-4000-a000-00000000000c', 'fire',    'SECRETDESC grid two', 'open', 6.5988, 3.3700);

-- out of radius (~30 km north) and too old (4 days).
insert into public.reports (user_id, category, description, status, latitude, longitude)
values
  ('00000000-0000-4000-a000-00000000000b', 'security', 'SECRETDESC far', 'open', 6.8718, 3.3515),
  ('00000000-0000-4000-a000-00000000000c', 'security', 'SECRETDESC old', 'open', 6.5500, 3.3515);

select set_config('t.far', (select cluster_id::text from public.reports
  where description = 'SECRETDESC far'), true);
select set_config('t.old', (select cluster_id::text from public.reports
  where description = 'SECRETDESC old'), true);
select set_config('t.far_a', pg_temp.cid(current_setting('t.far')::uuid,
  '00000000-0000-4000-a000-00000000000a')::text, true);
select set_config('t.old_a', pg_temp.cid(current_setting('t.old')::uuid,
  '00000000-0000-4000-a000-00000000000a')::text, true);
-- The only qualifying report is 4 days old. A rejected report (D) and the
-- viewer's own report (A) then join it now, which bumps the cluster's
-- last_reported_at; neither may pull it back into the 3-day window.
update public.reports set created_at = now() - interval '4 days'
 where description = 'SECRETDESC old';
insert into public.reports (user_id, category, description, status, latitude, longitude)
values
  ('00000000-0000-4000-a000-00000000000d', 'security', 'SECRETDESC old rejected', 'open', 6.5501, 3.3516),
  ('00000000-0000-4000-a000-00000000000a', 'security', 'SECRETDESC old own',      'open', 6.5502, 3.3514);
update public.reports set verification_status = 'rejected'
 where description = 'SECRETDESC old rejected';
do $$
begin
  if (select count(*) from public.reports
       where cluster_id = current_setting('t.old')::uuid) <> 3 then
    raise exception 'old cluster: setup failed, the recent reports did not join it';
  end if;
  if (select last_reported_at from public.incident_clusters
       where id = current_setting('t.old')::uuid) < now() - interval '1 hour' then
    raise exception 'old cluster: setup failed, last_reported_at was not bumped';
  end if;
end $$;

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-00000000000a","role":"authenticated"}', true);
set local role authenticated;
do $$
declare s1 text; s2 text; n integer; denied boolean := false;
begin
  select summary into s1 from public.get_area_community_items(6.5875, 3.3700, 50, null)
   where category = 'medical';
  select summary into s2 from public.get_area_community_items(6.5875, 3.3700, 50, null)
   where category = 'fire';
  if s1 is null or s2 is null then
    raise exception 'grid: both clusters must be returned (got % / %)', s1, s2;
  end if;
  if s1 is distinct from s2 then
    raise exception 'grid: probe resolved below the cell: "%" vs "%"', s1, s2;
  end if;

  -- out of radius / too old excluded
  select count(*) into n from public.get_area_community_items(6.6018, 3.3515, 50, null)
   where id in (current_setting('t.far_a')::uuid, current_setting('t.old_a')::uuid);
  if n <> 0 then raise exception 'far/old: % excluded clusters leaked', n; end if;

  -- no report text, media or coordinates leak
  if exists (
    select 1 from public.get_area_community_items(6.6018, 3.3515, 50, null) r
     where r.lat is not null or r.lng is not null or r.deep_link is not null
        or r.advice is not null or r.state_code is not null or r.lga_code is not null
        or concat_ws(' ', r.headline, r.summary, r.source_label) like '%SECRET%'
  ) then
    raise exception 'leak: a community row carries coordinates, a link or report text';
  end if;
  select count(*) into n from public.get_area_community_items(6.6018, 3.3515, 50, null);
  if n < 3 then raise exception 'leak check ran over too few rows (%)', n; end if;

  -- clusters table is not readable by authenticated
  begin
    perform 1 from public.incident_clusters limit 1;
  exception when insufficient_privilege then
    denied := true;
  end;
  if not denied then
    raise exception 'authenticated must get insufficient_privilege on incident_clusters';
  end if;

  -- The id key is server-only.
  denied := false;
  begin
    perform 1 from public.feed_secrets limit 1;
  exception when insufficient_privilege then
    denied := true;
  end;
  if not denied then
    raise exception 'authenticated must get insufficient_privilege on feed_secrets';
  end if;
end $$;
reset role;

-- Privileges: callable by signed-in users only; the clusters table is closed.
do $$
begin
  if has_function_privilege('anon',
       'public.get_area_community_items(double precision,double precision,integer,timestamptz)',
       'EXECUTE') then
    raise exception 'anon must not execute get_area_community_items';
  end if;
  if not has_function_privilege('authenticated',
       'public.get_area_community_items(double precision,double precision,integer,timestamptz)',
       'EXECUTE') then
    raise exception 'authenticated must execute get_area_community_items';
  end if;
  if (select prosecdef from pg_proc
       where oid = 'public.get_area_community_items(double precision,double precision,integer,timestamptz)'::regprocedure)
     is not true then
    raise exception 'get_area_community_items must be security definer';
  end if;
  if has_table_privilege('anon', 'public.incident_clusters', 'SELECT')
     or has_table_privilege('authenticated', 'public.incident_clusters', 'SELECT') then
    raise exception 'incident_clusters must not be selectable by anon/authenticated';
  end if;
  if exists (select 1 from pg_policies
              where tablename = 'incident_clusters' and policyname = 'incident_clusters_read') then
    raise exception 'incident_clusters_read policy must be dropped';
  end if;
  if has_table_privilege('anon', 'public.feed_secrets', 'SELECT')
     or has_table_privilege('authenticated', 'public.feed_secrets', 'SELECT') then
    raise exception 'feed_secrets must not be selectable by anon/authenticated';
  end if;
  if (select relrowsecurity from pg_class where oid = 'public.feed_secrets'::regclass) is not true then
    raise exception 'feed_secrets must have RLS enabled';
  end if;
  if exists (select 1 from pg_policies where tablename = 'feed_secrets') then
    raise exception 'feed_secrets must have no policies';
  end if;
  if public.feed_distance_label(999) is distinct from 'under 1 km from you'
     or public.feed_distance_label(1000) is distinct from 'about 1 km from you'
     or public.feed_distance_label(2600) is distinct from 'about 3 km from you' then
    raise exception 'feed_distance_label bands wrong';
  end if;
end $$;

rollback;
