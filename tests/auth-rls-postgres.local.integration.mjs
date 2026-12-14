import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;

const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";
const DB_CONTAINER = "supabase_db_OTZ";

function assertLocalUrl(url, label) {
  const normalized = (url || "").trim().replace(/\/+$/, "");
  assert.equal(
    normalized,
    LOCAL_SUPABASE_URL,
    `${label} must strictly target ${LOCAL_SUPABASE_URL}, got "${normalized || "(empty)"}"`
  );
  return normalized;
}

function parseEnvText(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[trimmed.slice(0, eq).trim()] = val;
  }
  return out;
}

function runLocalPsql(sql) {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      DB_CONTAINER,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-X",
      "-q",
      "-t",
      "-A",
      "-F",
      "|",
    ],
    {
      input: sql,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }
  ).trim();
}

function getLocalSupabaseStatusEnv() {
  const supabaseCliPath = path.join(process.cwd(), "node_modules", "supabase", "dist", "supabase.js");
  const raw = fs.existsSync(supabaseCliPath)
    ? execFileSync(process.execPath, [supabaseCliPath, "status", "-o", "env"], {
        encoding: "utf8",
        shell: false,
      })
    : execFileSync("cmd.exe", ["/c", "npx.cmd", "supabase", "status", "-o", "env"], {
        encoding: "utf8",
        shell: false,
      });
  return parseEnvText(raw);
}

async function main() {
  // 1. Strict local environment and CLI guards
  loadEnvConfig(process.cwd(), false);
  assertLocalUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, "NEXT_PUBLIC_SUPABASE_URL");
  assertLocalUrl(process.env.SUPABASE_URL, "SUPABASE_URL");

  const sbStatus = getLocalSupabaseStatusEnv();
  assertLocalUrl(sbStatus.API_URL, "supabase status API_URL");

  // 2. Read-only prerequisite check: confirm base schema and Phase 4.3/4.4/4.5 triggers, policies & RPCs exist
  const preflightRaw = runLocalPsql(`
    SELECT
      COALESCE(to_regclass('public.profiles')::text, 'MISSING') || '|' ||
      COALESCE(to_regclass('public.brand_requests')::text, 'MISSING') || '|' ||
      COALESCE(to_regclass('public.vendor_submissions')::text, 'MISSING') || '|' ||
      COALESCE(to_regclass('public.enquiries')::text, 'MISSING') || '|' ||
      COALESCE(to_regclass('public.listings')::text, 'MISSING') || '|' ||
      COALESCE(to_regclass('public.saved_listings')::text, 'MISSING') || '|' ||
      COALESCE(to_regclass('public.audit_logs')::text, 'MISSING') || '|' ||
      COALESCE(to_regprocedure('public.protect_profiles_role()')::text, 'MISSING') || '|' ||
      COALESCE(to_regprocedure('public.is_active_account()')::text, 'MISSING') || '|' ||
      COALESCE(to_regprocedure('public.is_trusted_admin_or_ops()')::text, 'MISSING') || '|' ||
      COALESCE(to_regprocedure('public.is_listings_admin()')::text, 'MISSING') || '|' ||
      COALESCE(to_regprocedure('public.otz_toggle_account_suspension_with_audit(uuid,text,text)')::text, 'MISSING') || '|' ||
      COALESCE(to_regprocedure('public.otz_request_account_deletion_with_audit(uuid)')::text, 'MISSING');
  `);
  const preflightParts = preflightRaw.split("|");
  if (preflightParts.includes("MISSING")) {
    throw new Error(
      `Local PostgreSQL prerequisite schema/objects missing (${preflightRaw}). ` +
        `Apply the required base tables and Phase 4.3 hardening migrations locally before running this verification.`
    );
  }

  // 3. Execute all trigger & RLS tests strictly inside one outer BEGIN ... ROLLBACK transaction
  const testResult = runLocalPsql(`
    BEGIN;

    DO $rls$
    DECLARE
      v_brand_id UUID := '10000000-0000-4000-8000-000000000001';
      v_other_id UUID := '10000000-0000-4000-8000-000000000002';
      v_admin_id UUID := '10000000-0000-4000-8000-000000000003';
      v_admin2_id UUID := '10000000-0000-4000-8000-000000000004';
      v_ops_id UUID := '10000000-0000-4000-8000-000000000005';
      v_deleted_id UUID := '10000000-0000-4000-8000-000000000006';
      v_app_admin_id UUID := '10000000-0000-4000-8000-000000000007';
      v_rpc_res JSONB;
      v_meta JSONB;
      v_audit RECORD;
      v_restricted_state TEXT;
      v_audit_cnt_before INT;
      v_cnt INT;
    BEGIN
      -- Seed temporary auth.users + profiles + lead/enquiry test records inside rolled-back tx
      INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, aud, role, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      VALUES
        (v_brand_id, '00000000-0000-0000-0000-000000000000', 'rls-brand@test.local', 'x', now(), 'authenticated', 'authenticated', '{}'::jsonb, '{"role":"admin"}'::jsonb, now(), now()),
        (v_other_id, '00000000-0000-0000-0000-000000000000', 'rls-other@test.local', 'x', now(), 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now(), now()),
        (v_admin_id, '00000000-0000-0000-0000-000000000000', 'rls-admin@test.local', 'x', now(), 'authenticated', 'authenticated', '{"role":"admin"}'::jsonb, '{}'::jsonb, now(), now()),
        (v_admin2_id, '00000000-0000-0000-0000-000000000000', 'rls-admin2@test.local', 'x', now(), 'authenticated', 'authenticated', '{"role":"admin"}'::jsonb, '{}'::jsonb, now(), now()),
        (v_ops_id, '00000000-0000-0000-0000-000000000000', 'rls-ops@test.local', 'x', now(), 'authenticated', 'authenticated', '{"role":"ops"}'::jsonb, '{}'::jsonb, now(), now()),
        (v_deleted_id, '00000000-0000-0000-0000-000000000000', 'rls-deleted@test.local', 'x', now(), 'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now(), now()),
        (v_app_admin_id, '00000000-0000-0000-0000-000000000000', 'rls-app-admin@test.local', 'x', now(), 'authenticated', 'authenticated', '{"role":"admin"}'::jsonb, '{}'::jsonb, now(), now())
      ON CONFLICT (id) DO NOTHING;

      -- handle_new_user() must never assign 'admin' from raw_user_meta_data
      SELECT count(*) INTO v_cnt FROM public.profiles WHERE id = v_brand_id AND role IN ('admin', 'ops');
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: handle_new_user granted privileged role from user_metadata';
      END IF;

      INSERT INTO public.profiles (id, email, full_name, role, metadata)
      VALUES
        (v_brand_id, 'rls-brand@test.local', 'RLS Brand', 'brand', '{"custom_note":"keep-concurrent"}'::jsonb),
        (v_admin_id, 'rls-admin@test.local', 'RLS Admin', 'admin', '{}'::jsonb),
        (v_admin2_id, 'rls-admin2@test.local', 'RLS Admin 2', 'admin', '{"custom_admin_flag":true}'::jsonb),
        (v_ops_id, 'rls-ops@test.local', 'RLS Ops', 'ops', '{}'::jsonb),
        (v_deleted_id, 'rls-deleted@test.local', 'RLS Deleted', 'brand', '{"account_state":"deletion_requested","deletion_requested_at":"2026-12-13T00:00:00Z"}'::jsonb),
        (v_app_admin_id, 'rls-app-admin@test.local', 'AppMeta Admin Desynced', 'brand', '{}'::jsonb)
      ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, email = EXCLUDED.email, metadata = EXCLUDED.metadata;

      INSERT INTO public.listings (id, owner_account_id, owner_user_id, media_type, title, state, verified)
      VALUES ('TEST-RLS-LIST-1', 'acc-rls', v_brand_id, 'OOH', 'RLS Test Submitted Listing', 'submitted', false)
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO public.brand_requests (user_id, name, company_name, phone, email, media_channel, status)
      VALUES (NULL, 'Anon Empty Email', 'Empty Co', '9999999999', '', 'OOH', 'New');

      INSERT INTO public.vendor_submissions (user_id, name, business_name, phone, email, media_type, status)
      VALUES (NULL, 'Anon Empty Vendor', 'Empty Vendor Co', '9999999998', '', 'OOH', 'New');

      INSERT INTO public.enquiries (user_id, user_email, message, stage)
      VALUES (NULL, '', 'Guest empty email enquiry', 'Enquiry received');

      INSERT INTO public.saved_listings (user_id, listing_id, listing_data)
      VALUES (v_deleted_id, 'TEST-SAVED-DEL', '{"title":"Deleted User Saved"}'::jsonb)
      ON CONFLICT (user_id, listing_id) DO NOTHING;

      -- Switch to authenticated user (with spoofed user_metadata.role='admin' and empty JWT email)
      PERFORM set_config('role', 'authenticated', true);
      PERFORM set_config(
        'request.jwt.claims',
        json_build_object(
          'sub', v_brand_id::text,
          'role', 'authenticated',
          'email', '',
          'user_metadata', json_build_object('role', 'admin'),
          'app_metadata', json_build_object()
        )::text,
        true
      );

      -- Test A: Legitimate ordinary profile edit and active saved_listings CRUD succeed
      UPDATE public.profiles SET full_name = 'Updated RLS Brand' WHERE id = v_brand_id;

      INSERT INTO public.saved_listings (user_id, listing_id, listing_data)
      VALUES (v_brand_id, 'TEST-SAVED-KEEP', '{"title":"Active Saved Item"}'::jsonb);
      INSERT INTO public.saved_listings (user_id, listing_id, listing_data)
      VALUES (v_brand_id, 'TEST-SAVED-TMP', '{"title":"Temp Saved Item"}'::jsonb);
      SELECT count(*) INTO v_cnt FROM public.saved_listings WHERE user_id = v_brand_id;
      IF v_cnt <> 2 THEN
        RAISE EXCEPTION 'FAIL: Active user could not read own saved_listings';
      END IF;
      UPDATE public.saved_listings SET listing_data = '{"title":"Updated Saved"}'::jsonb
      WHERE user_id = v_brand_id AND listing_id = 'TEST-SAVED-TMP';
      DELETE FROM public.saved_listings WHERE user_id = v_brand_id AND listing_id = 'TEST-SAVED-TMP';

      -- Test B: Self-escalation to admin/ops via UPDATE profiles.role fails
      BEGIN
        UPDATE public.profiles SET role = 'admin' WHERE id = v_brand_id;
        RAISE EXCEPTION 'FAIL: Authenticated user modified own role to admin';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test C: Changing profiles.email fails
      BEGIN
        UPDATE public.profiles SET email = 'spoofed@test.local' WHERE id = v_brand_id;
        RAISE EXCEPTION 'FAIL: Authenticated user modified own profile email';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test D: Changing profiles.metadata.account_state fails
      BEGIN
        UPDATE public.profiles SET metadata = '{"account_state":"verified"}'::jsonb WHERE id = v_brand_id;
        RAISE EXCEPTION 'FAIL: Authenticated user modified account_state metadata';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test E: Changing profiles.id fails
      BEGIN
        UPDATE public.profiles SET id = v_other_id WHERE id = v_brand_id;
        RAISE EXCEPTION 'FAIL: Authenticated user modified own profile id';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test F: Empty JWT email must NOT match empty-email brand_requests, vendor_submissions, or enquiries
      SELECT count(*) INTO v_cnt FROM public.brand_requests WHERE email = '';
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Empty JWT email matched empty-email brand_requests row';
      END IF;

      SELECT count(*) INTO v_cnt FROM public.vendor_submissions WHERE email = '';
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Empty JWT email matched empty-email vendor_submissions row';
      END IF;

      SELECT count(*) INTO v_cnt FROM public.enquiries WHERE user_email = '';
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Empty JWT email matched empty-email enquiries row';
      END IF;

      -- Test G: Direct authenticated UPDATE tampering with restored_at / restored_by fails
      BEGIN
        UPDATE public.profiles
        SET metadata = '{"restored_at":"2026-12-13T00:00:00Z"}'::jsonb
        WHERE id = v_brand_id;
        RAISE EXCEPTION 'FAIL: Authenticated user modified restored_at metadata';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      BEGIN
        UPDATE public.profiles
        SET metadata = '{"restored_by":"attacker"}'::jsonb
        WHERE id = v_brand_id;
        RAISE EXCEPTION 'FAIL: Authenticated user modified restored_by metadata';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test H: Direct authenticated INSERT claiming admin role or restored metadata fails
      -- Switch temporarily to postgres for fixture cleanup, then restore authenticated before RLS assertions
      PERFORM set_config('role', 'postgres', true);
      DELETE FROM public.profiles WHERE id = v_other_id;
      PERFORM set_config('role', 'authenticated', true);
      PERFORM set_config(
        'request.jwt.claims',
        json_build_object(
          'sub', v_other_id::text,
          'role', 'authenticated',
          'email', 'rls-other@test.local',
          'app_metadata', json_build_object()
        )::text,
        true
      );
      BEGIN
        INSERT INTO public.profiles (id, email, full_name, role, metadata)
        VALUES (v_other_id, 'rls-other@test.local', 'Admin Insert Spoof', 'admin', '{}'::jsonb);
        RAISE EXCEPTION 'FAIL: Authenticated user inserted admin role directly';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      BEGIN
        INSERT INTO public.profiles (id, email, full_name, role, metadata)
        VALUES (v_other_id, 'rls-other@test.local', 'Restored Insert Spoof', 'brand', '{"restored_at":"2026-12-13T00:00:00Z"}'::jsonb);
        RAISE EXCEPTION 'FAIL: Authenticated user inserted restored_at metadata directly';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test I: Authenticated user cannot execute atomic suspension RPC
      BEGIN
        PERFORM public.otz_toggle_account_suspension_with_audit(v_brand_id, v_other_id::text, 'admin');
        RAISE EXCEPTION 'FAIL: Authenticated user executed service_role suspension RPC';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test J: Trusted active app_metadata.role = 'admin' can read across records,
      --         but CANNOT mutate protected account-state metadata directly without service_role
      PERFORM set_config(
        'request.jwt.claims',
        json_build_object(
          'sub', v_admin_id::text,
          'role', 'authenticated',
          'email', 'rls-admin@test.local',
          'app_metadata', json_build_object('role', 'admin')
        )::text,
        true
      );
      SELECT count(*) INTO v_cnt FROM public.enquiries WHERE user_email = '';
      IF v_cnt < 1 THEN
        RAISE EXCEPTION 'FAIL: Trusted app_metadata admin could not read enquiries';
      END IF;

      BEGIN
        UPDATE public.profiles
        SET metadata = '{"account_state":"verified","restored_at":"2026-12-13T00:00:00Z"}'::jsonb
        WHERE id = v_brand_id;
        RAISE EXCEPTION 'FAIL: Direct authenticated admin bypassed protect_profiles_role() metadata check';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test K: Service-role atomic suspension RPC enforcement
      PERFORM set_config('role', 'service_role', true);
      PERFORM set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);

      -- K1: Ops cannot suspend admin account (whether role is in profiles.role OR auth.users.raw_app_meta_data)
      BEGIN
        PERFORM public.otz_toggle_account_suspension_with_audit(v_admin2_id, v_ops_id::text, 'ops');
        RAISE EXCEPTION 'FAIL: Ops actor was allowed to suspend admin account';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      BEGIN
        PERFORM public.otz_toggle_account_suspension_with_audit(v_app_admin_id, v_ops_id::text, 'ops');
        RAISE EXCEPTION 'FAIL: Ops actor suspended user with auth.users app_metadata.role = admin';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- K2: Self-suspension denied (case-insensitive UUID match)
      BEGIN
        PERFORM public.otz_toggle_account_suspension_with_audit(v_admin_id, upper(v_admin_id::text), 'admin');
        RAISE EXCEPTION 'FAIL: Self-suspension was allowed';
      EXCEPTION WHEN SQLSTATE '22023' THEN
        NULL;
      END;

      -- K3: Deletion-requested account denied
      BEGIN
        PERFORM public.otz_toggle_account_suspension_with_audit(v_deleted_id, v_admin_id::text, 'admin');
        RAISE EXCEPTION 'FAIL: Deletion-requested account was suspended';
      EXCEPTION WHEN SQLSTATE '22023' THEN
        NULL;
      END;

      -- K4: Admin suspending brand preserves unrelated concurrent metadata keys & writes exact audit payload
      v_rpc_res := public.otz_toggle_account_suspension_with_audit(v_brand_id, v_admin_id::text, 'admin');
      IF v_rpc_res ->> 'state' <> 'suspended' THEN
        RAISE EXCEPTION 'FAIL: Expected suspended state from RPC';
      END IF;
      SELECT metadata INTO v_meta FROM public.profiles WHERE id = v_brand_id;
      IF COALESCE(v_meta ->> 'custom_note', '') <> 'keep-concurrent' THEN
        RAISE EXCEPTION 'FAIL: RPC overwrote unrelated profile metadata keys';
      END IF;
      SELECT actor_id, action, entity, entity_id, before, after
      INTO v_audit
      FROM public.audit_logs WHERE id = v_rpc_res ->> 'audit_id';
      IF NOT FOUND
         OR v_audit.actor_id <> v_admin_id::text
         OR v_audit.action <> 'suspend_account'
         OR v_audit.entity <> 'accounts'
         OR v_audit.entity_id <> v_brand_id::text
         OR (v_audit.before ->> 'state') <> 'verified'
         OR (v_audit.after ->> 'state') <> 'suspended' THEN
        RAISE EXCEPTION 'FAIL: Audit log record or before/after payload invalid for suspension RPC';
      END IF;

      -- K5: Admin suspending and restoring admin2 preserves unrelated flags and records restored_at/restored_by + audit
      v_rpc_res := public.otz_toggle_account_suspension_with_audit(v_admin2_id, v_admin_id::text, 'admin');
      IF v_rpc_res ->> 'state' <> 'suspended' THEN
        RAISE EXCEPTION 'FAIL: Expected admin2 to suspend under admin actor';
      END IF;
      v_rpc_res := public.otz_toggle_account_suspension_with_audit(v_admin2_id, v_admin_id::text, 'admin');
      IF v_rpc_res ->> 'state' <> 'verified' THEN
        RAISE EXCEPTION 'FAIL: Expected admin2 to restore under admin actor';
      END IF;
      SELECT metadata INTO v_meta FROM public.profiles WHERE id = v_admin2_id;
      IF COALESCE((v_meta ->> 'custom_admin_flag')::boolean, false) IS NOT TRUE
         OR NULLIF(COALESCE(v_meta ->> 'restored_at', ''), '') IS NULL
         OR COALESCE(v_meta ->> 'restored_by', '') <> v_admin_id::text THEN
        RAISE EXCEPTION 'FAIL: Restoration metadata or unrelated custom_admin_flag missing on admin2';
      END IF;
      SELECT action, before, after INTO v_audit FROM public.audit_logs WHERE id = v_rpc_res ->> 'audit_id';
      IF v_audit.action <> 'restore_account'
         OR (v_audit.before ->> 'state') <> 'suspended'
         OR (v_audit.after ->> 'state') <> 'verified' THEN
        RAISE EXCEPTION 'FAIL: Restore audit payload mismatch';
      END IF;

      -- K6: Audit failure inside subtransaction rolls back profile update too
      PERFORM set_config('role', 'postgres', true);
      CREATE OR REPLACE FUNCTION public.otz_temp_fail_audit_trigger()
      RETURNS TRIGGER LANGUAGE plpgsql AS $fn$
      BEGIN
        RAISE EXCEPTION 'Simulated audit failure';
      END;
      $fn$;
      CREATE TRIGGER trg_temp_fail_audit BEFORE INSERT ON public.audit_logs
      FOR EACH ROW EXECUTE FUNCTION public.otz_temp_fail_audit_trigger();
      PERFORM set_config('role', 'service_role', true);
      BEGIN
        PERFORM public.otz_toggle_account_suspension_with_audit(v_brand_id, v_admin_id::text, 'admin');
        RAISE EXCEPTION 'FAIL: Expected simulated audit failure';
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
      PERFORM set_config('role', 'postgres', true);
      DROP TRIGGER IF EXISTS trg_temp_fail_audit ON public.audit_logs;
      DROP FUNCTION IF EXISTS public.otz_temp_fail_audit_trigger();
      PERFORM set_config('role', 'service_role', true);
      SELECT metadata INTO v_meta FROM public.profiles WHERE id = v_brand_id;
      IF COALESCE(v_meta ->> 'account_state', '') <> 'suspended' THEN
        RAISE EXCEPTION 'FAIL: Profile metadata was modified despite audit rollback';
      END IF;

      -- Test L: Database-level RLS blocks suspended & deletion_requested users (including privileged JWTs)
      -- Suspend v_ops_id via service_role first
      v_rpc_res := public.otz_toggle_account_suspension_with_audit(v_ops_id, v_admin_id::text, 'admin');
      IF v_rpc_res ->> 'state' <> 'suspended' THEN
        RAISE EXCEPTION 'FAIL: Failed to suspend ops test user';
      END IF;

      PERFORM set_config('role', 'authenticated', true);
      PERFORM set_config(
        'request.jwt.claims',
        json_build_object(
          'sub', v_ops_id::text,
          'role', 'authenticated',
          'email', 'rls-ops@test.local',
          'app_metadata', json_build_object('role', 'ops')
        )::text,
        true
      );

      SELECT count(*) INTO v_cnt FROM public.audit_logs;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended ops JWT read audit_logs via RLS';
      END IF;
      SELECT count(*) INTO v_cnt FROM public.enquiries;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended ops JWT read enquiries via RLS';
      END IF;
      SELECT count(*) INTO v_cnt FROM public.brand_requests;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended ops JWT read brand_requests via RLS';
      END IF;
      SELECT count(*) INTO v_cnt FROM public.vendor_submissions;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended ops JWT read vendor_submissions via RLS';
      END IF;
      SELECT count(*) INTO v_cnt FROM public.listings WHERE state <> 'published';
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended ops JWT read non-published listings via RLS';
      END IF;

      UPDATE public.profiles SET full_name = 'Suspended Ops Tamper' WHERE id = v_ops_id;
      GET DIAGNOSTICS v_cnt = ROW_COUNT;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended ops updated own profile via RLS';
      END IF;

      BEGIN
        UPDATE public.profiles SET metadata = '{"account_state":"verified"}'::jsonb WHERE id = v_ops_id;
        GET DIAGNOSTICS v_cnt = ROW_COUNT;
        IF v_cnt <> 0 THEN
          RAISE EXCEPTION 'FAIL: Suspended ops cleared own suspension via RLS';
        END IF;
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test M: Suspended & deletion_requested ordinary accounts cannot read/update own listings, profiles, or submit leads
      PERFORM set_config(
        'request.jwt.claims',
        json_build_object(
          'sub', v_brand_id::text,
          'role', 'authenticated',
          'email', 'rls-brand@test.local',
          'app_metadata', json_build_object()
        )::text,
        true
      );
      SELECT count(*) INTO v_cnt FROM public.listings WHERE id = 'TEST-RLS-LIST-1';
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended owner viewed non-published listing via RLS';
      END IF;
      UPDATE public.listings SET title = 'Tampered By Suspended Owner' WHERE id = 'TEST-RLS-LIST-1';
      GET DIAGNOSTICS v_cnt = ROW_COUNT;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended owner updated listing via RLS';
      END IF;
      SELECT count(*) INTO v_cnt FROM public.profiles WHERE id = v_brand_id;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended user read own profile via RLS';
      END IF;
      SELECT count(*) INTO v_cnt FROM public.saved_listings WHERE user_id = v_brand_id;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended user read own saved_listings via RLS';
      END IF;
      UPDATE public.saved_listings SET listing_data = '{"tamper":true}'::jsonb WHERE user_id = v_brand_id;
      GET DIAGNOSTICS v_cnt = ROW_COUNT;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended user updated own saved_listings via RLS';
      END IF;
      DELETE FROM public.saved_listings WHERE user_id = v_brand_id;
      GET DIAGNOSTICS v_cnt = ROW_COUNT;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Suspended user deleted own saved_listings via RLS';
      END IF;
      BEGIN
        INSERT INTO public.saved_listings (user_id, listing_id, listing_data)
        VALUES (v_brand_id, 'TEST-SAVED-DENIED', '{}'::jsonb);
        RAISE EXCEPTION 'FAIL: Suspended user inserted into saved_listings via RLS';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Deletion-requested user checks
      PERFORM set_config(
        'request.jwt.claims',
        json_build_object(
          'sub', v_deleted_id::text,
          'role', 'authenticated',
          'email', 'rls-deleted@test.local',
          'app_metadata', json_build_object()
        )::text,
        true
      );
      SELECT count(*) INTO v_cnt FROM public.profiles WHERE id = v_deleted_id;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Deletion-requested user read own profile via RLS';
      END IF;
      SELECT count(*) INTO v_cnt FROM public.saved_listings WHERE user_id = v_deleted_id;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'FAIL: Deletion-requested user read own saved_listings via RLS';
      END IF;
      BEGIN
        INSERT INTO public.saved_listings (user_id, listing_id, listing_data)
        VALUES (v_deleted_id, 'TEST-SAVED-DEL-DENIED', '{}'::jsonb);
        RAISE EXCEPTION 'FAIL: Deletion-requested user inserted saved_listings via RLS';
      EXCEPTION WHEN SQLSTATE '42501' THEN
        NULL;
      END;

      -- Test N: Atomic account deletion RPC preserves unrelated/suspension metadata and blocks subsequent restore
      PERFORM set_config('role', 'service_role', true);
      PERFORM set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
      v_rpc_res := public.otz_request_account_deletion_with_audit(v_brand_id);
      IF v_rpc_res ->> 'state' <> 'deletion_requested' THEN
        RAISE EXCEPTION 'FAIL: Expected deletion_requested state from deletion RPC';
      END IF;
      SELECT metadata INTO v_meta FROM public.profiles WHERE id = v_brand_id;
      IF COALESCE(v_meta ->> 'custom_note', '') <> 'keep-concurrent'
         OR NULLIF(COALESCE(v_meta ->> 'suspended_at', ''), '') IS NULL
         OR NULLIF(COALESCE(v_meta ->> 'deletion_requested_at', ''), '') IS NULL THEN
        RAISE EXCEPTION 'FAIL: Deletion RPC overwrote unrelated or prior suspension metadata';
      END IF;
      BEGIN
        PERFORM public.otz_toggle_account_suspension_with_audit(v_brand_id, v_admin_id::text, 'admin');
        RAISE EXCEPTION 'FAIL: Restoration was permitted after deletion_requested RPC';
      EXCEPTION WHEN SQLSTATE '22023' THEN
        NULL;
      END;

      -- Test O: Non-restorable restricted states (deletion_requested, deleted, disabled, banned, deactivated) rejected
      FOREACH v_restricted_state IN ARRAY ARRAY['deletion_requested', 'deleted', 'disabled', 'banned', 'deactivated']
      LOOP
        PERFORM set_config('role', 'postgres', true);
        INSERT INTO public.profiles (id, email, full_name, role, metadata)
        VALUES (
          v_other_id,
          'rls-other@test.local',
          'RLS Other Restricted',
          'brand',
          jsonb_build_object('account_state', v_restricted_state, 'keep_key', 'untouched')
        )
        ON CONFLICT (id) DO UPDATE
          SET metadata = jsonb_build_object('account_state', v_restricted_state, 'keep_key', 'untouched');

        SELECT count(*) INTO v_audit_cnt_before FROM public.audit_logs WHERE entity_id = v_other_id::text;

        PERFORM set_config('role', 'service_role', true);
        PERFORM set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
        BEGIN
          PERFORM public.otz_toggle_account_suspension_with_audit(v_other_id, v_admin_id::text, 'admin');
          RAISE EXCEPTION 'FAIL: Suspension toggle allowed non-restorable state %', v_restricted_state;
        EXCEPTION WHEN SQLSTATE '22023' THEN
          NULL;
        END;

        SELECT metadata INTO v_meta FROM public.profiles WHERE id = v_other_id;
        IF COALESCE(v_meta ->> 'account_state', '') <> v_restricted_state
           OR COALESCE(v_meta ->> 'keep_key', '') <> 'untouched' THEN
          RAISE EXCEPTION 'FAIL: Restricted state % metadata altered despite rejection', v_restricted_state;
        END IF;

        SELECT count(*) INTO v_cnt FROM public.audit_logs WHERE entity_id = v_other_id::text;
        IF v_cnt <> v_audit_cnt_before THEN
          RAISE EXCEPTION 'FAIL: Unexpected audit row written for rejected restricted state %', v_restricted_state;
        END IF;
      END LOOP;
    END;
    $rls$;

    SELECT 'RLS_POSTGRES_VERIFICATION_PASS';

    ROLLBACK;
  `);

  assert.match(testResult, /RLS_POSTGRES_VERIFICATION_PASS/);
  console.log("POSTGRES_AUTH_RLS_VERIFICATION: PASS (rolled back cleanly)");
}

main().catch((err) => {
  console.error("Phase 4.3 PostgreSQL RLS verification aborted:", err.message || err);
  process.exit(1);
});
