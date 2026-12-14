-- ==============================================================================
-- OTZ Phase 4.4 Migration 1: Protect restored_at & restored_by on public.profiles
-- Scope:
--   1. Preflights existence and column compatibility for public.profiles.
--      Aborts cleanly with ERRCODE 42P07 if public.profiles is absent or
--      missing required columns.
--   2. Updates public.protect_profiles_role() (SECURITY INVOKER) so ordinary
--      authenticated users cannot assign or tamper with restored_at or
--      restored_by in addition to account_state, deletion_requested_at,
--      suspended_at, and suspended_by.
-- Safety:
--   - Forward migration only; does NOT modify prior migrations.
--   - Preserves service_role, trusted admin/ops RPC/server updates, and
--     ordinary profile creation/updates.
-- ==============================================================================

BEGIN;

-- 1. Explicit schema compatibility preflight for public.profiles
DO $$
DECLARE
  v_missing_columns TEXT[] := ARRAY[]::text[];
  v_incompatible_columns TEXT[] := ARRAY[]::text[];
  v_req RECORD;
  v_actual_type TEXT;
BEGIN
  IF to_regclass('public.profiles') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.4 protect_profiles_role migration aborted: required table public.profiles does not exist.'
      USING ERRCODE = '42P07';
  END IF;

  IF to_regprocedure('public.is_trusted_admin_or_ops()') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.4 protect_profiles_role migration aborted: required function public.is_trusted_admin_or_ops() does not exist.'
      USING ERRCODE = '42883';
  END IF;

  FOR v_req IN
    SELECT *
    FROM (VALUES
      ('id', ARRAY['uuid']),
      ('email', ARRAY['text', 'character varying']),
      ('role', ARRAY['text', 'character varying']),
      ('metadata', ARRAY['jsonb'])
    ) AS req(col_name, allowed_types)
  LOOP
    SELECT c.data_type INTO v_actual_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'profiles'
      AND c.column_name = v_req.col_name;

    IF NOT FOUND THEN
      v_missing_columns := array_append(v_missing_columns, v_req.col_name);
    ELSIF NOT (v_actual_type = ANY(v_req.allowed_types)) THEN
      v_incompatible_columns := array_append(
        v_incompatible_columns,
        v_req.col_name || ' (' || v_actual_type || ')'
      );
    END IF;
  END LOOP;

  IF array_length(v_missing_columns, 1) IS NOT NULL
     OR array_length(v_incompatible_columns, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'Existing public.profiles table is incompatible with Phase 4.4 migration. Missing columns: [%], Incompatible columns: [%]',
      COALESCE(array_to_string(v_missing_columns, ', '), ''),
      COALESCE(array_to_string(v_incompatible_columns, ', '), '')
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 2. Replace protect_profiles_role() to protect restored_at and restored_by
--    CRITICAL: Must remain SECURITY INVOKER so `current_user` reflects active
--    PostgREST role ('anon', 'authenticated', 'service_role').
CREATE OR REPLACE FUNCTION public.protect_profiles_role()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $$
BEGIN
  IF current_user = 'service_role'
     OR COALESCE(auth.role(), '') = 'service_role'
     OR (
       current_user IN ('postgres', 'supabase_admin')
       AND COALESCE(auth.jwt() ->> 'role', '') NOT IN ('anon', 'authenticated')
     )
     OR public.is_trusted_admin_or_ops() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role IS NULL OR NEW.role NOT IN ('brand', 'host') THEN
      RAISE EXCEPTION 'Unauthorized profile role assignment on public.profiles'
        USING ERRCODE = '42501';
    END IF;
    IF COALESCE(NEW.metadata, '{}'::jsonb) ? 'account_state'
       OR COALESCE(NEW.metadata, '{}'::jsonb) ? 'deletion_requested_at'
       OR COALESCE(NEW.metadata, '{}'::jsonb) ? 'suspended_at'
       OR COALESCE(NEW.metadata, '{}'::jsonb) ? 'suspended_by'
       OR COALESCE(NEW.metadata, '{}'::jsonb) ? 'restored_at'
       OR COALESCE(NEW.metadata, '{}'::jsonb) ? 'restored_by' THEN
      RAISE EXCEPTION 'Unauthorized account-state metadata assignment on public.profiles'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Unauthorized modification of id, role, or email on public.profiles'
        USING ERRCODE = '42501';
    END IF;

    IF (COALESCE(NEW.metadata, '{}'::jsonb) -> 'account_state')
         IS DISTINCT FROM (COALESCE(OLD.metadata, '{}'::jsonb) -> 'account_state')
       OR (COALESCE(NEW.metadata, '{}'::jsonb) -> 'deletion_requested_at')
         IS DISTINCT FROM (COALESCE(OLD.metadata, '{}'::jsonb) -> 'deletion_requested_at')
       OR (COALESCE(NEW.metadata, '{}'::jsonb) -> 'suspended_at')
         IS DISTINCT FROM (COALESCE(OLD.metadata, '{}'::jsonb) -> 'suspended_at')
       OR (COALESCE(NEW.metadata, '{}'::jsonb) -> 'suspended_by')
         IS DISTINCT FROM (COALESCE(OLD.metadata, '{}'::jsonb) -> 'suspended_by')
       OR (COALESCE(NEW.metadata, '{}'::jsonb) -> 'restored_at')
         IS DISTINCT FROM (COALESCE(OLD.metadata, '{}'::jsonb) -> 'restored_at')
       OR (COALESCE(NEW.metadata, '{}'::jsonb) -> 'restored_by')
         IS DISTINCT FROM (COALESCE(OLD.metadata, '{}'::jsonb) -> 'restored_by') THEN
      RAISE EXCEPTION 'Unauthorized modification of account-state metadata on public.profiles'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profiles_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.protect_profiles_role() TO anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_protect_profiles_role ON public.profiles;
CREATE TRIGGER trg_protect_profiles_role
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_profiles_role();

COMMIT;
