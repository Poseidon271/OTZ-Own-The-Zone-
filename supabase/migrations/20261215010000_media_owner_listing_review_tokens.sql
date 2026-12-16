-- ============================================================================
-- OTZ Media Owner Listing Review, Request-More-Information, Resubmission & Approval
-- Forward-only, additive, backward-compatible migration.
-- Preserves all existing listings, vendor onboarding, and RLS policies.
-- ============================================================================

-- 1. Extend public.listings for resubmitted state, review history, and notification tracking
DO $$
BEGIN
  IF to_regclass('public.listings') IS NOT NULL THEN
    ALTER TABLE public.listings
      ADD COLUMN IF NOT EXISTS resubmitted_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS review_history JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS notification_status TEXT NOT NULL DEFAULT 'not_sent',
      ADD COLUMN IF NOT EXISTS notification_error TEXT,
      ADD COLUMN IF NOT EXISTS notification_sent_at TIMESTAMPTZ;

    ALTER TABLE public.listings
      DROP CONSTRAINT IF EXISTS listings_state_check;
    ALTER TABLE public.listings
      ADD CONSTRAINT listings_state_check
      CHECK (
        state IN (
          'submitted',
          'under_review',
          'changes_requested',
          'resubmitted',
          'published',
          'rejected',
          'archived',
          'draft'
        )
      );

    ALTER TABLE public.listings
      DROP CONSTRAINT IF EXISTS listings_review_history_array_check;
    ALTER TABLE public.listings
      ADD CONSTRAINT listings_review_history_array_check
      CHECK (jsonb_typeof(review_history) = 'array');

    ALTER TABLE public.listings
      DROP CONSTRAINT IF EXISTS listings_notification_status_check;
    ALTER TABLE public.listings
      ADD CONSTRAINT listings_notification_status_check
      CHECK (notification_status IN ('not_sent', 'sent', 'failed'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_listings_state_updated
  ON public.listings (state, updated_at DESC);

-- Protect new moderation/history/notification columns on public.listings from non-admin mutations
CREATE OR REPLACE FUNCTION public.protect_listings_moderation_fields()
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
     OR public.is_listings_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.owner_account_id IS DISTINCT FROM OLD.owner_account_id
     OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     OR NEW.vendor_submission_id IS DISTINCT FROM OLD.vendor_submission_id
     OR NEW.state IS DISTINCT FROM OLD.state
     OR NEW.verified IS DISTINCT FROM OLD.verified
     OR NEW.is_otz_original IS DISTINCT FROM OLD.is_otz_original
     OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
     OR NEW.changes_requested_reason IS DISTINCT FROM OLD.changes_requested_reason
     OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.resubmitted_at IS DISTINCT FROM OLD.resubmitted_at
     OR NEW.review_history IS DISTINCT FROM OLD.review_history
     OR NEW.notification_status IS DISTINCT FROM OLD.notification_status
     OR NEW.notification_error IS DISTINCT FROM OLD.notification_error
     OR NEW.notification_sent_at IS DISTINCT FROM OLD.notification_sent_at THEN
    RAISE EXCEPTION 'Unauthorized modification of moderation or ownership fields on public.listings'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

-- 2. Server-only single-use expiring tokens for media-owner listing updates (SHA-256 hash only)
CREATE TABLE IF NOT EXISTS public.listing_update_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id TEXT NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  owner_account_id TEXT NOT NULL,
  owner_email TEXT NOT NULL CHECK (length(trim(owner_email)) > 0),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(trim(token_hash)) >= 32),
  requested_message TEXT NOT NULL CHECK (length(trim(requested_message)) > 0),
  requested_fields JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(requested_fields) = 'array'),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_listing_update_tokens_listing
  ON public.listing_update_tokens (listing_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listing_update_tokens_expires
  ON public.listing_update_tokens (expires_at);

ALTER TABLE public.listing_update_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.listing_update_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.listing_update_tokens TO service_role;

-- 3. Update otz_moderate_listing_with_audit (preserves exact 6-arg signature) to support resubmitted & review_history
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
  v_clean_id TEXT;
  v_actor_uuid UUID;
  v_now TIMESTAMPTZ := now();
  v_history_entry JSONB;
BEGIN
  PERFORM public.assert_listings_service_role();

  v_clean_id := NULLIF(btrim(COALESCE(p_id, '')), '');
  IF v_clean_id IS NULL THEN
    RAISE EXCEPTION 'Listing ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_state NOT IN ('published', 'rejected', 'under_review', 'changes_requested', 'resubmitted') THEN
    RAISE EXCEPTION 'Invalid moderation state: %', COALESCE(p_state, '<null>')
      USING ERRCODE = '22023';
  END IF;

  IF p_action NOT IN (
    'publish_listing',
    'reject_listing',
    'review_listing',
    'request_listing_changes',
    'resubmit_listing'
  ) THEN
    RAISE EXCEPTION 'Invalid moderation action: %', COALESCE(p_action, '<null>')
      USING ERRCODE = '22023';
  END IF;

  IF p_verified IS DISTINCT FROM (p_state = 'published') THEN
    RAISE EXCEPTION 'verified must match published moderation state'
      USING ERRCODE = '22023';
  END IF;

  IF NULLIF(btrim(COALESCE(p_actor_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_actor_id is required'
      USING ERRCODE = '22023';
  END IF;

  BEGIN
    v_actor_uuid := p_actor_id::uuid;
  EXCEPTION WHEN others THEN
    v_actor_uuid := NULL;
  END;

  SELECT *
  INTO v_before
  FROM public.listings
  WHERE id = v_clean_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found: %', v_clean_id
      USING ERRCODE = 'P0002';
  END IF;

  v_history_entry := jsonb_build_object(
    'type', p_action,
    'state', p_state,
    'actor_id', p_actor_id,
    'at', v_now,
    'note', NULLIF(btrim(COALESCE(p_rejection_reason, '')), '')
  );

  UPDATE public.listings
  SET
    state = p_state,
    verified = p_verified,
    rejection_reason = CASE
      WHEN p_state = 'rejected' THEN NULLIF(btrim(COALESCE(p_rejection_reason, '')), '')
      WHEN p_state = 'published' THEN NULL
      ELSE v_before.rejection_reason
    END,
    changes_requested_reason = CASE
      WHEN p_state = 'changes_requested' THEN NULLIF(btrim(COALESCE(p_rejection_reason, '')), '')
      WHEN p_state IN ('published', 'rejected') THEN NULL
      ELSE v_before.changes_requested_reason
    END,
    reviewed_by = COALESCE(v_actor_uuid, v_before.reviewed_by),
    reviewed_at = v_now,
    resubmitted_at = CASE WHEN p_state = 'resubmitted' THEN v_now ELSE v_before.resubmitted_at END,
    review_history = COALESCE(v_before.review_history, '[]'::jsonb) || jsonb_build_array(v_history_entry),
    updated_at = v_now
  WHERE id = v_clean_id
  RETURNING * INTO v_after;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity,
    entity_id,
    before,
    after,
    metadata
  )
  VALUES (
    p_actor_id,
    p_action,
    'listings',
    v_clean_id,
    to_jsonb(v_before),
    to_jsonb(v_after),
    jsonb_build_object('source', 'otz_moderate_listing_with_audit')
  );

  RETURN v_after;
END;
$$;

REVOKE ALL ON FUNCTION public.otz_moderate_listing_with_audit(TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_moderate_listing_with_audit(TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT)
  TO service_role;

-- 4. Atomic token-gated media owner resubmission RPC
CREATE OR REPLACE FUNCTION public.otz_resubmit_listing_with_token(
  p_token_hash TEXT,
  p_updates JSONB,
  p_actor_id TEXT
)
RETURNS public.listings
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $$
DECLARE
  v_tok public.listing_update_tokens%ROWTYPE;
  v_before public.listings%ROWTYPE;
  v_after public.listings%ROWTYPE;
  v_now TIMESTAMPTZ := now();
  v_history_entry JSONB;
  v_clean_hash TEXT;
  v_merged_meta JSONB;
BEGIN
  PERFORM public.assert_listings_service_role();

  v_clean_hash := NULLIF(btrim(COALESCE(p_token_hash, '')), '');
  IF v_clean_hash IS NULL THEN
    RAISE EXCEPTION 'Token hash is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_updates IS NULL OR jsonb_typeof(p_updates) <> 'object' THEN
    RAISE EXCEPTION 'p_updates must be a JSON object'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_tok
  FROM public.listing_update_tokens
  WHERE token_hash = v_clean_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid listing update token'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_tok.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'This update link has already been used'
      USING ERRCODE = '22023';
  END IF;

  IF v_tok.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'This update link has been superseded or revoked'
      USING ERRCODE = '22023';
  END IF;

  IF v_tok.expires_at <= v_now THEN
    RAISE EXCEPTION 'This update link has expired'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_before
  FROM public.listings
  WHERE id = v_tok.listing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found for token'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_before.state <> 'changes_requested' THEN
    RAISE EXCEPTION 'Listing is not awaiting media owner updates (state=%)', v_before.state
      USING ERRCODE = '22023';
  END IF;

  v_merged_meta := COALESCE(v_before.metadata, '{}'::jsonb);
  IF p_updates ? 'metadata' AND jsonb_typeof(p_updates -> 'metadata') = 'object' THEN
    v_merged_meta := v_merged_meta || (p_updates -> 'metadata');
  END IF;

  v_history_entry := jsonb_build_object(
    'type', 'owner_resubmitted',
    'state', 'resubmitted',
    'actor_id', COALESCE(NULLIF(btrim(p_actor_id), ''), v_tok.owner_account_id),
    'at', v_now,
    'note', NULLIF(btrim(COALESCE(p_updates ->> 'owner_response_note', '')), ''),
    'token_id', v_tok.id
  );

  UPDATE public.listings
  SET
    title = COALESCE(NULLIF(btrim(p_updates ->> 'title'), ''), v_before.title),
    media_type = COALESCE(NULLIF(btrim(p_updates ->> 'media_type'), ''), v_before.media_type),
    parent_network = COALESCE(NULLIF(btrim(p_updates ->> 'parent_network'), ''), v_before.parent_network),
    specs = CASE WHEN p_updates ? 'specs' THEN COALESCE(p_updates ->> 'specs', v_before.specs) ELSE v_before.specs END,
    image_url = CASE
      WHEN p_updates ? 'image_url' THEN NULLIF(btrim(COALESCE(p_updates ->> 'image_url', '')), '')
      ELSE v_before.image_url
    END,
    geography = CASE
      WHEN p_updates ? 'geography' AND jsonb_typeof(p_updates -> 'geography') = 'array' THEN p_updates -> 'geography'
      ELSE v_before.geography
    END,
    niche_tags = CASE
      WHEN p_updates ? 'niche_tags' AND jsonb_typeof(p_updates -> 'niche_tags') = 'array' THEN p_updates -> 'niche_tags'
      ELSE v_before.niche_tags
    END,
    language = CASE
      WHEN p_updates ? 'language' AND jsonb_typeof(p_updates -> 'language') = 'array' THEN p_updates -> 'language'
      ELSE v_before.language
    END,
    formats = CASE
      WHEN p_updates ? 'formats' AND jsonb_typeof(p_updates -> 'formats') = 'array' THEN p_updates -> 'formats'
      ELSE v_before.formats
    END,
    visibility_metric = COALESCE(NULLIF(btrim(p_updates ->> 'visibility_metric'), ''), v_before.visibility_metric),
    reach_source = COALESCE(NULLIF(btrim(p_updates ->> 'reach_source'), ''), v_before.reach_source),
    price_band = COALESCE(NULLIF(btrim(p_updates ->> 'price_band'), ''), v_before.price_band),
    raw_price = CASE
      WHEN p_updates ? 'raw_price' AND NULLIF(btrim(COALESCE(p_updates ->> 'raw_price', '')), '') IS NOT NULL
        THEN (p_updates ->> 'raw_price')::numeric
      ELSE v_before.raw_price
    END,
    sponsorship_tiers = CASE
      WHEN p_updates ? 'sponsorship_tiers' AND jsonb_typeof(p_updates -> 'sponsorship_tiers') = 'array'
        THEN p_updates -> 'sponsorship_tiers'
      ELSE v_before.sponsorship_tiers
    END,
    metadata = v_merged_meta,
    state = 'resubmitted',
    verified = false,
    resubmitted_at = v_now,
    review_history = COALESCE(v_before.review_history, '[]'::jsonb) || jsonb_build_array(v_history_entry),
    updated_at = v_now
  WHERE id = v_before.id
  RETURNING * INTO v_after;

  UPDATE public.listing_update_tokens
  SET used_at = v_now
  WHERE id = v_tok.id;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity,
    entity_id,
    before,
    after,
    metadata
  )
  VALUES (
    COALESCE(NULLIF(btrim(p_actor_id), ''), v_tok.owner_account_id),
    'resubmit_listing',
    'listings',
    v_before.id,
    to_jsonb(v_before),
    to_jsonb(v_after),
    jsonb_build_object('token_id', v_tok.id, 'source', 'otz_resubmit_listing_with_token')
  );

  RETURN v_after;
END;
$$;

REVOKE ALL ON FUNCTION public.otz_resubmit_listing_with_token(TEXT, JSONB, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_resubmit_listing_with_token(TEXT, JSONB, TEXT)
  TO service_role;
