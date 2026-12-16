-- ==============================================================================
-- OTZ Phase 7 Migration: Vendor Onboarding Workflow & Extended Listing Review
-- Scope:
--   1. Aligns public.brand_requests status constraint with legacy & admin UI values.
--   2. Extends public.vendor_submissions with acceptance/rejection, email delivery
--      tracking, location/category metadata, and onboarding status.
--   3. Creates server-only public.vendor_onboarding_tokens (hashed single-use
--      expiring tokens + draft persistence).
--   4. Extends public.listings with vendor_submission_id, review timestamps,
--      under_review / changes_requested states, and atomic submission/moderation RPCs.
-- Safety:
--   - Strictly additive & backward-compatible; preserves all existing rows.
--   - Does NOT drop or reset existing tables or published listings.
-- ==============================================================================

BEGIN;

-- 1. Align public.brand_requests status constraint cleanly
DO $$
BEGIN
  IF to_regclass('public.brand_requests') IS NOT NULL THEN
    ALTER TABLE public.brand_requests
      DROP CONSTRAINT IF EXISTS brand_requests_status_check;

    ALTER TABLE public.brand_requests
      ADD CONSTRAINT brand_requests_status_check
      CHECK (
        status IS NULL
        OR status IN (
          'new',
          'New',
          'Contacted',
          'Proposal Shared',
          'In Review',
          'Approved',
          'Confirmed',
          'Archived'
        )
      );
  END IF;
END;
$$;

-- 2. Extend public.vendor_submissions cleanly
DO $$
BEGIN
  IF to_regclass('public.vendor_submissions') IS NOT NULL THEN
    ALTER TABLE public.vendor_submissions
      ADD COLUMN IF NOT EXISTS media_category TEXT,
      ADD COLUMN IF NOT EXISTS location TEXT,
      ADD COLUMN IF NOT EXISTS submitted_info JSONB NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS decision TEXT,
      ADD COLUMN IF NOT EXISTS decision_reason TEXT,
      ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS onboarding_status TEXT NOT NULL DEFAULT 'not_started',
      ADD COLUMN IF NOT EXISTS email_delivery_status TEXT NOT NULL DEFAULT 'not_sent',
      ADD COLUMN IF NOT EXISTS email_delivery_error TEXT,
      ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS completed_listing_id TEXT REFERENCES public.listings(id) ON DELETE SET NULL;

    ALTER TABLE public.vendor_submissions
      DROP CONSTRAINT IF EXISTS vendor_submissions_status_check;
    ALTER TABLE public.vendor_submissions
      ADD CONSTRAINT vendor_submissions_status_check
      CHECK (
        status IN (
          'New',
          'Contacted',
          'In Review',
          'Approved',
          'Accepted',
          'Onboarding Sent',
          'Listing Submitted',
          'Rejected',
          'Declined',
          'Archived'
        )
      );

    ALTER TABLE public.vendor_submissions
      DROP CONSTRAINT IF EXISTS vendor_submissions_decision_check;
    ALTER TABLE public.vendor_submissions
      ADD CONSTRAINT vendor_submissions_decision_check
      CHECK (decision IS NULL OR decision IN ('accepted', 'declined'));

    ALTER TABLE public.vendor_submissions
      DROP CONSTRAINT IF EXISTS vendor_submissions_onboarding_status_check;
    ALTER TABLE public.vendor_submissions
      ADD CONSTRAINT vendor_submissions_onboarding_status_check
      CHECK (
        onboarding_status IN (
          'not_started',
          'invited',
          'email_failed',
          'in_progress',
          'submitted',
          'under_review',
          'changes_requested',
          'approved',
          'rejected'
        )
      );

    ALTER TABLE public.vendor_submissions
      DROP CONSTRAINT IF EXISTS vendor_submissions_email_delivery_status_check;
    ALTER TABLE public.vendor_submissions
      ADD CONSTRAINT vendor_submissions_email_delivery_status_check
      CHECK (email_delivery_status IN ('not_sent', 'sent', 'failed'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_vendor_submissions_onboarding_status
  ON public.vendor_submissions (onboarding_status);

-- Prevent direct anon/authenticated PostgREST inserts from setting admin decision fields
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
    AND decision IS NULL
    AND decision_reason IS NULL
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND completed_listing_id IS NULL
    AND onboarding_status = 'not_started'
    AND email_delivery_status = 'not_sent'
    AND email_delivery_error IS NULL
    AND email_sent_at IS NULL
  )
);

-- 3. Server-only single-use onboarding token table (stores SHA-256 hash only)
CREATE TABLE IF NOT EXISTS public.vendor_onboarding_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_submission_id UUID NOT NULL REFERENCES public.vendor_submissions(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(trim(token_hash)) >= 32),
  vendor_email TEXT NOT NULL CHECK (length(trim(vendor_email)) > 0),
  draft_payload JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(draft_payload) = 'object'),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  submitted_listing_id TEXT REFERENCES public.listings(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vendor_onboarding_tokens_submission
  ON public.vendor_onboarding_tokens (vendor_submission_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_vendor_onboarding_tokens_expires
  ON public.vendor_onboarding_tokens (expires_at);

DROP TRIGGER IF EXISTS trg_vendor_onboarding_tokens_updated_at ON public.vendor_onboarding_tokens;
CREATE TRIGGER trg_vendor_onboarding_tokens_updated_at
BEFORE UPDATE ON public.vendor_onboarding_tokens
FOR EACH ROW
EXECUTE FUNCTION public.set_listings_updated_at();

ALTER TABLE public.vendor_onboarding_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.vendor_onboarding_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.vendor_onboarding_tokens TO service_role;

-- 4. Extend public.listings lifecycle & link to vendor_submissions
DO $$
BEGIN
  IF to_regclass('public.listings') IS NOT NULL THEN
    ALTER TABLE public.listings
      ADD COLUMN IF NOT EXISTS vendor_submission_id UUID REFERENCES public.vendor_submissions(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS changes_requested_reason TEXT;

    ALTER TABLE public.listings
      DROP CONSTRAINT IF EXISTS listings_state_check;
    ALTER TABLE public.listings
      ADD CONSTRAINT listings_state_check
      CHECK (
        state IN (
          'submitted',
          'under_review',
          'changes_requested',
          'published',
          'rejected',
          'archived'
        )
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_listings_vendor_submission_id
  ON public.listings (vendor_submission_id)
  WHERE vendor_submission_id IS NOT NULL;

-- Protect new moderation/ownership linkage fields in SECURITY INVOKER trigger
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
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at THEN
    RAISE EXCEPTION 'Unauthorized modification of moderation or ownership fields on public.listings'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

-- 5. Update otz_create_listing_with_audit to preserve optional vendor_submission_id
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
    vendor_submission_id,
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
    CASE
      WHEN NULLIF(trim(COALESCE(p_listing ->> 'vendor_submission_id', '')), '') IS NOT NULL
      THEN trim(p_listing ->> 'vendor_submission_id')::uuid
      ELSE NULL
    END,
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
      'owner_user_id', v_row.owner_user_id,
      'vendor_submission_id', v_row.vendor_submission_id
    )
  );

  RETURN v_row;
END;
$$;

-- 6. Extend otz_moderate_listing_with_audit to support submitted -> under_review -> published / rejected / changes_requested
--    while keeping the 6-arg signature 100% backward compatible.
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
  v_clean_changes_reason TEXT;
  v_clean_action TEXT;
  v_final_verified BOOLEAN;
  v_actor_uuid UUID;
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

  IF p_state NOT IN ('published', 'rejected', 'under_review', 'changes_requested') THEN
    RAISE EXCEPTION 'Unsupported moderation state: %', p_state
      USING ERRCODE = '22023';
  END IF;

  v_clean_action := NULLIF(trim(COALESCE(p_action, '')), '');

  IF trim(p_actor_id) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_actor_uuid := trim(p_actor_id)::uuid;
  ELSE
    v_actor_uuid := NULL;
  END IF;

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
    v_clean_changes_reason := NULL;
  ELSIF p_state = 'rejected' THEN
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
    v_clean_changes_reason := NULL;
  ELSIF p_state = 'changes_requested' THEN
    IF v_clean_action IS DISTINCT FROM 'request_listing_changes' THEN
      RAISE EXCEPTION 'Action must be request_listing_changes when requesting changes'
        USING ERRCODE = '22023';
    END IF;
    IF p_verified IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'p_verified must be false when requesting changes'
        USING ERRCODE = '22023';
    END IF;
    v_final_verified := false;
    v_clean_changes_reason := NULLIF(trim(COALESCE(p_rejection_reason, '')), '');
    IF v_clean_changes_reason IS NULL THEN
      RAISE EXCEPTION 'Change request details are required'
        USING ERRCODE = '22023';
    END IF;
    v_clean_reason := NULL;
  ELSE
    -- under_review
    IF v_clean_action IS DISTINCT FROM 'review_listing' THEN
      RAISE EXCEPTION 'Action must be review_listing when marking under_review'
        USING ERRCODE = '22023';
    END IF;
    IF p_verified IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'p_verified must be false while under_review'
        USING ERRCODE = '22023';
    END IF;
    v_final_verified := false;
    v_clean_reason := NULL;
    v_clean_changes_reason := NULL;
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
    rejection_reason = v_clean_reason,
    changes_requested_reason = v_clean_changes_reason,
    reviewed_by = COALESCE(v_actor_uuid, reviewed_by),
    reviewed_at = now()
  WHERE id = v_before.id
  RETURNING * INTO v_after;

  -- Keep linked vendor_submissions record synchronized cleanly
  IF v_after.vendor_submission_id IS NOT NULL THEN
    UPDATE public.vendor_submissions
    SET
      onboarding_status = CASE p_state
        WHEN 'published' THEN 'approved'
        WHEN 'rejected' THEN 'rejected'
        WHEN 'changes_requested' THEN 'changes_requested'
        ELSE 'under_review'
      END,
      status = CASE p_state
        WHEN 'published' THEN 'Approved'
        WHEN 'rejected' THEN 'Rejected'
        ELSE status
      END,
      reviewed_by = COALESCE(v_actor_uuid, reviewed_by),
      reviewed_at = now()
    WHERE id = v_after.vendor_submission_id;
  END IF;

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
      'rejection_reason', v_before.rejection_reason,
      'changes_requested_reason', v_before.changes_requested_reason
    ),
    jsonb_build_object(
      'state', v_after.state,
      'verified', v_after.verified,
      'rejection_reason', v_after.rejection_reason,
      'changes_requested_reason', v_after.changes_requested_reason
    )
  );

  RETURN v_after;
END;
$$;

-- 7. Atomic single-use vendor onboarding submission RPC (locks token row FOR UPDATE)
CREATE OR REPLACE FUNCTION public.otz_submit_vendor_onboarding_listing(
  p_token_hash TEXT,
  p_listing JSONB
)
RETURNS public.listings
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, auth
AS $$
DECLARE
  v_token public.vendor_onboarding_tokens%ROWTYPE;
  v_sub public.vendor_submissions%ROWTYPE;
  v_listing public.listings%ROWTYPE;
  v_clean_id TEXT;
BEGIN
  PERFORM public.assert_listings_service_role();

  IF p_token_hash IS NULL OR length(trim(p_token_hash)) < 32 THEN
    RAISE EXCEPTION 'Invalid onboarding token'
      USING ERRCODE = '22023';
  END IF;

  IF p_listing IS NULL OR jsonb_typeof(p_listing) <> 'object' THEN
    RAISE EXCEPTION 'Invalid listing payload'
      USING ERRCODE = '22023';
  END IF;

  v_clean_id := NULLIF(trim(COALESCE(p_listing ->> 'id', '')), '');
  IF v_clean_id IS NULL THEN
    RAISE EXCEPTION 'Listing ID is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_token
  FROM public.vendor_onboarding_tokens
  WHERE token_hash = trim(p_token_hash)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Onboarding token not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_token.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Onboarding token has been revoked'
      USING ERRCODE = '42501';
  END IF;

  IF v_token.used_at IS NOT NULL OR v_token.submitted_listing_id IS NOT NULL THEN
    RAISE EXCEPTION 'Onboarding link has already been used'
      USING ERRCODE = '23505';
  END IF;

  IF now() >= v_token.expires_at THEN
    RAISE EXCEPTION 'Onboarding token has expired'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sub
  FROM public.vendor_submissions
  WHERE id = v_token.vendor_submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Associated vendor submission not found'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.listings (
    id,
    group_id,
    owner_account_id,
    owner_user_id,
    owner_company,
    vendor_submission_id,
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
    COALESCE(NULLIF(trim(COALESCE(p_listing ->> 'owner_account_id', '')), ''), 'vendor-' || replace(v_sub.id::text, '-', '')),
    v_sub.user_id,
    COALESCE(NULLIF(trim(COALESCE(p_listing ->> 'owner_company', '')), ''), v_sub.business_name),
    v_sub.id,
    p_listing ->> 'media_type',
    p_listing ->> 'title',
    COALESCE(p_listing ->> 'parent_network', v_sub.business_name),
    NULLIF(p_listing ->> 'specs', ''),
    NULLIF(p_listing ->> 'image_url', ''),
    COALESCE(NULLIF(p_listing -> 'geography', 'null'::jsonb), '[]'::jsonb),
    COALESCE(NULLIF(p_listing -> 'niche_tags', 'null'::jsonb), '[]'::jsonb),
    COALESCE(NULLIF(p_listing -> 'language', 'null'::jsonb), '["English"]'::jsonb),
    COALESCE(NULLIF(p_listing -> 'formats', 'null'::jsonb), '[]'::jsonb),
    COALESCE(p_listing ->> 'visibility_metric', ''),
    COALESCE(NULLIF(p_listing ->> 'reach_source', ''), 'Vendor Submitted'),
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
  RETURNING * INTO v_listing;

  UPDATE public.vendor_onboarding_tokens
  SET
    used_at = now(),
    submitted_listing_id = v_listing.id,
    draft_payload = '{}'::jsonb
  WHERE id = v_token.id;

  UPDATE public.vendor_submissions
  SET
    status = 'Listing Submitted',
    onboarding_status = 'submitted',
    completed_listing_id = v_listing.id,
    submitted_info = COALESCE(p_listing -> 'metadata', '{}'::jsonb)
  WHERE id = v_sub.id;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    entity,
    entity_id,
    before,
    after
  )
  VALUES (
    COALESCE(v_sub.user_id::text, v_sub.email),
    'submit_vendor_onboarding_listing',
    'listings',
    v_listing.id,
    NULL,
    jsonb_build_object(
      'listing_id', v_listing.id,
      'vendor_submission_id', v_sub.id,
      'state', v_listing.state
    )
  );

  RETURN v_listing;
END;
$$;

REVOKE ALL ON FUNCTION public.otz_submit_vendor_onboarding_listing(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_submit_vendor_onboarding_listing(TEXT, JSONB) TO service_role;

COMMIT;
