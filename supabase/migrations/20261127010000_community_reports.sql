-- ════════════════════════════════════════════════════════════════════════════
-- community_reports
--
-- Purpose:
--   1. Allow reports to specify broadcast_scope ('both' | 'contacts_only'),
--      matching SOS alerts. Column-scoped INSERT privilege only (no UPDATE).
--   2. Prevent private ('contacts_only') reports from entering public
--      incident_clusters.
--   3. Allow notifications.sender_id to be NULL exclusively when inserted by
--      the server-side RPC for anonymous community reports (client INSERT RLS
--      still requires sender_id = auth.uid(), preventing client spoofing).
--   4. Provide broadcast_community_report() SECURITY DEFINER RPC for safe,
--      rate-limited, deduplicated community report notifications with strict
--      privacy redaction (anonymity, first-name-only, coarse coords).
--   5. Provide get_community_report_details() SECURITY DEFINER RPC so verified
--      recipients can view report details without relaxing public.reports RLS.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. Add broadcast_scope to public.reports (locked to authenticated INSERT) ─

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS broadcast_scope text NOT NULL DEFAULT 'both'
  CHECK (broadcast_scope IN ('both', 'contacts_only'));

GRANT INSERT (broadcast_scope) ON public.reports TO authenticated;

COMMENT ON COLUMN public.reports.broadcast_scope IS
  'Audience chosen at submission: both (contacts + nearby community) or contacts_only (private to contacts).';


-- ── 2. Allow NULL sender_id on notifications for anonymous community reports ──

ALTER TABLE public.notifications
  ALTER COLUMN sender_id DROP NOT NULL;


-- ── 3. Keep private contacts_only reports out of public incident clusters ─────

CREATE OR REPLACE FUNCTION public.cluster_report()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.app_settings;
  c uuid;
  v_confirmed timestamptz;
BEGIN
  IF new.broadcast_scope = 'contacts_only' THEN RETURN new; END IF;
  IF new.latitude IS NULL OR new.longitude IS NULL THEN RETURN new; END IF;
  s := public.current_settings();

  SELECT ic.id INTO c
    FROM public.incident_clusters ic
   WHERE ic.category = new.category
     AND ic.last_reported_at > now() - make_interval(mins => s.dupe_window_minutes)
     AND ic.centroid_lat BETWEEN new.latitude  - (s.dupe_radius_meters / 111320.0)
                             AND new.latitude  + (s.dupe_radius_meters / 111320.0)
     AND ic.centroid_lng BETWEEN new.longitude - (s.dupe_radius_meters / (111320.0 * cos(radians(new.latitude))))
                             AND new.longitude + (s.dupe_radius_meters / (111320.0 * cos(radians(new.latitude))))
     AND public.haversine_meters(ic.centroid_lat, ic.centroid_lng, new.latitude, new.longitude)
         <= s.dupe_radius_meters
   ORDER BY ic.last_reported_at DESC
   LIMIT 1;

  IF c IS NULL THEN
    INSERT INTO public.incident_clusters (category, centroid_lat, centroid_lng,
                                          report_count, distinct_reporter_count)
    VALUES (new.category, new.latitude, new.longitude, 1, 1)
    RETURNING id INTO c;
    UPDATE public.reports SET cluster_id = c WHERE id = new.id;
    RETURN new;
  END IF;

  UPDATE public.reports SET cluster_id = c WHERE id = new.id;

  UPDATE public.incident_clusters ic
     SET report_count     = ic.report_count + 1,
         last_reported_at = now(),
         centroid_lat     = (ic.centroid_lat * ic.report_count + new.latitude)  / (ic.report_count + 1),
         centroid_lng     = (ic.centroid_lng * ic.report_count + new.longitude) / (ic.report_count + 1),
         distinct_reporter_count = (
           SELECT count(DISTINCT r.user_id)
             FROM public.reports r
            WHERE r.cluster_id = ic.id
         )
   WHERE ic.id = c;

  UPDATE public.incident_clusters ic
     SET confirmed_at = now()
   WHERE ic.id = c
     AND ic.confirmed_at IS NULL
     AND ic.distinct_reporter_count >= s.cluster_confirm_count;

  SELECT ic.confirmed_at INTO v_confirmed
    FROM public.incident_clusters ic WHERE ic.id = c;

  IF v_confirmed IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.reports r
                  WHERE r.id = new.id AND r.verification_status = 'pending') THEN

    UPDATE public.reports SET verification_status = 'confirmed' WHERE id = new.id;

    IF new.user_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.reports r2
                        WHERE r2.cluster_id = c
                          AND r2.id <> new.id
                          AND r2.user_id = new.user_id) THEN
      UPDATE public.profiles p
         SET reports_confirmed = p.reports_confirmed + 1
       WHERE p.id = new.user_id;
    END IF;
  END IF;

  RETURN new;
END $$;


-- ── 4. Server-side community report broadcast RPC ─────────────────────────────

CREATE OR REPLACE FUNCTION public.broadcast_community_report(
  p_report_id uuid,
  p_lga_code  text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller         uuid := auth.uid();
  v_report         record;
  v_full_name      text;
  v_profile_lga    text;
  v_target_lga     text;
  v_sender_name    text;
  v_notif_sender   uuid;
  v_cat_label      text;
  v_title          text;
  v_snippet        text;
  v_body           text;
  v_coarse_lat     double precision;
  v_coarse_lng     double precision;
  v_recent_count   integer;
  v_inserted       integer := 0;
BEGIN
  IF v_caller IS NULL OR p_report_id IS NULL THEN
    RETURN 0;
  END IF;

  -- Ownership + scope gate: only the report creator may broadcast, and only if scope = 'both'
  SELECT r.id, r.user_id, r.category, r.description, r.latitude, r.longitude,
         r.is_anonymous, r.broadcast_scope
    INTO v_report
    FROM public.reports r
   WHERE r.id = p_report_id
     AND r.user_id = v_caller
     AND r.broadcast_scope = 'both';

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  -- Idempotency: never broadcast the same report twice
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.report_id = p_report_id
      AND n.is_community_broadcast = true
  ) THEN
    RETURN 0;
  END IF;

  -- Rate limit: max 3 community report broadcasts per user per rolling hour
  SELECT COUNT(*) INTO v_recent_count
    FROM public.reports r
   WHERE r.user_id = v_caller
     AND r.broadcast_scope = 'both'
     AND r.created_at > now() - interval '60 minutes'
     AND EXISTS (
       SELECT 1 FROM public.notifications n
       WHERE n.report_id = r.id
         AND n.is_community_broadcast = true
     );

  IF v_recent_count >= 3 THEN
    RETURN 0;
  END IF;

  -- Resolve reporter display info and fallback LGA
  SELECT pr.full_name, pr.last_lga_code
    INTO v_full_name, v_profile_lga
    FROM public.profiles pr
   WHERE pr.id = v_caller;

  -- Validate client-supplied LGA against the gazetteer before trusting it
  IF p_lga_code IS NOT NULL AND trim(p_lga_code) <> '' THEN
    SELECT code INTO v_target_lga
      FROM public.ng_lgas
     WHERE code = trim(p_lga_code)
     LIMIT 1;
  END IF;

  IF v_target_lga IS NULL THEN
    v_target_lga := v_profile_lga;
  END IF;

  IF v_target_lga IS NULL THEN
    RETURN 0;
  END IF;

  -- Privacy redaction for community recipients
  IF v_report.is_anonymous THEN
    v_notif_sender := NULL;
    v_sender_name  := 'Anonymous';
  ELSE
    v_notif_sender := v_caller;
    v_sender_name  := COALESCE(NULLIF(split_part(trim(v_full_name), ' ', 1), ''), 'A neighbor');
  END IF;

  v_cat_label := initcap(replace(COALESCE(v_report.category, 'security'), '_', ' '));

  IF v_report.is_anonymous THEN
    v_title := '📢 Community Report: ' || v_cat_label;
  ELSE
    v_title := '📢 ' || v_sender_name || ' reported ' || lower(v_cat_label);
  END IF;

  -- Keep notification body concise without exposing full private street addresses
  v_snippet := NULLIF(trim(regexp_replace(COALESCE(v_report.description, ''), '\s+', ' ', 'g')), '');
  IF v_snippet IS NOT NULL THEN
    IF length(v_snippet) > 120 THEN
      v_body := left(v_snippet, 117) || '...';
    ELSE
      v_body := v_snippet;
    END IF;
  ELSE
    v_body := 'A ' || lower(v_cat_label) || ' incident was reported in your area. Tap for details.';
  END IF;

  -- Coarse coordinates (~110m area level) so community members cannot pinpoint a reporter's unit
  v_coarse_lat := CASE WHEN v_report.latitude  IS NOT NULL THEN round(v_report.latitude::numeric,  3)::double precision ELSE NULL END;
  v_coarse_lng := CASE WHEN v_report.longitude IS NOT NULL THEN round(v_report.longitude::numeric, 3)::double precision ELSE NULL END;

  INSERT INTO public.notifications (
    recipient_id,
    sender_id,
    sender_name,
    type,
    title,
    body,
    latitude,
    longitude,
    report_id,
    is_community_broadcast
  )
  SELECT
    p.id,
    v_notif_sender,
    v_sender_name,
    'report',
    v_title,
    v_body,
    v_coarse_lat,
    v_coarse_lng,
    v_report.id,
    true
  FROM public.profiles p
  WHERE p.last_lga_code = v_target_lga
    AND p.push_enabled = true
    AND p.expo_push_token IS NOT NULL
    AND p.id <> v_caller
    AND NOT EXISTS (
      SELECT 1 FROM public.emergency_contacts ec
      WHERE ec.user_id = v_caller
        AND ec.contact_user_id = p.id
        AND ec.status = 'accepted'
    )
  LIMIT 50;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_community_report(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.broadcast_community_report(uuid, text) TO authenticated;


-- ── 5. Gated read RPC for report details (zero reports RLS relaxation) ────────

CREATE OR REPLACE FUNCTION public.get_community_report_details(p_report_id uuid)
RETURNS TABLE (
  category      text,
  description   text,
  address       text,
  latitude      double precision,
  longitude     double precision,
  media_paths   text[],
  reporter_name text,
  is_anonymous  boolean,
  created_at    timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL OR p_report_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH report_access AS (
    SELECT
      r.id,
      r.user_id,
      r.category,
      r.description,
      r.address,
      r.latitude,
      r.longitude,
      r.media_paths,
      r.is_anonymous,
      r.broadcast_scope,
      r.created_at,
      (r.user_id = v_caller) AS is_owner,
      EXISTS (
        SELECT 1 FROM public.emergency_contacts ec
        WHERE ec.user_id = r.user_id
          AND ec.contact_user_id = v_caller
          AND ec.status = 'accepted'
      ) AS is_contact,
      (
        r.broadcast_scope = 'both'
        AND EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.report_id = r.id
            AND n.recipient_id = v_caller
        )
      ) AS is_community_recipient
    FROM public.reports r
    WHERE r.id = p_report_id
  )
  SELECT
    ra.category,
    ra.description,
    -- Hide specific street address on anonymous community broadcasts; show area via coarse GPS
    CASE
      WHEN ra.is_owner OR ra.is_contact OR NOT ra.is_anonymous THEN ra.address
      ELSE NULL
    END AS address,
    CASE
      WHEN ra.is_owner OR ra.is_contact THEN ra.latitude
      WHEN ra.latitude IS NOT NULL THEN round(ra.latitude::numeric, 3)::double precision
      ELSE NULL
    END AS latitude,
    CASE
      WHEN ra.is_owner OR ra.is_contact THEN ra.longitude
      WHEN ra.longitude IS NOT NULL THEN round(ra.longitude::numeric, 3)::double precision
      ELSE NULL
    END AS longitude,
    ra.media_paths,
    CASE
      WHEN ra.is_anonymous AND NOT (ra.is_owner OR ra.is_contact) THEN 'Anonymous'
      WHEN ra.is_owner OR ra.is_contact THEN COALESCE(NULLIF(trim(pr.full_name), ''), 'A Safen contact')
      ELSE COALESCE(NULLIF(split_part(trim(pr.full_name), ' ', 1), ''), 'Community Member')
    END AS reporter_name,
    ra.is_anonymous,
    ra.created_at
  FROM report_access ra
  LEFT JOIN public.profiles pr ON pr.id = ra.user_id
  WHERE ra.is_owner OR ra.is_contact OR ra.is_community_recipient;
END;
$$;

REVOKE ALL ON FUNCTION public.get_community_report_details(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_community_report_details(uuid) TO authenticated;
