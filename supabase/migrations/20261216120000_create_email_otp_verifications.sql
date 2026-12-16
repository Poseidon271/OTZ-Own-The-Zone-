-- Additive migration: Pre-registration Email OTP verification challenges
-- Strictly server-side accessible via service_role; never readable/writable by anon or authenticated clients.

CREATE TABLE IF NOT EXISTS public.email_otp_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  intended_role TEXT NOT NULL DEFAULT 'brand' CHECK (intended_role IN ('brand', 'host')),
  otp_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'registration' CHECK (purpose IN ('registration')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  resend_available_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  invalidated_at TIMESTAMPTZ,
  verification_token_hash TEXT,
  verification_token_expires_at TIMESTAMPTZ,
  registration_completed_at TIMESTAMPTZ,
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_otp_verifications_email_created
  ON public.email_otp_verifications (email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_otp_verifications_token_hash
  ON public.email_otp_verifications (verification_token_hash)
  WHERE verification_token_hash IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'email_otp_verifications'
      AND t.tgname = 'set_email_otp_verifications_updated_at'
      AND NOT t.tgisinternal
  ) THEN
    CREATE TRIGGER set_email_otp_verifications_updated_at
      BEFORE UPDATE ON public.email_otp_verifications
      FOR EACH ROW
      EXECUTE FUNCTION public.handle_updated_at();
  END IF;
END;
$$;

ALTER TABLE public.email_otp_verifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.email_otp_verifications FROM anon, authenticated;
GRANT ALL ON TABLE public.email_otp_verifications TO service_role;
