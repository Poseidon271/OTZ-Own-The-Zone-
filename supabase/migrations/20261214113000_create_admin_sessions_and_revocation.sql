-- ==============================================================================
-- OTZ Phase 5 Migration: Server-Verifiable Revocable Admin Sessions
-- Scope:
--   1. Creates public.admin_sessions so HMAC-signed admin session tokens (otz_adm.*)
--      carry a revocable jti backed by PostgreSQL state.
--   2. Enables strict RLS and service_role-only grants so neither anon nor
--      authenticated clients can read, forge, or clear admin session records.
-- Safety:
--   - Forward-only additive migration; does NOT alter existing tables or rows.
-- ==============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.admin_sessions (
  jti TEXT PRIMARY KEY CHECK (length(trim(jti)) >= 16),
  actor_id TEXT NOT NULL CHECK (length(trim(actor_id)) > 0),
  email TEXT NOT NULL CHECK (length(trim(email)) > 0),
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role = 'admin'),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_admin_sessions_expiry_after_issue CHECK (expires_at > issued_at)
);

COMMENT ON TABLE public.admin_sessions IS
  'Server-verifiable and revocable admin session registry for HMAC admin tokens.';

CREATE INDEX IF NOT EXISTS idx_admin_sessions_email_expires
  ON public.admin_sessions (lower(email), expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_active
  ON public.admin_sessions (jti, expires_at)
  WHERE revoked_at IS NULL;

ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny non-service-role access to admin_sessions" ON public.admin_sessions;
CREATE POLICY "Deny non-service-role access to admin_sessions"
  ON public.admin_sessions
  FOR ALL
  TO PUBLIC
  USING (false)
  WITH CHECK (false);

REVOKE ALL ON TABLE public.admin_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_sessions TO service_role;

COMMIT;
