-- ==============================================================================
-- OTZ Phase 4.3 Migration 1: Harden Confirmed Lead Table RLS (brand_requests & vendor_submissions)
-- Scope:
--   1. Preflights existence and column compatibility for confirmed tables:
--      public.brand_requests and public.vendor_submissions.
--      Does NOT assume public.profiles or public.enquiries exist.
--   2. Creates/updates server-controlled public.is_trusted_admin_or_ops()
--      reading ONLY app_metadata.role (never user_metadata.role or hardcoded emails).
--   3. Replaces legacy RLS policies on public.brand_requests and
--      public.vendor_submissions, ensuring empty/NULL JWT emails NEVER match
--      empty/NULL record emails.
-- Safety:
--   - Does NOT drop policies without creating reviewed replacements atomically.
--   - Aborts transaction cleanly via ERRCODE 42P07 if required tables/columns
--     are absent or incompatible.
-- ==============================================================================

BEGIN;

-- 1. Explicit schema compatibility preflight for brand_requests & vendor_submissions
DO $$
DECLARE
  v_missing_tables TEXT[] := ARRAY[]::text[];
  v_missing_columns TEXT[] := ARRAY[]::text[];
  v_incompatible_columns TEXT[] := ARRAY[]::text[];
  v_req RECORD;
  v_tbl TEXT;
  v_actual_type TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['brand_requests', 'vendor_submissions']
  LOOP
    IF to_regclass('public.' || v_tbl) IS NULL THEN
      v_missing_tables := array_append(v_missing_tables, 'public.' || v_tbl);
    END IF;
  END LOOP;

  FOR v_req IN
    SELECT *
    FROM (VALUES
      ('brand_requests', 'id', ARRAY['uuid']),
      ('brand_requests', 'user_id', ARRAY['uuid']),
      ('brand_requests', 'email', ARRAY['text', 'character varying']),
      ('brand_requests', 'status', ARRAY['text', 'character varying']),
      ('brand_requests', 'admin_notes', ARRAY['text', 'character varying']),
      ('vendor_submissions', 'id', ARRAY['uuid']),
      ('vendor_submissions', 'user_id', ARRAY['uuid']),
      ('vendor_submissions', 'email', ARRAY['text', 'character varying']),
      ('vendor_submissions', 'status', ARRAY['text', 'character varying']),
      ('vendor_submissions', 'notes', ARRAY['text', 'character varying'])
    ) AS req(table_name, col_name, allowed_types)
  LOOP
    IF to_regclass('public.' || v_req.table_name) IS NOT NULL THEN
      SELECT c.data_type INTO v_actual_type
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = v_req.table_name
        AND c.column_name = v_req.col_name;

      IF NOT FOUND THEN
        v_missing_columns := array_append(
          v_missing_columns,
          v_req.table_name || '.' || v_req.col_name
        );
      ELSIF NOT (v_actual_type = ANY(v_req.allowed_types)) THEN
        v_incompatible_columns := array_append(
          v_incompatible_columns,
          v_req.table_name || '.' || v_req.col_name || ' (' || v_actual_type || ')'
        );
      END IF;
    END IF;
  END LOOP;

  IF array_length(v_missing_tables, 1) IS NOT NULL
     OR array_length(v_missing_columns, 1) IS NOT NULL
     OR array_length(v_incompatible_columns, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'Phase 4.3 lead-table RLS hardening migration aborted. Missing tables: [%], Missing columns: [%], Incompatible columns: [%]',
      COALESCE(array_to_string(v_missing_tables, ', '), ''),
      COALESCE(array_to_string(v_missing_columns, ', '), ''),
      COALESCE(array_to_string(v_incompatible_columns, ', '), '')
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 2. Trusted server-controlled admin/ops check (SECURITY INVOKER, app_metadata ONLY)
CREATE OR REPLACE FUNCTION public.is_trusted_admin_or_ops()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, auth
AS $$
  SELECT COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'ops');
$$;

REVOKE ALL ON FUNCTION public.is_trusted_admin_or_ops() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_trusted_admin_or_ops() TO anon, authenticated, service_role;

-- 3. Hardened RLS policies & grants: public.brand_requests
ALTER TABLE public.brand_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can submit brand requests" ON public.brand_requests;
CREATE POLICY "Public can submit brand requests"
ON public.brand_requests FOR INSERT
TO anon, authenticated
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    (user_id IS NULL OR user_id = auth.uid())
    AND status = 'New'
    AND admin_notes IS NULL
  )
);

DROP POLICY IF EXISTS "Users can view their own brand requests" ON public.brand_requests;
CREATE POLICY "Users can view their own brand requests"
ON public.brand_requests FOR SELECT
TO authenticated
USING (
  auth.uid() = user_id
  OR (
    NULLIF(lower(trim(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
    AND NULLIF(lower(trim(COALESCE(email, ''))), '') IS NOT NULL
    AND lower(trim(email)) = lower(trim(auth.jwt() ->> 'email'))
  )
  OR public.is_trusted_admin_or_ops()
);

DROP POLICY IF EXISTS "Admin full access to brand requests" ON public.brand_requests;
CREATE POLICY "Admin full access to brand requests"
ON public.brand_requests FOR ALL
TO authenticated
USING (public.is_trusted_admin_or_ops())
WITH CHECK (public.is_trusted_admin_or_ops());

REVOKE ALL ON public.brand_requests FROM PUBLIC, anon, authenticated;
GRANT INSERT ON public.brand_requests TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.brand_requests TO authenticated;
GRANT ALL ON public.brand_requests TO service_role;

-- 4. Hardened RLS policies & grants: public.vendor_submissions
ALTER TABLE public.vendor_submissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can submit vendor applications" ON public.vendor_submissions;
CREATE POLICY "Public can submit vendor applications"
ON public.vendor_submissions FOR INSERT
TO anon, authenticated
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    (user_id IS NULL OR user_id = auth.uid())
    AND status = 'New'
    AND notes IS NULL
  )
);

DROP POLICY IF EXISTS "Users can view their own vendor submissions" ON public.vendor_submissions;
CREATE POLICY "Users can view their own vendor submissions"
ON public.vendor_submissions FOR SELECT
TO authenticated
USING (
  auth.uid() = user_id
  OR (
    NULLIF(lower(trim(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
    AND NULLIF(lower(trim(COALESCE(email, ''))), '') IS NOT NULL
    AND lower(trim(email)) = lower(trim(auth.jwt() ->> 'email'))
  )
  OR public.is_trusted_admin_or_ops()
);

DROP POLICY IF EXISTS "Admin full access to vendor submissions" ON public.vendor_submissions;
CREATE POLICY "Admin full access to vendor submissions"
ON public.vendor_submissions FOR ALL
TO authenticated
USING (public.is_trusted_admin_or_ops())
WITH CHECK (public.is_trusted_admin_or_ops());

REVOKE ALL ON public.vendor_submissions FROM PUBLIC, anon, authenticated;
GRANT INSERT ON public.vendor_submissions TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vendor_submissions TO authenticated;
GRANT ALL ON public.vendor_submissions TO service_role;

COMMIT;
