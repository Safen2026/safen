-- 1. Safe phone-to-user_id lookup RPC for adding emergency contacts.
--    Because profiles RLS restricts SELECT to self + already-accepted contacts,
--    looking up a prospective contact directly via SELECT on profiles fails.
--    This RPC returns ONLY (phone, user_id) for exact phone matches to
--    authenticated users, without exposing names, emails, or avatars.

CREATE OR REPLACE FUNCTION public.lookup_users_by_phones(p_phones text[])
RETURNS TABLE (phone text, user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.phone, p.id AS user_id
  FROM public.profiles p
  WHERE auth.uid() IS NOT NULL
    AND p_phones IS NOT NULL
    AND cardinality(p_phones) > 0
    AND p.phone = ANY(p_phones)
    AND p.id <> auth.uid()
  LIMIT 50;
$$;

REVOKE ALL ON FUNCTION public.lookup_users_by_phones(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lookup_users_by_phones(text[]) TO authenticated;

-- 2. Allow accepted emergency contacts (in either direction) to read-only view
--    a user's medical ICE card in medical_profiles.
DROP POLICY IF EXISTS "Accepted contacts can view medical profile" ON public.medical_profiles;
CREATE POLICY "Accepted contacts can view medical profile"
  ON public.medical_profiles
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1
      FROM public.emergency_contacts ec
      WHERE ec.status = 'accepted'
        AND (
          (ec.user_id = auth.uid() AND ec.contact_user_id = medical_profiles.user_id)
          OR
          (ec.contact_user_id = auth.uid() AND ec.user_id = medical_profiles.user_id)
        )
    )
  );
