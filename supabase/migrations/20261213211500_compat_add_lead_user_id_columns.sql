-- ==============================================================================
-- OTZ Phase 7 Compatibility Migration: Lead Table user_id & Default Alignment
-- Ordering:
--   Placed strictly at 20261213211500 (BEFORE 20261213213000_create_base_operational_tables.sql)
--   because live production brand_requests and vendor_submissions predate user_id.
-- Safety:
--   - Additive only (`ADD COLUMN IF NOT EXISTS`).
--   - Does NOT delete, truncate, or overwrite any existing production records.
--   - Safe idempotent no-op on local databases where user_id already exists.
-- ==============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.brand_requests') IS NOT NULL THEN
    ALTER TABLE public.brand_requests
      ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

    -- Align future default to canonical 'New' without rewriting existing rows
    ALTER TABLE public.brand_requests
      ALTER COLUMN status SET DEFAULT 'New';
  END IF;

  IF to_regclass('public.vendor_submissions') IS NOT NULL THEN
    ALTER TABLE public.vendor_submissions
      ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END;
$$;

COMMIT;
