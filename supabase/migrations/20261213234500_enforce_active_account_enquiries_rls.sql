-- ==============================================================================
-- OTZ Phase 4.5 Migration 2: Active-Account RLS Enforcement on public.enquiries
-- Scope:
--   1. Preflights public.enquiries compatibility and required Phase 4.5 helpers
--      (public.is_active_account(), public.is_trusted_admin_or_ops()).
--   2. Updates public.enquiries RLS policies so suspended or deletion-requested
--      authenticated accounts cannot insert or view enquiries directly.
-- ==============================================================================

BEGIN;

-- 1. Explicit schema compatibility preflight for public.enquiries & helpers
DO $$
DECLARE
  v_missing_columns TEXT[] := ARRAY[]::text[];
  v_incompatible TEXT[] := ARRAY[]::text[];
  v_req RECORD;
  v_actual_type TEXT;
BEGIN
  IF to_regclass('public.enquiries') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.5 enquiries enforcement migration aborted: required table public.enquiries does not exist.'
      USING ERRCODE = '42P07';
  END IF;

  IF to_regprocedure('public.is_active_account()') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.5 enquiries enforcement migration aborted: required function public.is_active_account() does not exist.'
      USING ERRCODE = '42883';
  END IF;

  IF to_regprocedure('public.is_trusted_admin_or_ops()') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.5 enquiries enforcement migration aborted: required function public.is_trusted_admin_or_ops() does not exist.'
      USING ERRCODE = '42883';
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
      v_incompatible := array_append(
        v_incompatible,
        'enquiries.' || v_req.col_name || ' (' || v_actual_type || ')'
      );
    END IF;
  END LOOP;

  IF array_length(v_missing_columns, 1) IS NOT NULL
     OR array_length(v_incompatible, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'Phase 4.5 enquiries enforcement migration aborted. Missing columns: [%], Incompatible: [%]',
      COALESCE(array_to_string(v_missing_columns, ', '), ''),
      COALESCE(array_to_string(v_incompatible, ', '), '')
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 2. Harden public.enquiries policies with public.is_active_account()
DROP POLICY IF EXISTS "Public can submit enquiries" ON public.enquiries;
CREATE POLICY "Public can submit enquiries"
ON public.enquiries FOR INSERT
TO anon, authenticated
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    (auth.uid() IS NULL OR public.is_active_account())
    AND (user_id IS NULL OR user_id = auth.uid())
    AND stage = 'Enquiry received'
    AND COALESCE(assignee, 'ops-unassigned') = 'ops-unassigned'
  )
);

DROP POLICY IF EXISTS "Users can view their own enquiries" ON public.enquiries;
CREATE POLICY "Users can view their own enquiries"
ON public.enquiries FOR SELECT
TO authenticated
USING (
  (
    public.is_active_account()
    AND (
      auth.uid() = user_id
      OR (
        NULLIF(lower(trim(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
        AND NULLIF(lower(trim(COALESCE(user_email, ''))), '') IS NOT NULL
        AND lower(trim(user_email)) = lower(trim(auth.jwt() ->> 'email'))
      )
    )
  )
  OR public.is_trusted_admin_or_ops()
);

COMMIT;
