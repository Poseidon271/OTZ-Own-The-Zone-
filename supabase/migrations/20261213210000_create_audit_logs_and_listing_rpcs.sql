-- ==============================================================================
-- OTZ Phase 4 Migration: Persistent Audit Logs & Transactional Listing RPCs
-- Scope:
--   1. Creates public.audit_logs for persistent server-side audit trails.
--   2. Creates atomic PL/pgSQL RPCs so listing mutations and audit log inserts
--      execute within a single PostgreSQL transaction.
-- Safety:
--   - Relies on public.listings and public.is_listings_admin() from 20261211154500.
--   - Execute functions strictly via service_role from validated server routes.
--   - Does NOT modify existing operational records or unrelated tables.
-- ==============================================================================

BEGIN;

-- 1. Preflight check for pre-existing public.audit_logs compatibility
DO $$
DECLARE
  v_missing TEXT[] := ARRAY[]::text[];
  v_incompatible TEXT[] := ARRAY[]::text[];
  v_rec RECORD;
  v_expected RECORD;
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    FOR v_expected IN
      SELECT *
      FROM (VALUES
        ('id', ARRAY['text', 'character varying']),
        ('actor_id', ARRAY['text', 'character varying']),
        ('action', ARRAY['text', 'character varying']),
        ('entity', ARRAY['text', 'character varying']),
        ('entity_id', ARRAY['text', 'character varying']),
        ('before', ARRAY['jsonb']),
        ('after', ARRAY['jsonb']),
        ('metadata', ARRAY['jsonb']),
        ('timestamp', ARRAY['timestamp with time zone', 'timestamp without time zone']),
        ('created_at', ARRAY['timestamp with time zone', 'timestamp without time zone'])
      ) AS req(col_name, allowed_types)
    LOOP
      SELECT c.data_type INTO v_rec
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = 'audit_logs'
        AND c.column_name = v_expected.col_name;

      IF NOT FOUND THEN
        v_missing := array_append(v_missing, v_expected.col_name);
      ELSIF NOT (v_rec.data_type = ANY(v_expected.allowed_types)) THEN
        v_incompatible := array_append(
          v_incompatible,
          v_expected.col_name || ' (' || v_rec.data_type || ')'
        );
      END IF;
    END LOOP;

    IF array_length(v_missing, 1) IS NOT NULL OR array_length(v_incompatible, 1) IS NOT NULL THEN
      RAISE EXCEPTION
        'Existing public.audit_logs table is incompatible with Phase 4 migration. Missing columns: [%], Incompatible columns: [%]',
        array_to_string(v_missing, ', '),
        array_to_string(v_incompatible, ', ')
        USING ERRCODE = '42P07';
    END IF;
  END IF;
END;
$$;

-- 2. Persistent audit log table (compatible with legacy audit_logs.json shape)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id TEXT PRIMARY KEY DEFAULT ('aud-' || replace(gen_random_uuid()::text, '-', '')),
  actor_id TEXT NOT NULL CHECK (length(trim(actor_id)) > 0),
  action TEXT NOT NULL CHECK (length(trim(action)) > 0),
  entity TEXT NOT NULL CHECK (length(trim(entity)) > 0),
  entity_id TEXT,
  before JSONB,
  after JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),
  "timestamp" TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.audit_logs IS
  'Server-generated audit trail for operational OTZ state mutations.';

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_created_at
  ON public.audit_logs (entity, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created_at
  ON public.audit_logs (actor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created_at
  ON public.audit_logs (action, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view audit logs" ON public.audit_logs;
CREATE POLICY "Admins can view audit logs"
ON public.audit_logs FOR SELECT
TO authenticated
USING (public.is_listings_admin());

REVOKE ALL ON public.audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;

-- 3. Service-role guard for privileged transactional RPCs (SECURITY INVOKER)
CREATE OR REPLACE FUNCTION public.assert_listings_service_role()
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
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
END;
$$;

REVOKE ALL ON FUNCTION public.assert_listings_service_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_listings_service_role() TO service_role;

-- 4. Atomic host listing creation + audit log insertion
CREATE OR REPLACE FUNCTION public.otz_create_listing_with_audit(
  p_listing JSONB,
  p_actor_id TEXT
)
RETURNS public.listings
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $$
DECLARE
  v_row public.listings%ROWTYPE;
  v_clean_id TEXT;
BEGIN
  PERFORM public.assert_listings_service_role();

  IF p_listing IS NULL OR jsonb_typeof(p_listing) <> 'object' THEN
    RAISE EXCEPTION 'Invalid listing payload'
      USING ERRCODE = '22023';
  END IF;

  IF p_actor_id IS NULL OR length(trim(p_actor_id)) = 0 THEN
    RAISE EXCEPTION 'Actor ID is required'
      USING ERRCODE = '22023';
  END IF;

  v_clean_id := NULLIF(trim(COALESCE(p_listing ->> 'id', '')), '');
  IF v_clean_id IS NULL THEN
    RAISE EXCEPTION 'Listing ID is required'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.listings (
    id,
    group_id,
    owner_account_id,
    owner_user_id,
    owner_company,
    media_type,
    title,
    parent_network,
    specs,
    image_url,
    geography,
    niche_tags,
    language,
    formats,
    visibility_metric,
    reach_source,
    reach_date,
    price_band,
    raw_price,
    sponsorship_tiers,
    event_date,
    state,
    verified,
    is_otz_original,
    rejection_reason,
    metadata
  )
  VALUES (
    v_clean_id,
    NULLIF(trim(COALESCE(p_listing ->> 'group_id', '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_listing ->> 'owner_account_id', '')), ''), 'acc-ops-1'),
    CASE
      WHEN NULLIF(trim(COALESCE(p_listing ->> 'owner_user_id', '')), '') IS NOT NULL
      THEN trim(p_listing ->> 'owner_user_id')::uuid
      ELSE NULL
    END,
    NULLIF(trim(COALESCE(p_listing ->> 'owner_company', '')), ''),
    p_listing ->> 'media_type',
    p_listing ->> 'title',
    COALESCE(p_listing ->> 'parent_network', ''),
    NULLIF(p_listing ->> 'specs', ''),
    NULLIF(p_listing ->> 'image_url', ''),
    COALESCE(NULLIF(p_listing -> 'geography', 'null'::jsonb), '[]'::jsonb),
    COALESCE(NULLIF(p_listing -> 'niche_tags', 'null'::jsonb), '[]'::jsonb),
    COALESCE(NULLIF(p_listing -> 'language', 'null'::jsonb), '["English"]'::jsonb),
    COALESCE(NULLIF(p_listing -> 'formats', 'null'::jsonb), '[]'::jsonb),
    COALESCE(p_listing ->> 'visibility_metric', ''),
    COALESCE(NULLIF(p_listing ->> 'reach_source', ''), 'Platform Insights'),
    NULLIF(p_listing ->> 'reach_date', ''),
    COALESCE(p_listing ->> 'price_band', ''),
    (p_listing ->> 'raw_price')::numeric(12, 2),
    COALESCE(NULLIF(p_listing -> 'sponsorship_tiers', 'null'::jsonb), '[]'::jsonb),
    NULLIF(p_listing ->> 'event_date', ''),
    'submitted',
    false,
    false,
    NULL,
    COALESCE(NULLIF(p_listing -> 'metadata', 'null'::jsonb), '{}'::jsonb)
  )
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity,
    entity_id,
    before,
    after
  )
  VALUES (
    trim(p_actor_id),
    'submit_host_listing',
    'listings',
    v_row.id,
    NULL,
    jsonb_build_object(
      'id', v_row.id,
      'state', v_row.state,
      'verified', v_row.verified,
      'owner_account_id', v_row.owner_account_id,
      'owner_user_id', v_row.owner_user_id
    )
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.otz_create_listing_with_audit(JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_create_listing_with_audit(JSONB, TEXT) TO service_role;

-- 5. Atomic admin listing moderation (publish / reject) + audit log insertion
CREATE OR REPLACE FUNCTION public.otz_moderate_listing_with_audit(
  p_id TEXT,
  p_state TEXT,
  p_verified BOOLEAN,
  p_rejection_reason TEXT,
  p_actor_id TEXT,
  p_action TEXT
)
RETURNS public.listings
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $$
DECLARE
  v_before public.listings%ROWTYPE;
  v_after public.listings%ROWTYPE;
  v_clean_reason TEXT;
  v_clean_action TEXT;
  v_final_verified BOOLEAN;
BEGIN
  PERFORM public.assert_listings_service_role();

  IF p_id IS NULL OR length(trim(p_id)) = 0 THEN
    RAISE EXCEPTION 'Listing ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_actor_id IS NULL OR length(trim(p_actor_id)) = 0 THEN
    RAISE EXCEPTION 'Actor ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_state NOT IN ('published', 'rejected') THEN
    RAISE EXCEPTION 'Unsupported moderation state: %', p_state
      USING ERRCODE = '22023';
  END IF;

  v_clean_action := NULLIF(trim(COALESCE(p_action, '')), '');

  IF p_state = 'published' THEN
    IF v_clean_action IS DISTINCT FROM 'publish_listing' THEN
      RAISE EXCEPTION 'Action must be publish_listing when publishing'
        USING ERRCODE = '22023';
    END IF;
    IF p_verified IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'p_verified must be true when publishing'
        USING ERRCODE = '22023';
    END IF;
    v_final_verified := true;
    v_clean_reason := NULL;
  ELSE
    IF v_clean_action IS DISTINCT FROM 'reject_listing' THEN
      RAISE EXCEPTION 'Action must be reject_listing when rejecting'
        USING ERRCODE = '22023';
    END IF;
    IF p_verified IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'p_verified must be false when rejecting'
        USING ERRCODE = '22023';
    END IF;
    v_final_verified := false;
    v_clean_reason := NULLIF(trim(COALESCE(p_rejection_reason, '')), '');
    IF v_clean_reason IS NULL THEN
      RAISE EXCEPTION 'Rejection reason is required'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT * INTO v_before
  FROM public.listings
  WHERE id = trim(p_id)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found: %', p_id
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.listings
  SET
    state = p_state,
    verified = v_final_verified,
    rejection_reason = v_clean_reason
  WHERE id = v_before.id
  RETURNING * INTO v_after;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity,
    entity_id,
    before,
    after
  )
  VALUES (
    trim(p_actor_id),
    v_clean_action,
    'listings',
    v_after.id,
    jsonb_build_object(
      'state', v_before.state,
      'verified', v_before.verified,
      'rejection_reason', v_before.rejection_reason
    ),
    jsonb_build_object(
      'state', v_after.state,
      'verified', v_after.verified,
      'rejection_reason', v_after.rejection_reason
    )
  );

  RETURN v_after;
END;
$$;

REVOKE ALL ON FUNCTION public.otz_moderate_listing_with_audit(TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_moderate_listing_with_audit(TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT) TO service_role;

-- 6. Atomic bulk CSV import + single audit log insertion
CREATE OR REPLACE FUNCTION public.otz_bulk_import_listings_with_audit(
  p_listings JSONB,
  p_actor_id TEXT
)
RETURNS SETOF public.listings
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $$
DECLARE
  v_ids TEXT[];
BEGIN
  PERFORM public.assert_listings_service_role();

  IF p_listings IS NULL OR jsonb_typeof(p_listings) <> 'array' OR jsonb_array_length(p_listings) = 0 THEN
    RAISE EXCEPTION 'Listings batch must be a non-empty JSON array'
      USING ERRCODE = '22023';
  END IF;

  IF p_actor_id IS NULL OR length(trim(p_actor_id)) = 0 THEN
    RAISE EXCEPTION 'Actor ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_listings) AS r(id TEXT)
    WHERE NULLIF(trim(COALESCE(r.id, '')), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Every bulk import record must contain a non-empty listing ID'
      USING ERRCODE = '22023';
  END IF;

  WITH inserted AS (
    INSERT INTO public.listings (
      id,
      group_id,
      owner_account_id,
      owner_user_id,
      owner_company,
      media_type,
      title,
      parent_network,
      specs,
      image_url,
      geography,
      niche_tags,
      language,
      formats,
      visibility_metric,
      reach_source,
      reach_date,
      price_band,
      raw_price,
      sponsorship_tiers,
      event_date,
      state,
      verified,
      is_otz_original,
      rejection_reason,
      metadata
    )
    SELECT
      trim(r.id),
      NULLIF(trim(COALESCE(r.group_id, '')), ''),
      COALESCE(NULLIF(trim(COALESCE(r.owner_account_id, '')), ''), 'acc-ops-1'),
      r.owner_user_id,
      NULLIF(trim(COALESCE(r.owner_company, '')), ''),
      r.media_type,
      r.title,
      COALESCE(r.parent_network, ''),
      NULLIF(r.specs, ''),
      NULLIF(r.image_url, ''),
      COALESCE(NULLIF(r.geography, 'null'::jsonb), '[]'::jsonb),
      COALESCE(NULLIF(r.niche_tags, 'null'::jsonb), '[]'::jsonb),
      COALESCE(NULLIF(r.language, 'null'::jsonb), '["English"]'::jsonb),
      COALESCE(NULLIF(r.formats, 'null'::jsonb), '[]'::jsonb),
      COALESCE(r.visibility_metric, ''),
      COALESCE(NULLIF(r.reach_source, ''), 'Platform Insights'),
      NULLIF(r.reach_date, ''),
      COALESCE(r.price_band, ''),
      r.raw_price,
      COALESCE(NULLIF(r.sponsorship_tiers, 'null'::jsonb), '[]'::jsonb),
      NULLIF(r.event_date, ''),
      'published',
      true,
      COALESCE(r.is_otz_original, false),
      NULL,
      COALESCE(NULLIF(r.metadata, 'null'::jsonb), '{}'::jsonb)
    FROM jsonb_to_recordset(p_listings) AS r(
      id TEXT,
      group_id TEXT,
      owner_account_id TEXT,
      owner_user_id UUID,
      owner_company TEXT,
      media_type TEXT,
      title TEXT,
      parent_network TEXT,
      specs TEXT,
      image_url TEXT,
      geography JSONB,
      niche_tags JSONB,
      language JSONB,
      formats JSONB,
      visibility_metric TEXT,
      reach_source TEXT,
      reach_date TEXT,
      price_band TEXT,
      raw_price NUMERIC(12, 2),
      sponsorship_tiers JSONB,
      event_date TEXT,
      is_otz_original BOOLEAN,
      metadata JSONB
    )
    RETURNING *
  )
  SELECT array_agg(id) INTO v_ids FROM inserted;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity,
    entity_id,
    before,
    after
  )
  VALUES (
    trim(p_actor_id),
    'csv_bulk_import',
    'listings',
    NULL,
    NULL,
    jsonb_build_object(
      'count', COALESCE(array_length(v_ids, 1), 0),
      'ids', to_jsonb(COALESCE(v_ids, ARRAY[]::text[]))
    )
  );

  RETURN QUERY
  SELECT l.*
  FROM public.listings l
  WHERE l.id = ANY(COALESCE(v_ids, ARRAY[]::text[]));
END;
$$;

REVOKE ALL ON FUNCTION public.otz_bulk_import_listings_with_audit(JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_bulk_import_listings_with_audit(JSONB, TEXT) TO service_role;

COMMIT;
