-- ==============================================================================
-- OTZ Phase 4.6 Migration 2: Reject Non-Restorable Restricted States in Suspension RPC
-- Scope:
--   1. Preflights public.profiles, public.audit_logs, and
--      public.otz_get_auth_user_state(UUID).
--   2. Replaces public.otz_toggle_account_suspension_with_audit(UUID, TEXT, TEXT)
--      to reject accounts whose existing account_state is any of:
--        'deletion_requested', 'deleted', 'disabled', 'banned', 'deactivated'
--      or that carry a non-empty metadata.deletion_requested_at.
--   3. Preserves FOR UPDATE locking, admin/ops & admin-target authorization,
--      targeted JSONB merge, atomic audit logging, and service_role-only grants.
-- ==============================================================================

BEGIN;

-- 1. Explicit preflight
DO $$
DECLARE
  v_missing TEXT[] := ARRAY[]::text[];
  v_incompatible TEXT[] := ARRAY[]::text[];
  v_req RECORD;
  v_actual_type TEXT;
BEGIN
  IF to_regclass('public.profiles') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.6 suspension hardening migration aborted: required table public.profiles does not exist.'
      USING ERRCODE = '42P07';
  END IF;

  IF to_regclass('public.audit_logs') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.6 suspension hardening migration aborted: required table public.audit_logs does not exist.'
      USING ERRCODE = '42P07';
  END IF;

  IF to_regprocedure('public.otz_get_auth_user_state(uuid)') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.6 suspension hardening migration aborted: required function public.otz_get_auth_user_state(uuid) does not exist.'
      USING ERRCODE = '42883';
  END IF;

  FOR v_req IN
    SELECT *
    FROM (VALUES
      ('profiles', 'id', ARRAY['uuid']),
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
      ('audit_logs', 'created_at', ARRAY['timestamp with time zone', 'timestamp without time zone'])
    ) AS req(tbl_name, col_name, allowed_types)
  LOOP
    SELECT c.data_type INTO v_actual_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = v_req.tbl_name
      AND c.column_name = v_req.col_name;

    IF NOT FOUND THEN
      v_missing := array_append(v_missing, v_req.tbl_name || '.' || v_req.col_name);
    ELSIF NOT (v_actual_type = ANY(v_req.allowed_types)) THEN
      v_incompatible := array_append(
        v_incompatible,
        v_req.tbl_name || '.' || v_req.col_name || ' (' || v_actual_type || ')'
      );
    END IF;
  END LOOP;

  IF array_length(v_missing, 1) IS NOT NULL
     OR array_length(v_incompatible, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      'Phase 4.6 suspension hardening migration aborted. Missing columns: [%], Incompatible: [%]',
      COALESCE(array_to_string(v_missing, ', '), ''),
      COALESCE(array_to_string(v_incompatible, ', '), '')
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 2. Replace atomic suspension/restoration RPC with strict restricted-state guard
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

  IF v_prev_state IN ('deletion_requested', 'deleted', 'disabled', 'banned', 'deactivated')
     OR NULLIF(trim(COALESCE(v_existing_meta ->> 'deletion_requested_at', '')), '') IS NOT NULL THEN
    RAISE EXCEPTION
      'Cannot suspend or restore an account in non-restorable state "%" or with an active deletion request.',
      v_prev_state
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

COMMIT;
