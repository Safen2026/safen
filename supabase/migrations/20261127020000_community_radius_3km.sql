-- ════════════════════════════════════════════════════════════════════════════
-- community_radius_3km
--
-- Purpose:
--   1. Move community radius from hardcoded UI '800m' (backed by fragile LGA
--      text matching) to real Haversine GPS distance defaulting to 3 km (3000m)
--      stored in public.app_settings.community_radius_meters.
--   2. Store user approximate location in a dedicated, strict-RLS table
--      (public.user_presence_locations) so profiles NEVER expose coordinates.
--   3. Coarsen stored coordinates to 3 decimals (~110m) at the trigger level
--      (defense in depth) + schedule 30-day retention cleanup.
--   4. Provide locked-down internal helper find_nearby_community_users() and
--      SECURITY DEFINER RPCs:
--        • broadcast_community_sos(p_alert_id)
--        • broadcast_community_report(p_report_id, p_lga_code)
--        • broadcast_sos_cancelled(p_alert_id)
--      eliminating cross-user push-token / notifications SELECT leakage.
--   5. Security & RLS hardening across alerts, reports, notifications, and
--      community_responders:
--        • Add alerts.broadcast_scope ('both' | 'contacts_only') enforced server-side.
--        • Require accepted status in emergency_contacts SELECT policies for alerts/reports.
--        • Prevent client spoofing/tampering on notifications.is_community_broadcast,
--          report_id, alert_id, and received notification payloads via trigger + RLS.
--        • Require is_community_broadcast = true inside get_community_report_details().
--        • Gate get_community_alert_details() & respond_to_community_alert() strictly
--          to authenticated & authorized users (no anon, no un-notified enumeration,
--          no responding to discreet 'contacts_only' alerts), and return full audio_urls[].
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. Configurable community radius in app_settings (default 3 km = 3000m) ───

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS community_radius_meters integer NOT NULL DEFAULT 3000
  CHECK (community_radius_meters BETWEEN 500 AND 10000);

UPDATE public.app_settings
   SET community_radius_meters = 3000
 WHERE id = true;


-- ── 2. Private, strictly RLS-isolated user presence coordinates ───────────────

CREATE TABLE IF NOT EXISTS public.user_presence_locations (
  user_id     uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  coarse_lat  double precision NOT NULL CHECK (coarse_lat BETWEEN -90 AND 90),
  coarse_lng  double precision NOT NULL CHECK (coarse_lng BETWEEN -180 AND 180),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_presence_locations_coords_idx
  ON public.user_presence_locations (coarse_lat, coarse_lng);

CREATE INDEX IF NOT EXISTS user_presence_locations_updated_idx
  ON public.user_presence_locations (updated_at);

REVOKE ALL ON TABLE public.user_presence_locations FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_presence_locations TO authenticated;
GRANT ALL ON TABLE public.user_presence_locations TO service_role;

ALTER TABLE public.user_presence_locations ENABLE ROW LEVEL SECURITY;

-- Strict owner-only RLS: no other authenticated or anon user can SELECT/read
-- another person's row. Only server SECURITY DEFINER functions can query radius.
DROP POLICY IF EXISTS "Users manage own presence location" ON public.user_presence_locations;
CREATE POLICY "Users manage own presence location"
  ON public.user_presence_locations
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Enforce coordinate coarsening (~110m grid) at the DB trigger level so exact
-- street/unit GPS is never persisted in user_presence_locations.
CREATE OR REPLACE FUNCTION public.coarsen_presence_location()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  new.coarse_lat := round(new.coarse_lat::numeric, 3)::double precision;
  new.coarse_lng := round(new.coarse_lng::numeric, 3)::double precision;
  new.updated_at := now();
  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS trg_coarsen_presence_location ON public.user_presence_locations;
CREATE TRIGGER trg_coarsen_presence_location
  BEFORE INSERT OR UPDATE ON public.user_presence_locations
  FOR EACH ROW
  EXECUTE FUNCTION public.coarsen_presence_location();

-- Auto-purge stale presence rows older than 30 days (safe if pg_cron absent)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'purge-stale-presence-locations',
      '15 3 * * *',
      $cron$
        DELETE FROM public.user_presence_locations
        WHERE updated_at < now() - interval '30 days';
      $cron$
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;


-- ── 3. Internal recipient resolver (NOT directly callable by clients) ─────────

CREATE OR REPLACE FUNCTION public.find_nearby_community_users(
  p_sender_id uuid,
  p_lat       double precision,
  p_lng       double precision,
  p_lga_code  text DEFAULT NULL,
  p_limit     integer DEFAULT 50
)
RETURNS TABLE (recipient_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings      public.app_settings;
  v_radius_m      double precision;
  v_lat_delta     double precision;
  v_lng_delta     double precision;
  v_safe_limit    integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
BEGIN
  IF p_sender_id IS NULL THEN
    RETURN;
  END IF;

  v_settings := public.current_settings();
  v_radius_m := COALESCE(v_settings.community_radius_meters, 3000)::double precision;

  -- Primary path: true GPS bounding-box prefilter + exact Haversine distance
  IF p_lat IS NOT NULL AND p_lng IS NOT NULL
     AND p_lat BETWEEN -90 AND 90
     AND p_lng BETWEEN -180 AND 180 THEN
    v_lat_delta := v_radius_m / 111320.0;
    v_lng_delta := v_radius_m / (111320.0 * GREATEST(cos(radians(p_lat)), 0.01));

    RETURN QUERY
    SELECT p.id
    FROM public.user_presence_locations u
    JOIN public.profiles p ON p.id = u.user_id
    WHERE u.user_id <> p_sender_id
      AND u.updated_at >= now() - interval '14 days'
      AND p.push_enabled = true
      AND p.expo_push_token IS NOT NULL
      AND u.coarse_lat BETWEEN (p_lat - v_lat_delta) AND (p_lat + v_lat_delta)
      AND u.coarse_lng BETWEEN (p_lng - v_lng_delta) AND (p_lng + v_lng_delta)
      AND public.haversine_meters(p_lat, p_lng, u.coarse_lat, u.coarse_lng) <= v_radius_m
      AND NOT EXISTS (
        SELECT 1 FROM public.emergency_contacts ec
        WHERE ec.user_id = p_sender_id
          AND ec.contact_user_id = p.id
          AND ec.status = 'accepted'
      )
    ORDER BY public.haversine_meters(p_lat, p_lng, u.coarse_lat, u.coarse_lng) ASC
    LIMIT v_safe_limit;

    RETURN;
  END IF;

  -- Fallback path ONLY when sender has no valid GPS coordinates: match same LGA
  IF p_lga_code IS NOT NULL AND trim(p_lga_code) <> '' THEN
    RETURN QUERY
    SELECT p.id
    FROM public.profiles p
    WHERE p.last_lga_code = trim(p_lga_code)
      AND p.push_enabled = true
      AND p.expo_push_token IS NOT NULL
      AND p.id <> p_sender_id
      AND NOT EXISTS (
        SELECT 1 FROM public.emergency_contacts ec
        WHERE ec.user_id = p_sender_id
          AND ec.contact_user_id = p.id
          AND ec.status = 'accepted'
      )
    LIMIT v_safe_limit;
  END IF;
END;
$$;

-- Strictly lock down helper: clients must NEVER enumerate nearby users directly
REVOKE ALL ON FUNCTION public.find_nearby_community_users(uuid, double precision, double precision, text, integer)
  FROM PUBLIC, anon, authenticated;


-- ── 4. Alerts broadcast_scope + Accepted-only contact SELECT policies ─────────

ALTER TABLE public.alerts
  ADD COLUMN IF NOT EXISTS broadcast_scope text NOT NULL DEFAULT 'both'
  CHECK (broadcast_scope IN ('both', 'contacts_only'));

COMMENT ON COLUMN public.alerts.broadcast_scope IS
  'Audience chosen at SOS trigger: both (contacts + nearby community) or contacts_only (discreet).';

-- Only ACCEPTED emergency contacts may read alerts or reports (blocks pending/declined requests)
DROP POLICY IF EXISTS "Contacts can view alerts" ON public.alerts;
CREATE POLICY "Contacts can view alerts"
  ON public.alerts
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.emergency_contacts ec
      WHERE ec.user_id = alerts.user_id
        AND ec.contact_user_id = auth.uid()
        AND (ec.status = 'accepted' OR ec.status IS NULL)
    )
  );

DROP POLICY IF EXISTS "Contacts can view reports" ON public.reports;
CREATE POLICY "Contacts can view reports"
  ON public.reports
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.emergency_contacts ec
      WHERE ec.user_id = reports.user_id
        AND ec.contact_user_id = auth.uid()
        AND (ec.status = 'accepted' OR ec.status IS NULL)
    )
  );


-- ── 5. Notifications integrity trigger & strict RLS ───────────────────────────

CREATE OR REPLACE FUNCTION public.enforce_notifications_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Server SECURITY DEFINER RPCs (postgres) and service_role bypass client checks
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.is_community_broadcast IS TRUE THEN
        RAISE EXCEPTION 'Only server RPCs may create community broadcasts'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.sender_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'sender_id must match authenticated user'
          USING ERRCODE = '42501';
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      -- Prevent tampering with immutable identity/routing columns after insert
      IF NEW.is_community_broadcast IS DISTINCT FROM OLD.is_community_broadcast
         OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
         OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
         OR NEW.type IS DISTINCT FROM OLD.type
         OR NEW.alert_id IS DISTINCT FROM OLD.alert_id
         OR NEW.report_id IS DISTINCT FROM OLD.report_id THEN
        RAISE EXCEPTION 'Immutable notification fields cannot be modified'
          USING ERRCODE = '42501';
      END IF;

      -- Recipients may ONLY mark their own notifications read
      IF auth.uid() = OLD.recipient_id AND auth.uid() IS DISTINCT FROM OLD.sender_id THEN
        IF NEW.title IS DISTINCT FROM OLD.title
           OR NEW.body IS DISTINCT FROM OLD.body
           OR NEW.latitude IS DISTINCT FROM OLD.latitude
           OR NEW.longitude IS DISTINCT FROM OLD.longitude
           OR NEW.sender_name IS DISTINCT FROM OLD.sender_name THEN
          RAISE EXCEPTION 'Recipients may only update read status'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_notifications_integrity ON public.notifications;
CREATE TRIGGER trg_enforce_notifications_integrity
  BEFORE INSERT OR UPDATE ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_notifications_integrity();

DROP POLICY IF EXISTS "Users can send notifications" ON public.notifications;
CREATE POLICY "Users can send notifications"
  ON public.notifications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = sender_id
    AND is_community_broadcast = false
  );

DROP POLICY IF EXISTS "Users can mark own notifications read" ON public.notifications;
CREATE POLICY "Users can mark own notifications read"
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = recipient_id)
  WITH CHECK (auth.uid() = recipient_id);

DROP POLICY IF EXISTS "Senders can update notifications" ON public.notifications;
CREATE POLICY "Senders can update notifications"
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = sender_id
    AND is_community_broadcast = false
  )
  WITH CHECK (
    auth.uid() = sender_id
    AND is_community_broadcast = false
  );


-- ── 6. Server-side SOS community broadcast RPC (replaces client profile read) ─

CREATE OR REPLACE FUNCTION public.broadcast_community_sos(p_alert_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller       uuid := auth.uid();
  v_alert        record;
  v_full_name    text;
  v_lga_code     text;
  v_first_name   text;
  v_lat          double precision;
  v_lng          double precision;
  v_coarse_lat   double precision;
  v_coarse_lng   double precision;
  v_type_label   text;
  v_title        text;
  v_body         text;
  v_recent_count integer;
  v_inserted     integer := 0;
BEGIN
  IF v_caller IS NULL OR p_alert_id IS NULL THEN
    RETURN 0;
  END IF;

  -- Ownership + liveness + audience scope guard
  SELECT a.id, a.user_id, a.type, a.latitude, a.longitude, a.status, a.broadcast_scope
    INTO v_alert
    FROM public.alerts a
   WHERE a.id = p_alert_id
     AND a.user_id = v_caller
     AND a.status = 'active'
     AND a.broadcast_scope = 'both';

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  -- Idempotency: do not re-broadcast an already broadcast SOS alert
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.alert_id = p_alert_id
      AND n.is_community_broadcast = true
  ) THEN
    RETURN 0;
  END IF;

  -- Rate limit: max 5 distinct community SOS broadcasts per user per rolling hour
  SELECT COUNT(*) INTO v_recent_count
    FROM public.alerts a
   WHERE a.user_id = v_caller
     AND a.broadcast_scope = 'both'
     AND a.created_at > now() - interval '60 minutes'
     AND EXISTS (
       SELECT 1 FROM public.notifications n
       WHERE n.alert_id = a.id
         AND n.is_community_broadcast = true
     );

  IF v_recent_count >= 5 THEN
    RETURN 0;
  END IF;

  SELECT pr.full_name, pr.last_lga_code
    INTO v_full_name, v_lga_code
    FROM public.profiles pr
   WHERE pr.id = v_caller;

  v_lat := v_alert.latitude;
  v_lng := v_alert.longitude;

  -- If the alert was inserted without coords, fall back to sender's latest presence
  IF v_lat IS NULL OR v_lng IS NULL THEN
    SELECT u.coarse_lat, u.coarse_lng
      INTO v_lat, v_lng
      FROM public.user_presence_locations u
     WHERE u.user_id = v_caller;
  END IF;

  IF (v_lat IS NULL OR v_lng IS NULL) AND (v_lga_code IS NULL OR trim(v_lga_code) = '') THEN
    RETURN 0;
  END IF;

  v_first_name := COALESCE(NULLIF(split_part(trim(v_full_name), ' ', 1), ''), 'Someone');

  v_type_label := CASE COALESCE(v_alert.type, 'sos')
    WHEN 'medical' THEN 'Medical Emergency'
    WHEN 'police'  THEN 'Police Alert'
    WHEN 'fire'    THEN 'Fire Emergency'
    ELSE 'SOS Emergency'
  END;

  v_title := '🚨 ' || v_first_name || ' needs help — ' || v_type_label;
  v_body  := v_first_name || ' triggered a distress signal nearby. Tap to see how close you are and decide if you can help.';

  -- Responder-gated privacy: 3-decimal coarse coords (~110m block grid) until responder taps "I'm Responding"
  v_coarse_lat := CASE WHEN v_lat IS NOT NULL THEN round(v_lat::numeric, 3)::double precision ELSE NULL END;
  v_coarse_lng := CASE WHEN v_lng IS NOT NULL THEN round(v_lng::numeric, 3)::double precision ELSE NULL END;

  INSERT INTO public.notifications (
    recipient_id,
    sender_id,
    sender_name,
    type,
    title,
    body,
    latitude,
    longitude,
    alert_id,
    is_community_broadcast
  )
  SELECT
    rec.recipient_id,
    v_caller,
    v_first_name,
    COALESCE(v_alert.type, 'sos'),
    v_title,
    v_body,
    v_coarse_lat,
    v_coarse_lng,
    v_alert.id,
    true
  FROM public.find_nearby_community_users(v_caller, v_lat, v_lng, v_lga_code, 50) AS rec;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_community_sos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.broadcast_community_sos(uuid) TO authenticated;


-- ── 7. Update broadcast_community_report & harden get_community_report_details 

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
  v_lat            double precision;
  v_lng            double precision;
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

  -- Ownership + scope gate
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

  -- Idempotency
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.report_id = p_report_id
      AND n.is_community_broadcast = true
  ) THEN
    RETURN 0;
  END IF;

  -- Rate limit: max 3 community report broadcasts per rolling hour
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

  SELECT pr.full_name, pr.last_lga_code
    INTO v_full_name, v_profile_lga
    FROM public.profiles pr
   WHERE pr.id = v_caller;

  IF p_lga_code IS NOT NULL AND trim(p_lga_code) <> '' THEN
    SELECT code INTO v_target_lga
      FROM public.ng_lgas
     WHERE code = trim(p_lga_code)
     LIMIT 1;
  END IF;
  v_target_lga := COALESCE(v_target_lga, v_profile_lga);

  v_lat := v_report.latitude;
  v_lng := v_report.longitude;

  -- Fall back to reporter's coarse presence only if the report itself lacked GPS coords
  IF v_lat IS NULL OR v_lng IS NULL THEN
    SELECT u.coarse_lat, u.coarse_lng
      INTO v_lat, v_lng
      FROM public.user_presence_locations u
     WHERE u.user_id = v_caller;
  END IF;

  IF (v_lat IS NULL OR v_lng IS NULL) AND v_target_lga IS NULL THEN
    RETURN 0;
  END IF;

  -- Identity redaction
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

  v_coarse_lat := CASE WHEN v_lat IS NOT NULL THEN round(v_lat::numeric, 3)::double precision ELSE NULL END;
  v_coarse_lng := CASE WHEN v_lng IS NOT NULL THEN round(v_lng::numeric, 3)::double precision ELSE NULL END;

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
    rec.recipient_id,
    v_notif_sender,
    v_sender_name,
    'report',
    v_title,
    v_body,
    v_coarse_lat,
    v_coarse_lng,
    v_report.id,
    true
  FROM public.find_nearby_community_users(v_caller, v_lat, v_lng, v_target_lga, 50) AS rec;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_community_report(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.broadcast_community_report(uuid, text) TO authenticated;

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
          AND (ec.status = 'accepted' OR ec.status IS NULL)
      ) AS is_contact,
      (
        r.broadcast_scope = 'both'
        AND EXISTS (
          SELECT 1 FROM public.notifications n
          WHERE n.report_id = r.id
            AND n.recipient_id = v_caller
            AND n.is_community_broadcast = true
        )
      ) AS is_community_recipient
    FROM public.reports r
    WHERE r.id = p_report_id
  )
  SELECT
    ra.category,
    ra.description,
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

REVOKE ALL ON FUNCTION public.get_community_report_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_community_report_details(uuid) TO authenticated;


-- ── 8. Server-side SOS cancellation RPC (notifies exact recipients cleanly) ─

CREATE OR REPLACE FUNCTION public.broadcast_sos_cancelled(p_alert_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller      uuid := auth.uid();
  v_alert       record;
  v_sender_name text;
  v_inserted    integer := 0;
BEGIN
  IF v_caller IS NULL OR p_alert_id IS NULL THEN
    RETURN 0;
  END IF;

  -- Ownership + resolved/cancelled status guard
  SELECT a.id, a.user_id, a.status
    INTO v_alert
    FROM public.alerts a
   WHERE a.id = p_alert_id
     AND a.user_id = v_caller
     AND a.status IN ('cancelled', 'resolved');

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  -- Idempotency: avoid duplicate cancellation waves for the same alert
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.alert_id = p_alert_id
      AND n.type = 'sos_ack'
      AND n.title LIKE '✅%'
  ) THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(NULLIF(trim(pr.full_name), ''), 'A Safen contact')
    INTO v_sender_name
    FROM public.profiles pr
   WHERE pr.id = v_caller;

  WITH accepted_contacts AS (
    SELECT ec.contact_user_id AS uid
    FROM public.emergency_contacts ec
    WHERE ec.user_id = v_caller
      AND ec.is_on_app = true
      AND ec.status = 'accepted'
      AND ec.contact_user_id IS NOT NULL
  ),
  all_recipients AS (
    SELECT uid AS recipient_id, true AS is_contact FROM accepted_contacts
    UNION
    SELECT DISTINCT n.recipient_id,
      (n.recipient_id IN (SELECT uid FROM accepted_contacts)) AS is_contact
    FROM public.notifications n
    WHERE n.alert_id = p_alert_id
      AND n.recipient_id <> v_caller
      AND n.type IN ('sos', 'medical', 'police', 'fire')
  ),
  deduped AS (
    SELECT recipient_id, bool_or(is_contact) AS is_contact
    FROM all_recipients
    GROUP BY recipient_id
  )
  INSERT INTO public.notifications (
    recipient_id,
    sender_id,
    sender_name,
    type,
    title,
    body,
    alert_id
  )
  SELECT
    d.recipient_id,
    v_caller,
    CASE WHEN d.is_contact THEN v_sender_name ELSE 'A neighbor' END,
    'sos_ack',
    CASE
      WHEN d.is_contact THEN '✅ Emergency Cancelled — ' || v_sender_name
      ELSE '✅ All Clear: Emergency Resolved Nearby'
    END,
    CASE
      WHEN d.is_contact THEN v_sender_name || ' has cancelled their SOS. They are safe. No further action is needed.'
      ELSE 'The emergency alert reported nearby has been cancelled. All clear.'
    END,
    p_alert_id
  FROM deduped d;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_sos_cancelled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.broadcast_sos_cancelled(uuid) TO authenticated;


-- ── 9. Harden community alert access, responder registration, & legacy radar ──

DROP POLICY IF EXISTS "Community member can register as responder" ON public.community_responders;
CREATE POLICY "Community member can register as responder"
  ON public.community_responders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    responder_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.alerts a
      WHERE a.id = alert_id
        AND a.user_id <> auth.uid()
        AND a.status = 'active'
        AND a.broadcast_scope = 'both'
    )
    AND EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.alert_id = alert_id
        AND n.recipient_id = auth.uid()
        AND n.is_community_broadcast = true
    )
  );

CREATE OR REPLACE FUNCTION public.respond_to_community_alert(p_alert_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller         uuid := auth.uid();
  v_alert          record;
  v_responder_name text;
BEGIN
  IF v_caller IS NULL OR p_alert_id IS NULL THEN
    RETURN 'error';
  END IF;

  -- Lock alert row and verify owner / scope / liveness atomically
  SELECT a.id, a.user_id, a.status, a.broadcast_scope
    INTO v_alert
    FROM public.alerts a
   WHERE a.id = p_alert_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'alert_inactive';
  END IF;

  IF v_alert.user_id = v_caller THEN
    RETURN 'self_respond';
  END IF;

  IF v_alert.status <> 'active' OR v_alert.broadcast_scope <> 'both' THEN
    RETURN 'alert_inactive';
  END IF;

  -- Responder must have legitimately received this community broadcast
  IF NOT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.alert_id = p_alert_id
      AND n.recipient_id = v_caller
      AND n.is_community_broadcast = true
  ) THEN
    RETURN 'alert_inactive';
  END IF;

  INSERT INTO public.community_responders (alert_id, responder_id, status)
  VALUES (p_alert_id, v_caller, 'on_the_way')
  ON CONFLICT (alert_id, responder_id)
  DO UPDATE SET status = 'on_the_way', responded_at = now();

  SELECT COALESCE(NULLIF(trim(pr.full_name), ''), 'A community member')
    INTO v_responder_name
    FROM public.profiles pr
   WHERE pr.id = v_caller;

  INSERT INTO public.sos_events (alert_id, event_type, message, actor_id)
  VALUES (
    p_alert_id,
    'responding',
    v_responder_name || ' is on the way to help.',
    v_caller
  );

  RETURN 'ok';

EXCEPTION WHEN OTHERS THEN
  RETURN 'error';
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_community_alert(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_to_community_alert(uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.get_community_alert_details(uuid);
CREATE OR REPLACE FUNCTION public.get_community_alert_details(p_alert_id uuid)
RETURNS TABLE (
  first_name      text,
  full_name       text,
  latitude        double precision,
  longitude       double precision,
  description     text,
  type            text,
  status          text,
  is_responder    boolean,
  responder_count integer,
  audio_url       text,
  audio_urls      text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller               uuid := auth.uid();
  v_is_owner             boolean;
  v_is_contact           boolean;
  v_is_responder         boolean;
  v_has_broadcast_notif  boolean;
BEGIN
  IF v_caller IS NULL OR p_alert_id IS NULL THEN
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.alerts a
    WHERE a.id = p_alert_id AND a.user_id = v_caller
  ) INTO v_is_owner;

  SELECT EXISTS (
    SELECT 1
      FROM public.alerts a
      JOIN public.emergency_contacts ec ON ec.user_id = a.user_id
     WHERE a.id = p_alert_id
       AND ec.contact_user_id = v_caller
       AND (ec.status = 'accepted' OR ec.status IS NULL)
  ) INTO v_is_contact;

  SELECT EXISTS (
    SELECT 1 FROM public.community_responders cr
    WHERE cr.alert_id     = p_alert_id
      AND cr.responder_id = v_caller
      AND cr.status      <> 'cancelled'
  ) INTO v_is_responder;

  SELECT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.alert_id = p_alert_id
      AND n.recipient_id = v_caller
      AND n.is_community_broadcast = true
  ) INTO v_has_broadcast_notif;

  RETURN QUERY
  SELECT
    COALESCE(NULLIF(split_part(trim(pr.full_name), ' ', 1), ''), 'Someone') AS first_name,
    CASE WHEN v_is_owner OR v_is_contact OR v_is_responder THEN pr.full_name ELSE NULL END AS full_name,
    CASE
      WHEN v_is_owner OR v_is_contact OR v_is_responder THEN a.latitude
      WHEN a.latitude IS NOT NULL THEN round(a.latitude::numeric, 3)::double precision
      ELSE NULL
    END AS latitude,
    CASE
      WHEN v_is_owner OR v_is_contact OR v_is_responder THEN a.longitude
      WHEN a.longitude IS NOT NULL THEN round(a.longitude::numeric, 3)::double precision
      ELSE NULL
    END AS longitude,
    CASE WHEN v_is_owner OR v_is_contact OR v_is_responder THEN a.description ELSE NULL END AS description,
    a.type,
    a.status,
    v_is_responder AS is_responder,
    (
      SELECT COUNT(*)::integer
      FROM public.community_responders cr2
      WHERE cr2.alert_id = p_alert_id
        AND cr2.status  <> 'cancelled'
    ) AS responder_count,
    CASE
      WHEN (v_is_owner OR v_is_contact OR v_is_responder) AND a.status = 'active' THEN (
        SELECT elem
        FROM unnest(a.media_paths) AS elem
        WHERE elem ILIKE '%audio%'
           OR elem ILIKE '%.m4a%'
           OR elem ILIKE '%.mp3%'
           OR elem ILIKE '%.wav%'
           OR elem ILIKE '%.aac%'
        ORDER BY elem DESC
        LIMIT 1
      )
      ELSE NULL
    END AS audio_url,
    CASE
      WHEN (v_is_owner OR v_is_contact OR v_is_responder) AND a.status = 'active' THEN (
        SELECT array_agg(elem ORDER BY elem ASC)
        FROM unnest(a.media_paths) AS elem
        WHERE elem ILIKE '%audio%'
           OR elem ILIKE '%.m4a%'
           OR elem ILIKE '%.mp3%'
           OR elem ILIKE '%.wav%'
           OR elem ILIKE '%.aac%'
      )
      ELSE NULL
    END AS audio_urls
  FROM public.alerts a
  LEFT JOIN public.profiles pr ON pr.id = a.user_id
  WHERE a.id = p_alert_id
    AND (
      v_is_owner
      OR v_is_contact
      OR v_is_responder
      OR (a.broadcast_scope = 'both' AND v_has_broadcast_notif)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_community_alert_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_community_alert_details(uuid) TO authenticated;

-- Tighten legacy get_radar_alerts RPC so old builds cannot harvest discreet alerts or exact locations
CREATE OR REPLACE FUNCTION public.get_radar_alerts(
  p_lat            double precision,
  p_lng            double precision,
  p_radius_meters  double precision DEFAULT 3000
)
RETURNS TABLE (
  id              uuid,
  type            text,
  latitude        double precision,
  longitude       double precision,
  distance_meters double precision,
  created_at      timestamptz,
  sender_name     text,
  is_own          boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller      uuid := auth.uid();
  v_cutoff      timestamptz := now() - interval '24 hours';
  v_safe_radius double precision := LEAST(GREATEST(COALESCE(p_radius_meters, 3000), 100), 5000);
BEGIN
  IF v_caller IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH candidate_alerts AS (
    SELECT
      a.id,
      a.user_id,
      a.type,
      a.created_at,
      COALESCE(
        a.latitude,
        (SELECT loc.latitude FROM public.locations loc WHERE loc.alert_id = a.id ORDER BY loc.recorded_at DESC LIMIT 1),
        (SELECT notif.latitude FROM public.notifications notif WHERE notif.alert_id = a.id AND notif.latitude IS NOT NULL LIMIT 1),
        CASE WHEN a.user_id = v_caller THEN p_lat ELSE NULL END
      ) AS raw_lat,
      COALESCE(
        a.longitude,
        (SELECT loc.longitude FROM public.locations loc WHERE loc.alert_id = a.id ORDER BY loc.recorded_at DESC LIMIT 1),
        (SELECT notif.longitude FROM public.notifications notif WHERE notif.alert_id = a.id AND notif.longitude IS NOT NULL LIMIT 1),
        CASE WHEN a.user_id = v_caller THEN p_lng ELSE NULL END
      ) AS raw_lng,
      (a.user_id = v_caller) AS is_own,
      EXISTS (
        SELECT 1 FROM public.emergency_contacts ec
        WHERE (
          (ec.user_id = a.user_id AND ec.contact_user_id = v_caller)
          OR
          (ec.user_id = v_caller AND ec.contact_user_id = a.user_id)
        )
        AND (ec.status = 'accepted' OR ec.status IS NULL)
      ) AS is_contact,
      EXISTS (
        SELECT 1 FROM public.community_responders cr
        WHERE cr.alert_id = a.id
          AND cr.responder_id = v_caller
          AND cr.status <> 'cancelled'
      ) AS is_responder,
      a.broadcast_scope
    FROM public.alerts a
    WHERE a.status = 'active'
      AND a.created_at >= v_cutoff
  ),
  filtered_alerts AS (
    SELECT
      ca.id,
      ca.user_id,
      ca.type,
      ca.created_at,
      ca.is_own,
      ca.is_contact,
      ca.is_responder,
      CASE
        WHEN ca.is_own OR ca.is_contact OR ca.is_responder THEN ca.raw_lat
        ELSE round(ca.raw_lat::numeric, 3)::double precision
      END AS final_lat,
      CASE
        WHEN ca.is_own OR ca.is_contact OR ca.is_responder THEN ca.raw_lng
        ELSE round(ca.raw_lng::numeric, 3)::double precision
      END AS final_lng
    FROM candidate_alerts ca
    WHERE ca.raw_lat IS NOT NULL
      AND ca.raw_lng IS NOT NULL
      AND (ca.is_own OR ca.is_contact OR ca.broadcast_scope = 'both')
  )
  SELECT
    fa.id,
    fa.type,
    fa.final_lat AS latitude,
    fa.final_lng AS longitude,
    CASE
      WHEN fa.is_own THEN 0.0::double precision
      WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL THEN
        public.haversine_meters(p_lat, p_lng, fa.final_lat, fa.final_lng)
      ELSE 0.0::double precision
    END AS distance_meters,
    fa.created_at,
    CASE
      WHEN fa.is_own THEN 'You'
      WHEN fa.is_contact OR fa.is_responder THEN COALESCE(pr.full_name, 'Contact in Need')
      ELSE COALESCE(NULLIF(split_part(pr.full_name, ' ', 1), ''), 'Someone in Need')
    END AS sender_name,
    fa.is_own
  FROM filtered_alerts fa
  LEFT JOIN public.profiles pr ON pr.id = fa.user_id
  WHERE (
    fa.is_own
    OR (
      p_lat IS NOT NULL
      AND p_lng IS NOT NULL
      AND public.haversine_meters(p_lat, p_lng, fa.final_lat, fa.final_lng) <= v_safe_radius
    )
  )
  ORDER BY
    fa.is_own DESC,
    distance_meters ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_radar_alerts(double precision, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_radar_alerts(double precision, double precision, double precision) TO authenticated;
