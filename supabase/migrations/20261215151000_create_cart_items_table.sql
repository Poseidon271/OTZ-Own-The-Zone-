-- ==============================================================================
-- OTZ Persistent Campaign Cart Migration: public.cart_items
--
-- Rollback/Delete Warning:
--   Matching trigger and policy names do not imply original creation by this
--   migration. Deletion is destructive; confirm intent before executing rollback.
--   This migration assumes ownership/creation context locally.
-- ==============================================================================

BEGIN;

-- 1. Preflight required dependencies
DO $$
BEGIN
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION
      'cart_items migration aborted: required table auth.users does not exist.'
      USING ERRCODE = '42P01';
  END IF;

  IF to_regprocedure('public.is_active_account()') IS NULL THEN
    RAISE EXCEPTION
      'cart_items migration aborted: required function public.is_active_account() does not exist.'
      USING ERRCODE = '42883';
  END IF;

  IF to_regprocedure('public.handle_updated_at()') IS NULL THEN
    RAISE EXCEPTION
      'cart_items migration aborted: required function public.handle_updated_at() does not exist.'
      USING ERRCODE = '42883';
  END IF;
END;
$$;

-- 2. Create public.cart_items (idempotent)
CREATE TABLE IF NOT EXISTS public.cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  listing_id TEXT NOT NULL,
  specs TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL DEFAULT 1 CHECK (duration > 0),
  listing_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT cart_items_user_listing_specs_key UNIQUE (user_id, listing_id, specs)
);

-- 3. Verify existing or newly created public.cart_items matches required schema
DO $$
DECLARE
  v_missing_columns TEXT[] := ARRAY[]::text[];
  v_incompatible TEXT[] := ARRAY[]::text[];
  v_nullable_violations TEXT[] := ARRAY[]::text[];
  v_default_violations TEXT[] := ARRAY[]::text[];
  v_req RECORD;
  v_actual_type TEXT;
  v_is_nullable TEXT;
  v_default_expr TEXT;
  v_has_primary_key BOOLEAN := FALSE;
  v_has_unique_key BOOLEAN := FALSE;
  v_has_duration_check BOOLEAN := FALSE;
  v_has_user_fk BOOLEAN := FALSE;
BEGIN
  FOR v_req IN
    SELECT *
    FROM (VALUES
      ('id', ARRAY['uuid']),
      ('user_id', ARRAY['uuid']),
      ('listing_id', ARRAY['text']),
      ('specs', ARRAY['text']),
      ('duration', ARRAY['integer']),
      ('listing_data', ARRAY['jsonb']),
      ('created_at', ARRAY['timestamp with time zone']),
      ('updated_at', ARRAY['timestamp with time zone'])
    ) AS req(col_name, allowed_types)
  LOOP
    SELECT c.data_type, c.is_nullable
    INTO v_actual_type, v_is_nullable
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'cart_items'
      AND c.column_name = v_req.col_name;

    IF NOT FOUND THEN
      v_missing_columns := array_append(v_missing_columns, 'cart_items.' || v_req.col_name);
    ELSE
      IF NOT (v_actual_type = ANY(v_req.allowed_types)) THEN
        v_incompatible := array_append(
          v_incompatible,
          'cart_items.' || v_req.col_name || ' (' || v_actual_type || ')'
        );
      END IF;
      IF v_is_nullable <> 'NO' THEN
        v_nullable_violations := array_append(
          v_nullable_violations,
          'cart_items.' || v_req.col_name || ' (NULLABLE)'
        );
      END IF;
    END IF;
  END LOOP;

  -- Verify required column defaults via pg_attrdef / pg_get_expr
  FOR v_req IN
    SELECT col_name
    FROM (VALUES
      ('id'),
      ('specs'),
      ('duration'),
      ('listing_data'),
      ('created_at'),
      ('updated_at')
    ) AS req(col_name)
  LOOP
    SELECT pg_get_expr(d.adbin, d.adrelid)
    INTO v_default_expr
    FROM pg_attribute a
    LEFT JOIN pg_attrdef d
      ON d.adrelid = a.attrelid
     AND d.adnum = a.attnum
    WHERE a.attrelid = 'public.cart_items'::regclass
      AND a.attname = v_req.col_name
      AND NOT a.attisdropped;

    IF NOT FOUND OR v_default_expr IS NULL THEN
      v_default_violations := array_append(
        v_default_violations,
        'cart_items.' || v_req.col_name || ' (NO DEFAULT)'
      );
    ELSIF v_req.col_name = 'id'
      AND btrim(lower(v_default_expr)) NOT IN (
        'gen_random_uuid()',
        'uuid_generate_v4()',
        'extensions.gen_random_uuid()',
        'extensions.uuid_generate_v4()'
      ) THEN
      v_default_violations := array_append(v_default_violations, 'cart_items.id (' || v_default_expr || ')');
    ELSIF v_req.col_name = 'specs'
      AND btrim(v_default_expr) NOT IN (
        quote_literal('') || '::text',
        quote_literal('')
      ) THEN
      v_default_violations := array_append(v_default_violations, 'cart_items.specs (' || v_default_expr || ')');
    ELSIF v_req.col_name = 'duration'
      AND btrim(lower(v_default_expr)) NOT IN ('1', '1::integer') THEN
      v_default_violations := array_append(v_default_violations, 'cart_items.duration (' || v_default_expr || ')');
    ELSIF v_req.col_name = 'listing_data'
      AND btrim(lower(v_default_expr)) NOT IN (
        quote_literal('{}') || '::jsonb',
        quote_literal('{}')
      ) THEN
      v_default_violations := array_append(v_default_violations, 'cart_items.listing_data (' || v_default_expr || ')');
    ELSIF v_req.col_name IN ('created_at', 'updated_at')
      AND btrim(lower(v_default_expr)) NOT IN (
        'now()',
        'current_timestamp',
        'clock_timestamp()',
        'statement_timestamp()',
        'transaction_timestamp()'
      ) THEN
      v_default_violations := array_append(v_default_violations, 'cart_items.' || v_req.col_name || ' (' || v_default_expr || ')');
    END IF;
  END LOOP;

  -- Verify PRIMARY KEY consisting of exactly the id column
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = c.conkey[1]
     AND NOT a.attisdropped
    WHERE c.conrelid = 'public.cart_items'::regclass
      AND c.contype = 'p'
      AND array_length(c.conkey, 1) = 1
      AND a.attname = 'id'
  ) INTO v_has_primary_key;

  -- Verify non-partial, non-expression B-tree UNIQUE index with exact ordered key columns (no INCLUDE)
  SELECT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_am am ON am.oid = idx.relam
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public'
      AND tbl.relname = 'cart_items'
      AND am.amname = 'btree'
      AND i.indisunique
      AND i.indisvalid
      AND i.indisready
      AND i.indpred IS NULL
      AND i.indexprs IS NULL
      AND i.indnkeyatts = 3
      AND i.indnatts = i.indnkeyatts
      AND (
        SELECT array_agg(a.attname::text ORDER BY k.ord)
        FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a
          ON a.attrelid = tbl.oid
         AND a.attnum = k.attnum
         AND NOT a.attisdropped
        WHERE k.ord <= i.indnkeyatts
      ) = ARRAY['user_id', 'listing_id', 'specs']
  ) INTO v_has_unique_key;

  -- Verify validated CHECK constraint enforcing duration > 0
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'public.cart_items'::regclass
      AND c.contype = 'c'
      AND c.convalidated
      AND regexp_replace(lower(pg_get_constraintdef(c.oid)), '\s+', '', 'g') IN (
        'check((duration>0))',
        'check(duration>0)'
      )
  ) INTO v_has_duration_check;

  -- Verify FK cart_items(user_id) -> auth.users(id) with ON DELETE CASCADE
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute src
      ON src.attrelid = c.conrelid
     AND src.attnum = c.conkey[1]
     AND NOT src.attisdropped
    JOIN pg_attribute tgt
      ON tgt.attrelid = c.confrelid
     AND tgt.attnum = c.confkey[1]
     AND NOT tgt.attisdropped
    WHERE c.conrelid = 'public.cart_items'::regclass
      AND c.confrelid = 'auth.users'::regclass
      AND c.contype = 'f'
      AND c.convalidated
      AND c.confdeltype = 'c'
      AND array_length(c.conkey, 1) = 1
      AND array_length(c.confkey, 1) = 1
      AND src.attname = 'user_id'
      AND tgt.attname = 'id'
  ) INTO v_has_user_fk;

  IF array_length(v_missing_columns, 1) IS NOT NULL
     OR array_length(v_incompatible, 1) IS NOT NULL
     OR array_length(v_nullable_violations, 1) IS NOT NULL
     OR array_length(v_default_violations, 1) IS NOT NULL
     OR NOT v_has_primary_key
     OR NOT v_has_unique_key
     OR NOT v_has_duration_check
     OR NOT v_has_user_fk THEN
    RAISE EXCEPTION 'cart_items migration aborted due to incompatible existing schema. Missing: [%], Type mismatches: [%], Nullable violations: [%], Default violations: [%], Primary Key(id): %, Unique(user_id, listing_id, specs): %, Positive duration CHECK: %, FK user_id->auth.users(id) ON DELETE CASCADE: %',
      COALESCE(array_to_string(v_missing_columns, ', '), ''),
      COALESCE(array_to_string(v_incompatible, ', '), ''),
      COALESCE(array_to_string(v_nullable_violations, ', '), ''),
      COALESCE(array_to_string(v_default_violations, ', '), ''),
      v_has_primary_key,
      v_has_unique_key,
      v_has_duration_check,
      v_has_user_fk
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 4. Secondary indexes (create if absent; validate existing definitions strictly)
DO $$
DECLARE
  v_idx_user_ok BOOLEAN := FALSE;
  v_idx_updated_ok BOOLEAN := FALSE;
BEGIN
  IF to_regclass('public.idx_cart_items_user_id') IS NULL THEN
    CREATE INDEX idx_cart_items_user_id
      ON public.cart_items (user_id);
  END IF;

  IF to_regclass('public.idx_cart_items_user_updated_at') IS NULL THEN
    CREATE INDEX idx_cart_items_user_updated_at
      ON public.cart_items (user_id, updated_at DESC);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_am am ON am.oid = idx.relam
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public'
      AND tbl.relname = 'cart_items'
      AND idx.relname = 'idx_cart_items_user_id'
      AND idx.relnamespace = ns.oid
      AND am.amname = 'btree'
      AND NOT i.indisunique
      AND i.indisvalid
      AND i.indisready
      AND i.indpred IS NULL
      AND i.indexprs IS NULL
      AND i.indnkeyatts = 1
      AND i.indnatts = i.indnkeyatts
      AND (
        SELECT array_agg(a.attname::text ORDER BY k.ord)
        FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a
          ON a.attrelid = tbl.oid
         AND a.attnum = k.attnum
         AND NOT a.attisdropped
        WHERE k.ord <= i.indnkeyatts
      ) = ARRAY['user_id']
  ) INTO v_idx_user_ok;

  SELECT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_am am ON am.oid = idx.relam
    JOIN pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = 'public'
      AND tbl.relname = 'cart_items'
      AND idx.relname = 'idx_cart_items_user_updated_at'
      AND idx.relnamespace = ns.oid
      AND am.amname = 'btree'
      AND NOT i.indisunique
      AND i.indisvalid
      AND i.indisready
      AND i.indpred IS NULL
      AND i.indexprs IS NULL
      AND i.indnkeyatts = 2
      AND i.indnatts = i.indnkeyatts
      AND (
        SELECT array_agg(a.attname::text ORDER BY k.ord)
        FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a
          ON a.attrelid = tbl.oid
         AND a.attnum = k.attnum
         AND NOT a.attisdropped
        WHERE k.ord <= i.indnkeyatts
      ) = ARRAY['user_id', 'updated_at']
      AND (
        SELECT array_agg(((o.opt & 1) = 1) ORDER BY o.ord)
        FROM unnest(i.indoption) WITH ORDINALITY AS o(opt, ord)
        WHERE o.ord <= i.indnkeyatts
      ) = ARRAY[FALSE, TRUE]
  ) INTO v_idx_updated_ok;

  IF NOT v_idx_user_ok OR NOT v_idx_updated_ok THEN
    RAISE EXCEPTION
      'cart_items migration aborted due to incompatible secondary indexes. idx_cart_items_user_id valid: %, idx_cart_items_user_updated_at valid: %',
      v_idx_user_ok,
      v_idx_updated_ok
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 5. Updated-at trigger (reuses public.handle_updated_at)
DO $$
DECLARE
  v_tg RECORD;
BEGIN
  -- Verify trigger: public.cart_items, enabled, BEFORE UPDATE FOR EACH ROW,
  -- all columns (empty tgattr), no WHEN condition (tgqual IS NULL), exec handle_updated_at
  SELECT t.tgenabled, t.tgtype, t.tgfoid, t.tgattr, t.tgqual
  INTO v_tg
  FROM pg_trigger t
  JOIN pg_class tbl ON tbl.oid = t.tgrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  WHERE t.tgname = 'set_cart_items_updated_at'
    AND tbl.relname = 'cart_items'
    AND ns.nspname = 'public'
    AND NOT t.tgisinternal;

  IF NOT FOUND THEN
    CREATE TRIGGER set_cart_items_updated_at
    BEFORE UPDATE ON public.cart_items
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();
  ELSIF v_tg.tgenabled NOT IN ('O', 'A')
     OR (v_tg.tgtype & 1) = 0   -- ROW
     OR (v_tg.tgtype & 2) = 0   -- BEFORE
     OR (v_tg.tgtype & 4) <> 0  -- reject INSERT
     OR (v_tg.tgtype & 8) <> 0  -- reject DELETE
     OR (v_tg.tgtype & 16) = 0  -- UPDATE
     OR (v_tg.tgtype & 32) <> 0 -- reject TRUNCATE
     OR (v_tg.tgtype & 64) <> 0 -- reject INSTEAD OF
     OR COALESCE(array_length(v_tg.tgattr::int2[], 1), 0) <> 0 -- reject UPDATE OF <cols>
     OR v_tg.tgqual IS NOT NULL -- reject WHEN (...) condition
     OR v_tg.tgfoid <> 'public.handle_updated_at()'::regprocedure THEN
    RAISE EXCEPTION 'cart_items migration aborted: existing trigger set_cart_items_updated_at on public.cart_items is incompatible (enabled=%, tgtype=%, tgattr=%, has_when=%, tgfoid=%).',
      v_tg.tgenabled,
      v_tg.tgtype,
      v_tg.tgattr::text,
      (v_tg.tgqual IS NOT NULL),
      v_tg.tgfoid::regprocedure
      USING ERRCODE = '42P07';
  END IF;
END;
$$;

-- 6. Grants & RLS (matches saved_listings hardening; zero anonymous access; no destructive DROP POLICY)
REVOKE ALL ON public.cart_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cart_items TO authenticated;
GRANT ALL ON public.cart_items TO service_role;

ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_pol RECORD;
  v_auth_role_oid OID;
  v_policy_count INTEGER := 0;
  v_policy_names TEXT[] := ARRAY[]::text[];
  v_qual_norm TEXT;
  v_check_norm TEXT;
  v_expected_exprs CONSTANT TEXT[] := ARRAY[
    'auth.uid=user_idandpublic.is_active_account',
    'auth.uid=user_idandis_active_account',
    'user_id=auth.uidandpublic.is_active_account',
    'user_id=auth.uidandis_active_account'
  ];
BEGIN
  SELECT oid INTO v_auth_role_oid
  FROM pg_roles
  WHERE rolname = 'authenticated';

  IF v_auth_role_oid IS NULL THEN
    RAISE EXCEPTION
      'cart_items migration aborted: required role authenticated does not exist.'
      USING ERRCODE = '42704';
  END IF;

  SELECT count(*)::integer, COALESCE(array_agg(p.polname::text ORDER BY p.polname), ARRAY[]::text[])
  INTO v_policy_count, v_policy_names
  FROM pg_policy p
  JOIN pg_class tbl ON tbl.oid = p.polrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  WHERE ns.nspname = 'public'
    AND tbl.relname = 'cart_items';

  SELECT p.polcmd, p.polpermissive, p.polroles, p.polqual, p.polwithcheck, p.polrelid
  INTO v_pol
  FROM pg_policy p
  JOIN pg_class tbl ON tbl.oid = p.polrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  WHERE ns.nspname = 'public'
    AND tbl.relname = 'cart_items'
    AND p.polname = 'Users manage their own cart items';

  IF NOT FOUND THEN
    IF v_policy_count <> 0 THEN
      RAISE EXCEPTION
        'cart_items migration aborted: unexpected existing RLS policies on public.cart_items: [%].',
        array_to_string(v_policy_names, ', ')
        USING ERRCODE = '42P07';
    END IF;

    CREATE POLICY "Users manage their own cart items"
    ON public.cart_items FOR ALL
    TO authenticated
    USING (
      auth.uid() = user_id
      AND public.is_active_account()
    )
    WITH CHECK (
      auth.uid() = user_id
      AND public.is_active_account()
    );
  ELSE
    IF v_policy_count <> 1 THEN
      RAISE EXCEPTION
        'cart_items migration aborted: public.cart_items has additional unexpected RLS policies: [%].',
        array_to_string(v_policy_names, ', ')
        USING ERRCODE = '42P07';
    END IF;

    v_qual_norm := lower(regexp_replace(COALESCE(pg_get_expr(v_pol.polqual, v_pol.polrelid), ''), '[\s()]+', '', 'g'));
    v_check_norm := lower(regexp_replace(COALESCE(pg_get_expr(v_pol.polwithcheck, v_pol.polrelid), ''), '[\s()]+', '', 'g'));

    IF v_pol.polcmd <> '*'
       OR NOT v_pol.polpermissive
       OR v_pol.polroles IS DISTINCT FROM ARRAY[v_auth_role_oid]
       OR NOT (v_qual_norm = ANY(v_expected_exprs))
       OR NOT (v_check_norm = ANY(v_expected_exprs)) THEN
      RAISE EXCEPTION
        'cart_items migration aborted: existing RLS policy "Users manage their own cart items" on public.cart_items is incompatible (polcmd=%, permissive=%, polroles=%, qual=%, with_check=%).',
        v_pol.polcmd,
        v_pol.polpermissive,
        v_pol.polroles,
        pg_get_expr(v_pol.polqual, v_pol.polrelid),
        pg_get_expr(v_pol.polwithcheck, v_pol.polrelid)
        USING ERRCODE = '42P07';
    END IF;
  END IF;
END;
$$;

COMMIT;
