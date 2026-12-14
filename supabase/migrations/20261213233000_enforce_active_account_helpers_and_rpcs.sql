-- ==============================================================================
-- OTZ Phase 4.5 Migration 1: Database-Level Active Account Enforcement & Atomic RPCS
-- Scope:
--   1. Preflights public.profiles, public.audit_logs, public.listings,
--      public.brand_requests, and public.vendor_submissions cleanly (ERRCODE 42P07).
--   2. Creates non-recursive SECURITY DEFINER helper public.is_active_account()
--      rejecting suspended, deletion_requested, other restricted account states,
--      non-empty deletion_requested_at, and active auth.users bans.
--   3. Updates public.is_trusted_admin_or_ops() and public.is_listings_admin()
--      so suspended/deletion-requested privileged JWTs lose admin/ops access.
--   4. Hardens public.protect_profiles_role() by removing the
--      is_trusted_admin_or_ops() trigger bypass so only service_role may
--      mutate roles or account-state/suspension/restoration metadata.
--   5. Updates RLS policies on public.profiles, public.listings,
--      public.brand_requests, and public.vendor_submissions to require
--      public.is_active_account() for authenticated actions.
--   6. Updates public.otz_toggle_account_suspension_with_audit(UUID, TEXT, TEXT)
--      to check authoritative auth.users.raw_app_meta_data.role as well as
--      profiles.role and case-insensitive self-suspension guard.
--   7. Creates atomic public.otz_request_account_deletion_with_audit(UUID)
--      for safe concurrent JSONB metadata merge + audit trail.
-- ==============================================================================

BEGIN;

-- 1. Explicit schema compatibility preflight
DO $$
DECLARE
  v_missing_tables TEXT[] := ARRAY[]::text[];
  v_missing_columns TEXT[] := ARRAY[]::text[];
  v_incompatible TEXT[] := ARRAY[]::text[];
  v_tbl TEXT;
  v_req RECORD;
  v_actual_type TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'profiles',
    'audit_logs',
    'listings',
    'brand_requests',
    'vendor_submissions'
  ]
  LOOP
    IF to_regclass('public.' || v_tbl) IS NULL THEN
      v_missing_tables := array_append(v_missing_tables, 'public.' || v_tbl);
    END IF;
  END LOOP;

  FOR v_req IN
    SELECT *
    FROM (VALUES
      ('profiles', 'id', ARRAY['uuid']),
      ('profiles', 'email', ARRAY['text', 'character varying']),
      ('profiles', 'role', ARRAY['text', 'character varying']),
      ('profiles', 'metadata', ARRAY['jsonb']),
      ('audit_logs', 'id', ARRAY['text', 'character varying']),
      ('audit_logs', 'actor_id', ARRAY['text', 'character varying']),
      ('audit_logs', 'action', ARRAY['text', 'character varying']),
      ('audit_logs', 'entity', ARRAY['text', 'character varying']),
      ('audit_logs', 'entity_id', ARRAY['text', 'character varying']),
      ('audit_logs', 'before', ARRAY['jsonb']),
      ('audit_logs', 'after', ARRAY['jsonb']),
      ('audit_logs', 'metadata', ARRAY['jsonb']),
      ('audit_logs', 'timestamp', ARRAY['timestamp with time zone', 'timestamp without time zone']),
      ('audit_logs', 'created_at', ARRAY['timestamp with time zone', 'timestamp without time zone']),
      ('listings', 'id', ARRAY['text', 'character varying']),
      ('listings', 'owner_user_id', ARRAY['uuid']),
      ('listings', 'state', ARRAY['text', 'character varying']),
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
    ) AS req(tbl_name, col_name, allowed_types)
  LOOP
    IF to_regclass('public.' || v_req.tbl_name) IS NOT NULL THEN
      SELECT c.data_type INTO v_actual_type
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = v_req.tbl_name
        AND c.column_name = v_req.col_name;

      IF NOT FOUND THEN
        v_missing_columns := array_append(v_missing_columns, v_req.tbl_name || '.' || v_req.col_name);
      ELSIF NOT (v_actual_type = ANY(v_req.allowed_types)) THEN
        v_incompatible := array_append(
          v_incompatible,
          v_req.tbl_name || '.' || v_req.col_name || ' (' || v_actual_type || ')'
        );
      END IF;
    END IF;
  END LOOP;

  IF array_length(v_missing_tables, 1) IS NOT NULL
     OR array_length(v_missing_columns, 1) IS NOT NULL
     OR array_length(v_incompatible, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'Phase 4.5 active-account enforcement migration aborted. Missing tables: [%], Missing columns: [%], Incompatible: [%]',
      COALESCE(array_to_string(v_missing_tables, ', '), ''),
      COALESCE(array_to_string(v_missing_columns, ', '), ''),
      COALESCE(array_to_string(v_incompatible, ', '), '')
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 2. Non-recursive SECURITY DEFINER active-account check for current auth.uid()
--    Takes zero parameters so callers cannot probe arbitrary user IDs.
--    Bypasses RLS cleanly on public.profiles without recursion.
CREATE OR REPLACE FUNCTION public.is_active_account()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID;
  v_banned_until TIMESTAMPTZ;
  v_profile_meta JSONB;
  v_state TEXT;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT u.banned_until, p.metadata
  INTO v_banned_until, v_profile_meta
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.id = v_uid;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_banned_until IS NOT NULL AND v_banned_until > now() THEN
    RETURN FALSE;
  END IF;

  IF v_profile_meta IS NOT NULL AND jsonb_typeof(v_profile_meta) = 'object' THEN
    v_state := lower(trim(COALESCE(v_profile_meta ->> 'account_state', '')));
    IF v_state IN ('suspended', 'deletion_requested', 'deleted', 'disabled', 'banned', 'deactivated') THEN
      RETURN FALSE;
    END IF;
    IF NULLIF(trim(COALESCE(v_profile_meta ->> 'deletion_requested_at', '')), '') IS NOT NULL THEN
      RETURN FALSE;
    END IF;
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_active_account() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_account() TO anon, authenticated, service_role;

-- 3. Trusted admin/ops authorization helpers (active account + app_metadata ONLY)
CREATE OR REPLACE FUNCTION public.is_trusted_admin_or_ops()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, auth
AS $$
  SELECT
    COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'ops')
    AND public.is_active_account();
$$;

REVOKE ALL ON FUNCTION public.is_trusted_admin_or_ops() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_trusted_admin_or_ops() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_listings_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, auth
AS $$
  SELECT
    COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'ops')
    AND public.is_active_account();
$$;

REVOKE ALL ON FUNCTION public.is_listings_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_listings_admin() TO anon, authenticated, service_role;

-- 4. Private helper for service_role RPCs to inspect authoritative auth.users claims
CREATE OR REPLACE FUNCTION public.otz_get_auth_user_state(p_user_id UUID)
RETURNS TABLE(email TEXT, app_role TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT (
    current_user = 'service_role'
    OR COALESCE(auth.role(), '') = 'service_role'
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND COALESCE(auth.jwt() ->> 'role', '') NOT IN ('anon', 'authenticated')
    )
  ) THEN
    RAISE EXCEPTION 'Privileged service-role execution required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    u.email::text,
    lower(trim(COALESCE(u.raw_app_meta_data ->> 'role', '')))::text
  FROM auth.users u
  WHERE u.id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.otz_get_auth_user_state(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_get_auth_user_state(UUID) TO service_role;

-- 5. Hardened protect_profiles_role(): NO is_trusted_admin_or_ops() bypass!
--    Only service_role / privileged backend sessions may modify roles, email,
--    id, or account-state/suspension/restoration metadata.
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
     ) THEN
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

-- 6. RLS policies requiring active accounts across public.profiles, public.listings,
--    public.brand_requests, and public.vendor_submissions

-- 6a. public.profiles
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users can view their own profile"
ON public.profiles FOR SELECT
TO authenticated
USING (
  (auth.uid() = id AND public.is_active_account())
  OR public.is_trusted_admin_or_ops()
);

DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile"
ON public.profiles FOR UPDATE
TO authenticated
USING (
  (auth.uid() = id AND public.is_active_account())
  OR public.is_trusted_admin_or_ops()
)
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    auth.uid() = id
    AND public.is_active_account()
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
    AND public.is_active_account()
    AND role IN ('brand', 'host')
  )
);

-- 6b. public.listings (public published read remains open; authenticated owner/admin writes & non-published reads require active account)
DROP POLICY IF EXISTS "Owners and admins can view non-published listings" ON public.listings;
CREATE POLICY "Owners and admins can view non-published listings"
ON public.listings FOR SELECT
TO authenticated
USING (
  (owner_user_id = auth.uid() AND public.is_active_account())
  OR public.is_listings_admin()
);

DROP POLICY IF EXISTS "Owners can edit own submitted listings" ON public.listings;
CREATE POLICY "Owners can edit own submitted listings"
ON public.listings FOR UPDATE
TO authenticated
USING (
  owner_user_id = auth.uid()
  AND public.is_active_account()
  AND state = 'submitted'
)
WITH CHECK (
  owner_user_id = auth.uid()
  AND public.is_active_account()
  AND state = 'submitted'
  AND verified = false
  AND is_otz_original = false
  AND rejection_reason IS NULL
);

-- 6c. public.brand_requests
DROP POLICY IF EXISTS "Public can submit brand requests" ON public.brand_requests;
CREATE POLICY "Public can submit brand requests"
ON public.brand_requests FOR INSERT
TO anon, authenticated
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    (auth.uid() IS NULL OR public.is_active_account())
    AND (user_id IS NULL OR user_id = auth.uid())
    AND status = 'New'
    AND admin_notes IS NULL
  )
);

DROP POLICY IF EXISTS "Users can view their own brand requests" ON public.brand_requests;
CREATE POLICY "Users can view their own brand requests"
ON public.brand_requests FOR SELECT
TO authenticated
USING (
  (
    public.is_active_account()
    AND (
      auth.uid() = user_id
      OR (
        NULLIF(lower(trim(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
        AND NULLIF(lower(trim(COALESCE(email, ''))), '') IS NOT NULL
        AND lower(trim(email)) = lower(trim(auth.jwt() ->> 'email'))
      )
    )
  )
  OR public.is_trusted_admin_or_ops()
);

-- 6d. public.vendor_submissions
DROP POLICY IF EXISTS "Public can submit vendor applications" ON public.vendor_submissions;
CREATE POLICY "Public can submit vendor applications"
ON public.vendor_submissions FOR INSERT
TO anon, authenticated
WITH CHECK (
  public.is_trusted_admin_or_ops()
  OR (
    (auth.uid() IS NULL OR public.is_active_account())
    AND (user_id IS NULL OR user_id = auth.uid())
    AND status = 'New'
    AND notes IS NULL
  )
);

DROP POLICY IF EXISTS "Users can view their own vendor submissions" ON public.vendor_submissions;
CREATE POLICY "Users can view their own vendor submissions"
ON public.vendor_submissions FOR SELECT
TO authenticated
USING (
  (
    public.is_active_account()
    AND (
      auth.uid() = user_id
      OR (
        NULLIF(lower(trim(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
        AND NULLIF(lower(trim(COALESCE(email, ''))), '') IS NOT NULL
        AND lower(trim(email)) = lower(trim(auth.jwt() ->> 'email'))
      )
    )
  )
  OR public.is_trusted_admin_or_ops()
);

-- 7. Updated atomic suspension RPC: verifies BOTH auth.users.raw_app_meta_data.role
--    and profiles.role for admin-target protection, with case-insensitive self-check
CREATE OR REPLACE FUNCTION public.otz_toggle_account_suspension_with_audit(
  p_target_id UUID,
  p_actor_id TEXT,
  p_actor_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $$
DECLARE
  v_actor_id TEXT;
  v_actor_role TEXT;
  v_profile RECORD;
  v_target_role TEXT;
  v_auth_app_role TEXT := '';
  v_effective_target_role TEXT;
  v_existing_meta JSONB;
  v_prev_state TEXT;
  v_next_state TEXT;
  v_patch_meta JSONB;
  v_next_meta JSONB;
  v_audit_action TEXT;
  v_audit_id TEXT;
  v_now TIMESTAMPTZ;
  v_now_iso TEXT;
BEGIN
  IF NOT (
    current_user = 'service_role'
    OR COALESCE(auth.role(), '') = 'service_role'
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND COALESCE(auth.jwt() ->> 'role', '') NOT IN ('anon', 'authenticated')
    )
  ) THEN
    RAISE EXCEPTION 'Privileged service-role execution required'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_id IS NULL THEN
    RAISE EXCEPTION 'Target account ID is required.'
      USING ERRCODE = '22023';
  END IF;

  v_actor_id := NULLIF(trim(COALESCE(p_actor_id, '')), '');
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Actor ID is required.'
      USING ERRCODE = '22023';
  END IF;

  v_actor_role := lower(trim(COALESCE(p_actor_role, '')));
  IF v_actor_role NOT IN ('admin', 'ops') THEN
    RAISE EXCEPTION 'Only trusted admin or ops accounts can toggle suspension.'
      USING ERRCODE = '42501';
  END IF;

  IF lower(p_target_id::text) = lower(v_actor_id) THEN
    RAISE EXCEPTION 'Cannot suspend your own active administrator account.'
      USING ERRCODE = '22023';
  END IF;

  SELECT p.id, p.role, p.metadata
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = p_target_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(s.app_role, '')
  INTO v_auth_app_role
  FROM public.otz_get_auth_user_state(p_target_id) s;

  v_target_role := lower(trim(COALESCE(v_profile.role, 'brand')));
  v_auth_app_role := lower(trim(COALESCE(v_auth_app_role, '')));
  v_effective_target_role := CASE
    WHEN v_auth_app_role IN ('admin', 'ops') THEN v_auth_app_role
    ELSE v_target_role
  END;

  IF (v_target_role = 'admin' OR v_auth_app_role = 'admin')
     AND v_actor_role <> 'admin' THEN
    RAISE EXCEPTION 'Only administrators may suspend or restore administrator accounts.'
      USING ERRCODE = '42501';
  END IF;

  v_existing_meta := CASE
    WHEN v_profile.metadata IS NOT NULL AND jsonb_typeof(v_profile.metadata) = 'object'
      THEN v_profile.metadata
    ELSE '{}'::jsonb
  END;

  v_prev_state := COALESCE(
    NULLIF(lower(trim(COALESCE(v_existing_meta ->> 'account_state', ''))), ''),
    'verified'
  );

  IF v_prev_state = 'deletion_requested'
     OR NULLIF(trim(COALESCE(v_existing_meta ->> 'deletion_requested_at', '')), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot suspend or restore an account with an active deletion request.'
      USING ERRCODE = '22023';
  END IF;

  v_next_state := CASE WHEN v_prev_state = 'suspended' THEN 'verified' ELSE 'suspended' END;
  v_audit_action := CASE WHEN v_next_state = 'suspended' THEN 'suspend_account' ELSE 'restore_account' END;
  v_now := now();
  v_now_iso := to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  IF v_next_state = 'suspended' THEN
    v_patch_meta := jsonb_build_object(
      'account_state', 'suspended',
      'suspended_at', v_now_iso,
      'suspended_by', v_actor_id
    );
  ELSE
    v_patch_meta := jsonb_build_object(
      'account_state', 'verified',
      'restored_at', v_now_iso,
      'restored_by', v_actor_id
    );
  END IF;

  v_next_meta := v_existing_meta || v_patch_meta;

  UPDATE public.profiles
  SET metadata = v_next_meta
  WHERE id = p_target_id;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity,
    entity_id,
    before,
    after,
    metadata,
    "timestamp",
    created_at
  )
  VALUES (
    v_actor_id,
    v_audit_action,
    'accounts',
    p_target_id::text,
    jsonb_build_object('state', v_prev_state, 'role', v_effective_target_role),
    jsonb_build_object('state', v_next_state, 'role', v_effective_target_role),
    jsonb_build_object('actor_role', v_actor_role),
    v_now,
    v_now
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'id', p_target_id::text,
    'role', v_effective_target_role,
    'previous_state', v_prev_state,
    'state', v_next_state,
    'metadata', v_next_meta,
    'audit_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.otz_toggle_account_suspension_with_audit(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_toggle_account_suspension_with_audit(UUID, TEXT, TEXT)
  TO service_role;

-- 8. Atomic DPDP deletion-request RPC (locked JSONB merge + audit log)
CREATE OR REPLACE FUNCTION public.otz_request_account_deletion_with_audit(
  p_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $$
DECLARE
  v_profile RECORD;
  v_existing_meta JSONB;
  v_prev_state TEXT;
  v_next_meta JSONB;
  v_now TIMESTAMPTZ := now();
  v_now_iso TEXT := to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_auth_email TEXT;
  v_audit_id TEXT;
BEGIN
  IF NOT (
    current_user = 'service_role'
    OR COALESCE(auth.role(), '') = 'service_role'
    OR (
      current_user IN ('postgres', 'supabase_admin')
      AND COALESCE(auth.jwt() ->> 'role', '') NOT IN ('anon', 'authenticated')
    )
  ) THEN
    RAISE EXCEPTION 'Privileged service-role execution required'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT p.id, p.role, p.metadata
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT s.email
    INTO v_auth_email
    FROM public.otz_get_auth_user_state(p_user_id) s;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Account not found.'
        USING ERRCODE = 'P0002';
    END IF;

    v_prev_state := 'verified';
    v_next_meta := jsonb_build_object(
      'account_state', 'deletion_requested',
      'deletion_requested_at', v_now_iso
    );

    INSERT INTO public.profiles (id, email, role, metadata)
    VALUES (p_user_id, COALESCE(v_auth_email, ''), 'brand', v_next_meta)
    ON CONFLICT (id) DO UPDATE
      SET metadata = (
        CASE
          WHEN public.profiles.metadata IS NOT NULL AND jsonb_typeof(public.profiles.metadata) = 'object'
            THEN public.profiles.metadata
          ELSE '{}'::jsonb
        END
      ) || v_next_meta;
  ELSE
    v_existing_meta := CASE
      WHEN v_profile.metadata IS NOT NULL AND jsonb_typeof(v_profile.metadata) = 'object'
        THEN v_profile.metadata
      ELSE '{}'::jsonb
    END;

    v_prev_state := COALESCE(
      NULLIF(lower(trim(COALESCE(v_existing_meta ->> 'account_state', ''))), ''),
      'verified'
    );

    v_next_meta := v_existing_meta || jsonb_build_object(
      'account_state', 'deletion_requested',
      'deletion_requested_at', v_now_iso
    );

    UPDATE public.profiles
    SET metadata = v_next_meta
    WHERE id = p_user_id;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity,
    entity_id,
    before,
    after,
    metadata,
    "timestamp",
    created_at
  )
  VALUES (
    p_user_id::text,
    'request_account_deletion',
    'accounts',
    p_user_id::text,
    jsonb_build_object('state', v_prev_state),
    jsonb_build_object('state', 'deletion_requested', 'deletion_requested_at', v_now_iso),
    '{}'::jsonb,
    v_now,
    v_now
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'id', p_user_id::text,
    'state', 'deletion_requested',
    'deletion_requested_at', v_now_iso,
    'metadata', v_next_meta,
    'audit_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.otz_request_account_deletion_with_audit(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_request_account_deletion_with_audit(UUID)
  TO service_role;

COMMIT;
