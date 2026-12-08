-- Atomic append + deduplication for alerts.media_paths so concurrent
-- video/audio/offline-queue uploads never overwrite each other.

CREATE OR REPLACE FUNCTION public.append_alert_media(
  p_alert_id uuid,
  p_media_url text
)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_updated text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_media_url IS NULL OR length(trim(p_media_url)) = 0 THEN
    RAISE EXCEPTION 'Invalid media URL';
  END IF;

  UPDATE public.alerts
  SET media_paths = CASE
    WHEN media_paths IS NULL THEN ARRAY[p_media_url]
    WHEN p_media_url = ANY(media_paths) THEN media_paths
    ELSE array_append(media_paths, p_media_url)
  END
  WHERE id = p_alert_id
    AND user_id = v_uid
  RETURNING media_paths INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alert not found or access denied';
  END IF;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.append_alert_media(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_alert_media(uuid, text) TO authenticated;
