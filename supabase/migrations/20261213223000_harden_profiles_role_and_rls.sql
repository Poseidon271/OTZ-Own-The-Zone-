-- ==============================================================================
-- OTZ Phase 4.3 Migration 2: Harden public.profiles Integrity, Triggers & RLS
-- Scope:
--   1. Preflights existence and column compatibility for public.profiles ONLY.
--      Aborts cleanly with ERRCODE 42P07 if public.profiles does not exist.
--   2. Hardens public.handle_new_user() (SECURITY DEFINER, fixed search_path)
--      so public user_metadata cannot create admin/ops profiles.
--   3. Creates public.protect_profiles_role() (SECURITY INVOKER) preventing
--      ordinary authenticated users from changing id, role, email, or privileged
--      account-state metadata keys (account_state, deletion_requested_at).
--   4. Replaces public.profiles RLS policies without hardcoded admin emails or
--      user_metadata.role trust.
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
      'Phase 4.3 profiles hardening migration aborted: required table public.profiles does not exist.'
      USING ERRCODE = '42P07';
  END IF;

  FOR v_req IN
    SELECT *
    FROM (VALUES
      ('id', ARRAY['uuid']),
      ('email', ARRAY['text', 'character varying']),
      ('full_name', ARRAY['text', 'character varying']),
      ('phone', ARRAY['text', 'character varying']),
      ('company', ARRAY['text', 'character varying']),
      ('role', ARRAY['text', 'character varying']),
      ('avatar_url', ARRAY['text', 'character varying']),
      ('metadata', ARRAY['jsonb'])
    ) AS req(col_name, allowed_types)
  LOOP
    SELECT c.data_type INTO v_actual_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'profiles'
      AND c.column_name = v_req.col_name;

    IF NOT FOUND THEN
      v_missing_columns := array_append(v_missing_columns, 'profiles.' || v_req.col_name);
    ELSIF NOT (v_actual_type = ANY(v_req.allowed_types)) THEN
      v_incompatible_columns := array_append(
        v_incompatible_columns,
        'profiles.' || v_req.col_name || ' (' || v_actual_type || ')'
      );
    END IF;
  END LOOP;

  IF array_length(v_missing_columns, 1) IS NOT NULL
     OR array_length(v_incompatible_columns, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'Phase 4.3 profiles hardening migration aborted. Missing columns: [%], Incompatible columns: [%]',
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

-- 3. Harden auth.users -> public.profiles provisioning trigger function
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_app_role TEXT;
  v_user_role TEXT;
  v_safe_role TEXT;
BEGIN
  v_app_role := NULLIF(lower(trim(COALESCE(NEW.raw_app_meta_data ->> 'role', ''))), '');
  v_user_role := NULLIF(lower(trim(COALESCE(NEW.raw_user_meta_data ->> 'role', ''))), '');

  -- Only server-controlled raw_app_meta_data may provision admin/ops.
  -- Public user_metadata may select only ordinary 'host' or 'brand' roles.
  v_safe_role := CASE
    WHEN v_app_role IN ('brand', 'host', 'admin', 'ops', 'user') THEN v_app_role
    WHEN v_user_role = 'host' THEN 'host'
    ELSE 'brand'
  END;

  INSERT INTO public.profiles (
    id,
    email,
    full_name,
    phone,
    company,
    role,
    avatar_url
  )
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(
      NULLIF(NEW.raw_user_meta_data ->> 'full_name', ''),
      NULLIF(NEW.raw_user_meta_data ->> 'name', ''),
      split_part(COALESCE(NEW.email, ''), '@', 1)
    ),
    COALESCE(NEW.raw_user_meta_data ->> 'phone', NEW.phone, ''),
    COALESCE(
      NULLIF(NEW.raw_user_meta_data ->> 'company', ''),
      NULLIF(NEW.raw_user_meta_data ->> 'company_name', ''),
      'Personal Account'
    ),
    v_safe_role,
    COALESCE(
      NULLIF(NEW.raw_user_meta_data ->> 'avatar_url', ''),
      NULLIF(NEW.raw_user_meta_data ->> 'picture', ''),
      ''
    )
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name),
    avatar_url = COALESCE(NULLIF(public.profiles.avatar_url, ''), EXCLUDED.avatar_url),
    updated_at = now();

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- 4. Protect public.profiles id, role, email, and server-controlled account-state metadata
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
       OR COALESCE(NEW.metadata, '{}'::jsonb) ? 'suspended_by' THEN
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
         IS DISTINCT FROM (COALESCE(OLD.metadata, '{}'::jsonb) -> 'suspended_by') THEN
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

-- 5. Hardened RLS policies & grants: public.profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users can view their own profile"
ON public.profiles FOR SELECT
TO authenticated
USING (
  auth.uid() = id
  OR public.is_trusted_admin_or_ops()
);

DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile"
ON public.profiles FOR UPDATE
TO authenticated
USING (
  auth.uid() = id
  OR public.is_trusted_admin_or_ops()
)
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    auth.uid() = id
    AND role IN ('brand', 'host', 'user')
  )
);

DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
CREATE POLICY "Users can insert their own profile"
ON public.profiles FOR INSERT
TO authenticated
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    auth.uid() = id
    AND role IN ('brand', 'host')
  )
);

REVOKE ALL ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

COMMIT;
