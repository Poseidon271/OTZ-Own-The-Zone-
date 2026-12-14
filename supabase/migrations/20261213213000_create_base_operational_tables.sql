-- ==============================================================================
-- OTZ Phase 4.6 Baseline Migration: Idempotent Operational Base Schema
-- Ordering:
--   Placed at 20261213213000 so it runs strictly AFTER 20261213210000
--   (already applied locally alongside 20261211154500) and strictly BEFORE
--   20261213221500_harden_auth_profiles_and_rls.sql (and 223000/224500/...).
-- Scope:
--   - Creates missing base operational tables if absent (profiles,
--     brand_requests, enquiries, vendor_submissions, saved_listings).
--   - Creates handle_updated_at() (fixed search_path = public) and missing
--     updated_at triggers.
--   - Installs ONLY the hardened public.handle_new_user() (SECURITY DEFINER,
--     fixed search_path = public, auth, ignores user_metadata for admin/ops)
--     and creates on_auth_user_created if absent.
--   - Enables RLS on each base table without introducing any legacy
--     user_metadata.role or hardcoded admin-email policies (subsequent
--     hardening migrations 221500-235500 install all strict RLS policies).
-- Safety:
--   - Uses IF NOT EXISTS / conditional pg_trigger checks only; does NOT drop,
--     overwrite, or reset existing tables, rows, or hardened functions.
-- ==============================================================================

BEGIN;

-- 1. Base Tables (idempotent; preserves existing tables and rows untouched)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  email TEXT NOT NULL,
  full_name TEXT,
  phone TEXT,
  company TEXT,
  role TEXT NOT NULL DEFAULT 'brand'
    CHECK (role IN ('brand', 'host', 'admin', 'ops', 'user')),
  avatar_url TEXT,

  niche TEXT,
  goals JSONB DEFAULT '[]'::jsonb,
  primary_goal TEXT,
  budget_band TEXT,
  geography TEXT,
  timeline TEXT,
  metadata JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles (email);
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);

CREATE TABLE IF NOT EXISTS public.brand_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  name TEXT NOT NULL,
  company_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  media_channel TEXT NOT NULL,
  request_details JSONB DEFAULT '{}'::jsonb,

  status TEXT NOT NULL DEFAULT 'New'
    CHECK (status IN ('New', 'Contacted', 'Proposal Shared', 'In Review', 'Confirmed', 'Archived')),
  admin_notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_brand_requests_user_id ON public.brand_requests (user_id);
CREATE INDEX IF NOT EXISTS idx_brand_requests_email ON public.brand_requests (email);
CREATE INDEX IF NOT EXISTS idx_brand_requests_status ON public.brand_requests (status);
CREATE INDEX IF NOT EXISTS idx_brand_requests_created_at ON public.brand_requests (created_at DESC);

CREATE TABLE IF NOT EXISTS public.enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  account_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  type TEXT NOT NULL DEFAULT 'listing',
  source TEXT DEFAULT 'marketplace',
  referenced_listing_id TEXT,
  listing_title TEXT,
  user_name TEXT,
  user_email TEXT,
  user_phone TEXT,
  user_company TEXT,
  message TEXT NOT NULL,
  budget_band TEXT,
  timeline TEXT,
  sponsorship_tier TEXT,
  stage TEXT NOT NULL DEFAULT 'Enquiry received',
  assignee TEXT DEFAULT 'ops-unassigned',
  notes JSONB DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_enquiries_user_id ON public.enquiries (user_id);
CREATE INDEX IF NOT EXISTS idx_enquiries_user_email ON public.enquiries (user_email);
CREATE INDEX IF NOT EXISTS idx_enquiries_created_at ON public.enquiries (created_at DESC);

CREATE TABLE IF NOT EXISTS public.vendor_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  name TEXT NOT NULL,
  business_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'OOH',

  status TEXT NOT NULL DEFAULT 'New'
    CHECK (status IN ('New', 'Contacted', 'In Review', 'Approved', 'Archived')),
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_vendor_submissions_user_id ON public.vendor_submissions (user_id);
CREATE INDEX IF NOT EXISTS idx_vendor_submissions_status ON public.vendor_submissions (status);
CREATE INDEX IF NOT EXISTS idx_vendor_submissions_media_type ON public.vendor_submissions (media_type);
CREATE INDEX IF NOT EXISTS idx_vendor_submissions_created_at ON public.vendor_submissions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_submissions_email ON public.vendor_submissions (email);

CREATE TABLE IF NOT EXISTS public.saved_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listing_id TEXT NOT NULL,
  listing_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, listing_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_listings_user_id ON public.saved_listings (user_id);

-- 2. Enable RLS without creating any legacy permissive policies
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brand_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_listings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.saved_listings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_listings TO authenticated;
GRANT ALL ON public.saved_listings TO service_role;

-- 3. Timestamp trigger helper (fixed search_path) & missing updated_at triggers
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_profiles_updated_at'
      AND tgrelid = 'public.profiles'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER set_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_brand_requests_updated_at'
      AND tgrelid = 'public.brand_requests'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER set_brand_requests_updated_at
    BEFORE UPDATE ON public.brand_requests
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_enquiries_updated_at'
      AND tgrelid = 'public.enquiries'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER set_enquiries_updated_at
    BEFORE UPDATE ON public.enquiries
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'set_vendor_submissions_updated_at'
      AND tgrelid = 'public.vendor_submissions'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER set_vendor_submissions_updated_at
    BEFORE UPDATE ON public.vendor_submissions
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();
  END IF;
END;
$$;

-- 4. Hardened auth.users -> public.profiles provisioning function & trigger
--    (Matches hardened 20261213223000 implementation; never uses legacy user_metadata admin trust)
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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'on_auth_user_created'
      AND tgrelid = 'auth.users'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();
  END IF;
END;
$$;

COMMIT;
