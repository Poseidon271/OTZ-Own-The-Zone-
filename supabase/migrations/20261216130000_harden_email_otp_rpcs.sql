-- Additive Phase 2 Security Hardening Migration:
-- Atomic PostgreSQL RPCs for Email OTP issuance, distributed DB rate limiting,
-- atomic attempt tracking, and O(1) Auth email existence checks.

CREATE OR REPLACE FUNCTION public.otz_auth_email_exists(p_email TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_clean_email TEXT := lower(btrim(COALESCE(p_email, '')));
BEGIN
  IF v_clean_email = '' THEN
    RETURN FALSE;
  END IF;

  RETURN (
    EXISTS (
      SELECT 1
      FROM auth.users u
      WHERE lower(u.email) = v_clean_email
    )
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE lower(p.email) = v_clean_email
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.otz_auth_email_exists(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_auth_email_exists(TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.otz_increment_email_otp_attempt(p_challenge_id UUID)
RETURNS TABLE(attempts INTEGER, max_attempts INTEGER, locked BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.email_otp_verifications AS v
  SET
    attempts = v.attempts + 1,
    invalidated_at = CASE
      WHEN v.attempts + 1 >= v.max_attempts THEN NOW()
      ELSE v.invalidated_at
    END
  WHERE v.id = p_challenge_id
    AND v.consumed_at IS NULL
    AND v.invalidated_at IS NULL
    AND v.attempts < v.max_attempts
  RETURNING
    v.attempts,
    v.max_attempts,
    (v.attempts >= v.max_attempts) AS locked;
END;
$$;

REVOKE ALL ON FUNCTION public.otz_increment_email_otp_attempt(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_increment_email_otp_attempt(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.otz_issue_email_otp_atomic(
  p_email TEXT,
  p_intended_role TEXT,
  p_otp_hash TEXT,
  p_salt TEXT,
  p_expires_at TIMESTAMPTZ,
  p_resend_available_at TIMESTAMPTZ,
  p_ip_address TEXT DEFAULT '',
  p_max_attempts INTEGER DEFAULT 5,
  p_email_window_limit INTEGER DEFAULT 6,
  p_ip_window_limit INTEGER DEFAULT 20
)
RETURNS TABLE(
  ok BOOLEAN,
  status_code INTEGER,
  retry_after_seconds INTEGER,
  challenge_id UUID,
  error_message TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_role TEXT := CASE WHEN lower(btrim(COALESCE(p_intended_role, ''))) = 'host' THEN 'host' ELSE 'brand' END;
  v_ip TEXT := left(btrim(COALESCE(p_ip_address, '')), 80);
  v_now TIMESTAMPTZ := NOW();
  v_resend_at TIMESTAMPTZ;
  v_wait INTEGER;
  v_email_recent INTEGER;
  v_ip_recent INTEGER;
  v_new_id UUID;
BEGIN
  IF v_clean_email = '' THEN
    RETURN QUERY SELECT FALSE, 400, 0, NULL::UUID, 'Valid email address is required.'::TEXT;
    RETURN;
  END IF;

  -- Serialize concurrent OTP issuance for the same email across all app instances
  PERFORM pg_advisory_xact_lock(hashtext('otz_otp:' || v_clean_email));

  -- Check resend cooldown on active challenge
  SELECT v.resend_available_at
  INTO v_resend_at
  FROM public.email_otp_verifications v
  WHERE v.email = v_clean_email
    AND v.invalidated_at IS NULL
    AND v.consumed_at IS NULL
  ORDER BY v.created_at DESC
  LIMIT 1;

  IF v_resend_at IS NOT NULL AND v_resend_at > v_now THEN
    v_wait := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_resend_at - v_now)))::INTEGER);
    RETURN QUERY SELECT
      FALSE,
      429,
      v_wait,
      NULL::UUID,
      format('Please wait %s seconds before requesting another verification code.', v_wait)::TEXT;
    RETURN;
  END IF;

  -- Distributed multi-instance rate limiting in PostgreSQL (15-minute sliding window)
  SELECT COUNT(*)::INTEGER
  INTO v_email_recent
  FROM public.email_otp_verifications v
  WHERE v.email = v_clean_email
    AND v.created_at >= v_now - INTERVAL '15 minutes';

  IF v_email_recent >= GREATEST(1, p_email_window_limit) THEN
    RETURN QUERY SELECT
      FALSE,
      429,
      900,
      NULL::UUID,
      'Too many verification requests for this email. Please wait before trying again.'::TEXT;
    RETURN;
  END IF;

  IF v_ip <> '' AND v_ip <> 'unknown' THEN
    SELECT COUNT(*)::INTEGER
    INTO v_ip_recent
    FROM public.email_otp_verifications v
    WHERE v.ip_address = v_ip
      AND v.created_at >= v_now - INTERVAL '15 minutes';

    IF v_ip_recent >= GREATEST(1, p_ip_window_limit) THEN
      RETURN QUERY SELECT
        FALSE,
        429,
        900,
        NULL::UUID,
        'Too many verification requests from this network. Please wait before trying again.'::TEXT;
      RETURN;
    END IF;
  END IF;

  -- Invalidate prior unconsumed challenges
  UPDATE public.email_otp_verifications
  SET invalidated_at = v_now
  WHERE email = v_clean_email
    AND invalidated_at IS NULL
    AND consumed_at IS NULL;

  INSERT INTO public.email_otp_verifications (
    email,
    intended_role,
    otp_hash,
    salt,
    purpose,
    attempts,
    max_attempts,
    expires_at,
    resend_available_at,
    ip_address
  )
  VALUES (
    v_clean_email,
    v_role,
    p_otp_hash,
    p_salt,
    'registration',
    0,
    GREATEST(1, p_max_attempts),
    p_expires_at,
    p_resend_available_at,
    v_ip
  )
  RETURNING id INTO v_new_id;

  RETURN QUERY SELECT TRUE, 200, 0, v_new_id, NULL::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.otz_issue_email_otp_atomic(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otz_issue_email_otp_atomic(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, INTEGER, INTEGER) TO service_role;
