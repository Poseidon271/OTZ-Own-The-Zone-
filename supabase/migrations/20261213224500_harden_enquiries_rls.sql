-- ==============================================================================
-- OTZ Phase 4.3 Migration 3: Harden public.enquiries RLS Policies
-- Scope:
--   1. Preflights existence and column compatibility for public.enquiries ONLY.
--      Aborts cleanly with ERRCODE 42P07 if public.enquiries does not exist.
--   2. Ensures public.is_trusted_admin_or_ops() checks ONLY app_metadata.role.
--   3. Replaces legacy public.enquiries RLS policies, ensuring empty/NULL JWT
--      emails NEVER match empty/NULL enquiry user_email rows.
-- ==============================================================================

BEGIN;

-- 1. Explicit schema compatibility preflight for public.enquiries
DO $$
DECLARE
  v_missing_columns TEXT[] := ARRAY[]::text[];
  v_incompatible_columns TEXT[] := ARRAY[]::text[];
  v_req RECORD;
  v_actual_type TEXT;
BEGIN
  IF to_regclass('public.enquiries') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.3 enquiries hardening migration aborted: required table public.enquiries does not exist.'
      USING ERRCODE = '42P07';
  END IF;

  FOR v_req IN
    SELECT *
    FROM (VALUES
      ('id', ARRAY['uuid']),
      ('user_id', ARRAY['uuid']),
      ('user_email', ARRAY['text', 'character varying']),
      ('stage', ARRAY['text', 'character varying']),
      ('assignee', ARRAY['text', 'character varying'])
    ) AS req(col_name, allowed_types)
  LOOP
    SELECT c.data_type INTO v_actual_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'enquiries'
      AND c.column_name = v_req.col_name;

    IF NOT FOUND THEN
      v_missing_columns := array_append(v_missing_columns, 'enquiries.' || v_req.col_name);
    ELSIF NOT (v_actual_type = ANY(v_req.allowed_types)) THEN
      v_incompatible_columns := array_append(
        v_incompatible_columns,
        'enquiries.' || v_req.col_name || ' (' || v_actual_type || ')'
      );
    END IF;
  END LOOP;

  IF array_length(v_missing_columns, 1) IS NOT NULL
     OR array_length(v_incompatible_columns, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'Phase 4.3 enquiries hardening migration aborted. Missing columns: [%], Incompatible columns: [%]',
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

-- 3. Hardened RLS policies & grants: public.enquiries
ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can submit enquiries" ON public.enquiries;
CREATE POLICY "Public can submit enquiries"
ON public.enquiries FOR INSERT
TO anon, authenticated
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    (user_id IS NULL OR user_id = auth.uid())
    AND stage = 'Enquiry received'
    AND COALESCE(assignee, 'ops-unassigned') = 'ops-unassigned'
  )
);

DROP POLICY IF EXISTS "Users can view their own enquiries" ON public.enquiries;
CREATE POLICY "Users can view their own enquiries"
ON public.enquiries FOR SELECT
TO authenticated
USING (
  auth.uid() = user_id
  OR (
    NULLIF(lower(trim(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
    AND NULLIF(lower(trim(COALESCE(user_email, ''))), '') IS NOT NULL
    AND lower(trim(user_email)) = lower(trim(auth.jwt() ->> 'email'))
  )
  OR public.is_trusted_admin_or_ops()
);

DROP POLICY IF EXISTS "Admin full access to enquiries" ON public.enquiries;
CREATE POLICY "Admin full access to enquiries"
ON public.enquiries FOR ALL
TO authenticated
USING (public.is_trusted_admin_or_ops())
WITH CHECK (public.is_trusted_admin_or_ops());

REVOKE ALL ON public.enquiries FROM PUBLIC, anon, authenticated;
GRANT INSERT ON public.enquiries TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.enquiries TO authenticated;
GRANT ALL ON public.enquiries TO service_role;

COMMIT;
