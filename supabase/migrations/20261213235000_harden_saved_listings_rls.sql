-- ==============================================================================
-- OTZ Phase 4.6 Migration 1: Active-Account RLS on public.saved_listings
-- Scope:
--   1. Preflights public.saved_listings compatibility and public.is_active_account().
--      Aborts cleanly with ERRCODE 42P07 / 42883 if absent rather than creating
--      an incomplete replacement table or altering grants.
--   2. Replaces "Users manage their own saved listings" so only active
--      authenticated owners (auth.uid() = user_id AND public.is_active_account())
--      can read or write their saved listings via PostgREST.
--   3. Preserves existing privileges without granting any additional privileges.
-- ==============================================================================

BEGIN;

-- 1. Explicit preflight for public.saved_listings & public.is_active_account()
DO $$
DECLARE
  v_missing_columns TEXT[] := ARRAY[]::text[];
  v_incompatible TEXT[] := ARRAY[]::text[];
  v_req RECORD;
  v_actual_type TEXT;
BEGIN
  IF to_regclass('public.saved_listings') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.6 saved_listings RLS migration aborted: required table public.saved_listings does not exist.'
      USING ERRCODE = '42P07';
  END IF;

  IF to_regprocedure('public.is_active_account()') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.6 saved_listings RLS migration aborted: required function public.is_active_account() does not exist.'
      USING ERRCODE = '42883';
  END IF;

  FOR v_req IN
    SELECT *
    FROM (VALUES
      ('id', ARRAY['uuid']),
      ('user_id', ARRAY['uuid']),
      ('listing_id', ARRAY['text', 'character varying']),
      ('listing_data', ARRAY['jsonb'])
    ) AS req(col_name, allowed_types)
  LOOP
    SELECT c.data_type INTO v_actual_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'saved_listings'
      AND c.column_name = v_req.col_name;

    IF NOT FOUND THEN
      v_missing_columns := array_append(v_missing_columns, 'saved_listings.' || v_req.col_name);
    ELSIF NOT (v_actual_type = ANY(v_req.allowed_types)) THEN
      v_incompatible := array_append(
        v_incompatible,
        'saved_listings.' || v_req.col_name || ' (' || v_actual_type || ')'
      );
    END IF;
  END LOOP;

  IF array_length(v_missing_columns, 1) IS NOT NULL
     OR array_length(v_incompatible, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'Phase 4.6 saved_listings RLS migration aborted. Missing columns: [%], Incompatible: [%]',
      COALESCE(array_to_string(v_missing_columns, ', '), ''),
      COALESCE(array_to_string(v_incompatible, ', '), '')
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 2. Harden RLS policy on public.saved_listings (no additional privileges granted)
ALTER TABLE public.saved_listings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage their own saved listings" ON public.saved_listings;
CREATE POLICY "Users manage their own saved listings"
ON public.saved_listings FOR ALL
TO authenticated
USING (
  auth.uid() = user_id
  AND public.is_active_account()
)
WITH CHECK (
  auth.uid() = user_id
  AND public.is_active_account()
);

COMMIT;
