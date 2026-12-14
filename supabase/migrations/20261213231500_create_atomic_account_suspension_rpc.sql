-- ==============================================================================
-- OTZ Phase 4.4 Migration 2: Atomic Account Suspension & Audit RPC
-- Scope:
--   1. Preflights existence and column compatibility for public.profiles and
--      public.audit_logs. Aborts cleanly with ERRCODE 42P07 on mismatch.
--   2. Creates public.otz_toggle_account_suspension_with_audit(UUID, TEXT, TEXT)
--      executing profile lock (SELECT ... FOR UPDATE), policy enforcement,
--      targeted JSONB metadata merge, and audit log insert in one transaction.
-- Security:
--   - SECURITY INVOKER with fixed search_path = public, auth.
--   - Enforces service_role execution + explicit server-verified actor role.
--   - Only admin may suspend/restore admin accounts (ops cannot touch admin).
--   - Rejects self-suspension and accounts with deletion_requested /
--     deletion_requested_at set.
--   - Revoked from PUBLIC, anon, authenticated; granted only to service_role.
-- ==============================================================================

BEGIN;

-- 1. Preflight public.profiles and public.audit_logs compatibility
DO $$
DECLARE
  v_missing TEXT[] := ARRAY[]::text[];
  v_incompatible TEXT[] := ARRAY[]::text[];
  v_req RECORD;
  v_actual_type TEXT;
BEGIN
  IF to_regclass('public.profiles') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.4 atomic suspension RPC migration aborted: required table public.profiles does not exist.'
      USING ERRCODE = '42P07';
  END IF;

  IF to_regclass('public.audit_logs') IS NULL THEN
    RAISE EXCEPTION
      'Phase 4.4 atomic suspension RPC migration aborted: required table public.audit_logs does not exist.'
      USING ERRCODE = '42P07';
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
      'Schema is incompatible with Phase 4.4 atomic suspension RPC. Missing columns: [%], Incompatible columns: [%]',
      COALESCE(array_to_string(v_missing, ', '), ''),
      COALESCE(array_to_string(v_incompatible, ', '), '')
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 2. Atomic profile suspension/restoration + audit log RPC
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
  -- Service-role execution guard (matches assert_listings_service_role)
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

  IF p_target_id::text = v_actor_id THEN
    RAISE EXCEPTION 'Cannot suspend your own active administrator account.'
      USING ERRCODE = '22023';
  END IF;

  -- Lock target profile row to serialize concurrent state transitions
  SELECT p.id, p.role, p.metadata
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = p_target_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found.'
      USING ERRCODE = 'P0002';
  END IF;

  v_target_role := lower(trim(COALESCE(v_profile.role, 'brand')));
  IF v_target_role = 'admin' AND v_actor_role <> 'admin' THEN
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

  -- Targeted merge: only updates suspension/restoration keys, preserving unrelated concurrent keys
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
    jsonb_build_object('state', v_prev_state, 'role', v_target_role),
    jsonb_build_object('state', v_next_state, 'role', v_target_role),
    jsonb_build_object('actor_role', v_actor_role),
    v_now,
    v_now
  )
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'id', p_target_id::text,
    'role', v_target_role,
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
