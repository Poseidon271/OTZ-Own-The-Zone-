-- ==============================================================================
-- OTZ Phase 2 Migration: Operational Listings Table
-- Scope: Migrates FileDb operational listings (src/data/db/listings.json,
--        /api/listings, /api/listings/submit, /api/admin) to PostgreSQL.
-- Safety:
--   - Does NOT modify existing production tables (brand_requests, vendor_submissions).
--   - Does NOT create any foreign key to public.profiles (unconfirmed in live DB).
--   - Does NOT trust user_metadata.role in any RLS policy.
-- ==============================================================================

BEGIN;

-- 1. Operational listings table
CREATE TABLE IF NOT EXISTS public.listings (
  -- TEXT primary key preserves existing IDs ('AD-001', 'lst-*', 'lis-*')
  -- and stays compatible with saved_listings.listing_id (TEXT) and
  -- enquiries.referenced_listing_id (TEXT).
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  group_id TEXT,

  -- Ownership: preserves legacy owner_account_id ('acc-ops-1', 'acc-*') as TEXT
  -- and links Supabase-authenticated hosts via nullable auth.users(id) FK.
  owner_account_id TEXT NOT NULL DEFAULT 'acc-ops-1',
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  owner_company TEXT,

  -- Classification & Listing Copy
  media_type TEXT NOT NULL CHECK (length(trim(media_type)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  parent_network TEXT NOT NULL DEFAULT '',
  specs TEXT,
  image_url TEXT,

  -- Multi-value filter attributes stored as validated JSONB arrays
  geography JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(geography) = 'array'),
  niche_tags JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(niche_tags) = 'array'),
  language JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(language) = 'array'),
  formats JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(formats) = 'array'),

  -- Reach & Disclosure Metadata
  -- Note: reach_date and event_date intentionally remain TEXT because existing JSON
  -- values and generators store human-readable strings (e.g. 'August 2026', 'Nov 2026').
  visibility_metric TEXT NOT NULL DEFAULT '',
  reach_source TEXT NOT NULL DEFAULT 'Platform Insights',
  reach_date TEXT,

  -- Pricing
  price_band TEXT NOT NULL DEFAULT '',
  raw_price NUMERIC(12, 2) CHECK (raw_price IS NULL OR raw_price >= 0),

  -- Event / Sponsorship Extensions
  sponsorship_tiers JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(sponsorship_tiers) = 'array'),
  event_date TEXT,

  -- Moderation & Status Flags
  state TEXT NOT NULL DEFAULT 'submitted'
    CHECK (state IN ('submitted', 'published', 'rejected', 'archived')),
  verified BOOLEAN NOT NULL DEFAULT false,
  is_otz_original BOOLEAN NOT NULL DEFAULT false,
  rejection_reason TEXT,

  -- Extensible payload for any future/unmapped CSV or submission attributes
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),

  -- Full-text search vector over primary scalar text attributes
  search_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector(
      'english',
      COALESCE(title, '') || ' ' ||
      COALESCE(parent_network, '') || ' ' ||
      COALESCE(media_type, '') || ' ' ||
      COALESCE(specs, '') || ' ' ||
      COALESCE(owner_company, '')
    )
  ) STORED,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.listings IS
  'Operational advertising inventory migrated from FileDb listings.json (/api/listings, /api/listings/submit, /api/admin).';

-- 2. Indexes matching API & Admin query patterns
CREATE INDEX IF NOT EXISTS idx_listings_state_created_at
  ON public.listings (state, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_listings_media_type_state
  ON public.listings (media_type, state);

CREATE INDEX IF NOT EXISTS idx_listings_owner_user_id
  ON public.listings (owner_user_id)
  WHERE owner_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_listings_owner_account_id
  ON public.listings (owner_account_id);

CREATE INDEX IF NOT EXISTS idx_listings_verified_state
  ON public.listings (verified, state);

CREATE INDEX IF NOT EXISTS idx_listings_raw_price
  ON public.listings (raw_price)
  WHERE raw_price IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_listings_geography_gin
  ON public.listings USING GIN (geography jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_listings_niche_tags_gin
  ON public.listings USING GIN (niche_tags jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_listings_language_gin
  ON public.listings USING GIN (language jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_listings_formats_gin
  ON public.listings USING GIN (formats jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_listings_search_vector
  ON public.listings USING GIN (search_vector);

-- 3. Self-contained updated_at trigger (no assumption on pre-existing functions)
CREATE OR REPLACE FUNCTION public.set_listings_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_listings_updated_at ON public.listings;
CREATE TRIGGER trg_listings_updated_at
BEFORE UPDATE ON public.listings
FOR EACH ROW
EXECUTE FUNCTION public.set_listings_updated_at();

-- 4. Trusted server-managed admin authorization helper (SECURITY INVOKER)
--    Reads ONLY server-controlled app_metadata.role (never user_metadata.role)
--    and requires no unconfirmed public.profiles table.
CREATE OR REPLACE FUNCTION public.is_listings_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, auth
AS $$
  SELECT COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') IN ('admin', 'ops');
$$;

-- 5. Moderation & ownership tamper protection trigger for non-admin updates
--    CRITICAL: Must remain SECURITY INVOKER (never SECURITY DEFINER) so that
--    `current_user` reflects Supabase PostgREST's active `SET LOCAL ROLE`
--    ('anon', 'authenticated', 'service_role') rather than the function owner.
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
     OR NEW.state IS DISTINCT FROM OLD.state
     OR NEW.verified IS DISTINCT FROM OLD.verified
     OR NEW.is_otz_original IS DISTINCT FROM OLD.is_otz_original
     OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
    RAISE EXCEPTION 'Unauthorized modification of moderation or ownership fields on public.listings'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_listings_moderation_fields ON public.listings;
CREATE TRIGGER trg_protect_listings_moderation_fields
BEFORE UPDATE ON public.listings
FOR EACH ROW
EXECUTE FUNCTION public.protect_listings_moderation_fields();

-- 6. Row Level Security (RLS)
ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view published listings" ON public.listings;
CREATE POLICY "Public can view published listings"
ON public.listings FOR SELECT
TO anon, authenticated
USING (state = 'published');

DROP POLICY IF EXISTS "Owners and admins can view non-published listings" ON public.listings;
CREATE POLICY "Owners and admins can view non-published listings"
ON public.listings FOR SELECT
TO authenticated
USING (
  owner_user_id = auth.uid()
  OR public.is_listings_admin()
);

-- Note: Authenticated hosts have no direct INSERT RLS policy because all host
-- listing creation must flow through POST /api/listings/submit using service_role
-- (which bypasses RLS after server-side role and payload validation).
DROP POLICY IF EXISTS "Hosts can submit pending listings" ON public.listings;

DROP POLICY IF EXISTS "Owners can edit own submitted listings" ON public.listings;
CREATE POLICY "Owners can edit own submitted listings"
ON public.listings FOR UPDATE
TO authenticated
USING (
  owner_user_id = auth.uid()
  AND state = 'submitted'
)
WITH CHECK (
  owner_user_id = auth.uid()
  AND state = 'submitted'
  AND verified = false
  AND is_otz_original = false
  AND rejection_reason IS NULL
);

DROP POLICY IF EXISTS "Admins have full access to listings" ON public.listings;
CREATE POLICY "Admins have full access to listings"
ON public.listings FOR ALL
TO authenticated
USING (public.is_listings_admin())
WITH CHECK (public.is_listings_admin());

-- 7. Explicit table privileges (enforced alongside RLS)
GRANT SELECT ON public.listings TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.listings TO authenticated;
GRANT ALL ON public.listings TO service_role;

COMMIT;

