# OTZ (Own The Zone) — Phase 6 Production Readiness Runbook

Status: Pre-launch preparation complete on local stack (`feature/backend-day1`). Production Supabase and DNS remain untouched.

---

## 1. Environment Variable Matrix (Vercel & Production)

| Category | Variable | Exposure | Required in Prod | Notes |
| --- | --- | --- | --- | --- |
| Public Config | `NEXT_PUBLIC_SUPABASE_URL` | Browser + Server | Yes | HTTPS Supabase project URL (`https://<ref>.supabase.co`). Blocked if localhost/127.0.0.1 on Vercel (`VERCEL=1`). |
| Public Config | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser + Server | Yes | Public `anon` key only (`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` also supported). |
| Public Config | `NEXT_PUBLIC_SITE_URL` | Browser + Server | Recommended | Canonical production HTTPS URL for domain metadata & OAuth redirect consistency. |
| Server Supabase | `SUPABASE_URL` | Server-only (`server-only`) | Recommended | Explicit HTTPS project URL for privileged server client (`src/lib/envServer.js`). |
| Server Supabase | `SUPABASE_SERVICE_ROLE_KEY` | Server-only (`server-only`) | Yes | Bypasses RLS in trusted server APIs & RPCs; rejected if equal to `NEXT_PUBLIC_SUPABASE_ANON_KEY`. |
| Auth Secret | `AUTH_SECRET` | Server-only (`server-only`) | Yes | Minimum 16 chars (use >= 32 random bytes); signs revocable `otz_adm.*` HMAC tokens. |
| Admin Identity | `ADMIN_EMAIL` | Server-only | Yes | Must match a verified Supabase Auth user provisioned with `app_metadata.role = "admin"` via `scripts/provision-admin-claim.mjs`. |
| Admin Identity | `ADMIN_PASSWORD` | Server-only | Yes | Strong unique credential; checked via `safeCompare` before fallback/promotion. |
| Optional Email/SMS | Custom SMTP / Twilio | Supabase Dashboard | Recommended / Optional | Required for Supabase Auth confirmation/reset emails (`[auth.email.smtp]`) and Phone SMS OTP (`[auth.sms]`). |

---

## 2. Production Database Migration Plan (DO NOT RUN UNAPPROVED)

### Confirmed Baseline Production Facts
- Existing live production tables reported before Phase 4: `public.brand_requests`, `public.vendor_submissions` (note legacy `vendor_submissions` RLS trusting `user_metadata.role` is replaced cleanly by hardened migrations).
- Do **not** assume live production matches local schema before running read-only inspection queries below.

### Step 2.1 Read-Only Pre-Flight Inspection (Run against linked/read-only connection)
```sql
SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema IN ('public', 'supabase_migrations')
ORDER BY table_schema, table_name;

SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;

SELECT schemaname, tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;
```

### Step 2.2 Pre-Migration Logical Backup & Tested Restore Procedure
- Take both a Supabase Dashboard snapshot (or PITR point) and a custom-format logical dump (`-Fc`):
```powershell
pg_dump --dbname="<PRODUCTION_DIRECT_POSTGRES_URL>" -Fc --no-owner --no-privileges --schema=auth --schema=public --schema=supabase_migrations -f "otz_prod_pre_migration_backup.dump"
```
- **Restore rehearsal verified against isolated scratch Postgres DB**:
```powershell
psql --dbname="<TARGET_ADMIN_POSTGRES_URL>" -v ON_ERROR_STOP=1 -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA extensions;"
pg_restore --dbname="<TARGET_DB_URL>" --no-owner --no-privileges --exit-on-error "otz_prod_pre_migration_backup.dump"
```
*(Important: run `pg_restore` against a freshly dropped `public` schema without `--clean`, because Supabase `pg_dump` RLS `DROP POLICY` statements fail if `--clean` executes before table creation in a blank DB.)*

### Step 2.3 Ordered Forward Migration Chain (`supabase/migrations/`)
1. `20261211154500_create_listings_table.sql` — `public.listings`, `tsvector` FTS, JSONB/numeric checks, moderation triggers, `is_listings_admin()`.
2. `20261213210000_create_audit_logs_and_listing_rpcs.sql` — `public.audit_logs`, `otz_create_listing_with_audit`, `otz_moderate_listing_with_audit`, `otz_bulk_insert_listings_with_audit`.
3. `20261213213000_create_base_operational_tables.sql` — Idempotent `profiles`, `brand_requests`, `enquiries`, `vendor_submissions`, `saved_listings` (preserving existing tables/rows), hardened `handle_new_user()`.
4. `20261213221500_harden_auth_profiles_and_rls.sql` — Non-empty email ownership policies on `brand_requests`, `vendor_submissions`.
5. `20261213223000_harden_profiles_role_and_rls.sql` — Protects `profiles.id`, `role`, `email`, and restriction metadata; active-account policies.
6. `20261213224500_harden_enquiries_rls.sql` — Enquiries RLS + safe email ownership checks.
7. `20261213230000_protect_profiles_restored_metadata.sql` — Protects `restored_at`/`restored_by` metadata keys from self-mutation.
8. `20261213231500_create_atomic_account_suspension_rpc.sql` — Transactional `otz_toggle_account_suspension_with_audit`.
9. `20261213233000_enforce_active_account_helpers_and_rpcs.sql` — `is_active_account()`, `is_trusted_admin_or_ops()` restriction enforcement, `otz_request_account_deletion_with_audit`.
10. `20261213234500_enforce_active_account_enquiries_rls.sql` — Active-account check on `public.enquiries` RLS.
11. `20261213235000_harden_saved_listings_rls.sql` — Active-account check on `public.saved_listings` RLS.
12. `20261213235500_harden_suspension_restricted_states.sql` — Rejects restoration of `deletion_requested`/`deleted`/`disabled`/`banned`/`deactivated` accounts.
13. `20261214113000_create_admin_sessions_and_revocation.sql` — Revocable `public.admin_sessions` registry (`service_role` only).

### Step 2.4 Data Import Plan (100 Operational Listings from `src/data/db/listings.json`)
- Validate `src/data/db/listings.json` (100 records `AD-001`..`AD-0100`, all `state = 'published'`, `owner_account_id = 'acc-ops-1'`, `owner_user_id = null`).
- **Safety note**: `scripts/import-listings-to-supabase.mjs` intentionally enforces a local-only URL guard (`localhost` / `127.0.0.1` / `::1`) so it can never be run against production by accident. For Phase 7 production seeding, import through an explicit operator-reviewed maintenance script targeting `public.listings` with `ignoreDuplicates: true` (`ON CONFLICT (id) DO NOTHING`), verifying zero existing rows overwritten and all 100 IDs verified post-import.

### Step 2.5 Post-Migration Validation Queries & Admin Claim Provisioning
```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('listings', 'audit_logs', 'profiles', 'brand_requests', 'vendor_submissions', 'enquiries', 'saved_listings', 'admin_sessions')
ORDER BY table_name;

SELECT count(*) AS total_listings, count(*) FILTER (WHERE id LIKE 'AD-%') AS seed_listings FROM public.listings;
SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r';
```
- Provision trusted `app_metadata.role = "admin"` in production Supabase Auth:
  `node scripts/provision-admin-claim.mjs --email <ADMIN_EMAIL> --supabase-url https://<ref>.supabase.co --confirm-project-ref <ref>`

### Step 2.6 Rollback & Recovery Plan
- If any migration fails midway (`BEGIN ... COMMIT` transactions roll back automatically per migration), capture the failed version, inspect `supabase_migrations.schema_migrations`, and **restore** pre-existing tables (`brand_requests`, `vendor_submissions`, `auth.users`) from `otz_prod_pre_migration_backup.sql` via `psql` into a verified clean/staging database before re-attempting.

---

## 3. Backup & Restore Capabilities vs Exclusions
- **`pg_dump --schema=public --schema=supabase_migrations` captures**: Table DDL, operational rows (`listings`, `audit_logs`, `profiles`, `brand_requests`, `vendor_submissions`, `enquiries`, `saved_listings`, `admin_sessions`), indexes, RLS policies, PL/pgSQL functions, triggers, constraints, and migration history.
- **What `pg_dump --schema=public` does NOT capture**:
  - `auth.users`, `auth.identities`, `auth.sessions`, or GoTrue provider settings (`--schema=auth` must be dumped separately or managed via Supabase backups).
  - Supabase Storage bucket objects (not currently used by OTZ; external HTTPS Unsplash + static `/public/images/**` SVGs committed in Git).
  - Supabase Dashboard project secrets, SMTP credentials, OAuth client secrets, URL redirect allowlists, and Vercel environment variables.

---

## 4. Storage, Email, OAuth & OTP Provider Readiness
- **Static & Media Assets**: `457` files in `public/` (~1.35 MB) deployed automatically by Vercel CDN, plus Unsplash HTTPS assets allowed in `next.config.mjs`. `listingsRepository.js` enforces safe `/...` relative paths or `http(s)://` URLs on `image_url`. No Supabase Storage buckets are used.
- **Email Confirmation & Password Reset**: Works locally via Mailpit; **production requires custom SMTP** configured in Supabase Dashboard (`Auth -> Settings -> SMTP`, e.g., Resend/SendGrid/SES) so confirmation/recovery emails aren't blocked by built-in sandbox limits (`2/hour`).
- **Google OAuth**: Works through Supabase Auth `/auth/callback` using `httpOnly` `otz_session`; production Supabase Dashboard must add `https://<domain>/auth/callback` and `https://<domain>/reset-password` to Redirect URLs and set `Site URL` to the live HTTPS domain.
- **Phone SMS OTP**: Intentionally disabled in production (`503` explicit unavailable message + lead capture preserved in `LeadPopup` and `/api/auth`) until an SMS provider (Twilio/MessageBird/Vonage) is enabled in Supabase Auth.
- **Brand/Vendor/Enquiry Alerts**: Saved cleanly to Postgres tables and viewable in Admin Console (`/admin`) and Host Dashboard (`/dashboard`); automated outbound email/Slack alerts on new leads require optional webhook/SMTP provider wiring if desired post-launch.

---

## 5. Secret Rotation Procedures
1. **`AUTH_SECRET`**: Rotate in Vercel Environment Variables; redeploy cleanly. Existing `otz_adm.*` tokens signed by the old secret immediately become invalid; admins sign in again to obtain a fresh `admin_sessions` row.
2. **`SUPABASE_SERVICE_ROLE_KEY`**: Generate new service-role key or rotate JWT secret in Supabase Dashboard -> update Vercel -> redeploy. Zero exposure to client bundles (`server-only` + `.next/static` verified).
3. **`ADMIN_PASSWORD` / Compromise Response**: Revoke all rows in `public.admin_sessions` (`UPDATE public.admin_sessions SET revoked_at = now(), revoked_reason = 'security_rotation' WHERE revoked_at IS NULL;`), reset user password + invalidate GoTrue sessions, update Vercel env, redeploy.

---

## 6. Vercel Deployment & Domain/DNS Checklist
1. Import repository on Vercel (Framework: **Next.js**, Node Runtime: **>= 20.9.0**, Build Command: `npm run build`).
2. Populate all required Production & Preview Environment Variables (strictly HTTPS `supabase.co` URL — never `127.0.0.1`). Ensure outbound network during build for `next/font/google` (`Geist` & `Geist Mono`).
3. Connect custom domain in Vercel (`Project Settings -> Domains`), configure Registrar `A` (`76.76.21.21` per current Vercel DNS guidance) / `CNAME` (`cname.vercel-dns.com`), wait for TLS/HTTPS certificate issuance, verify apex->`www` or `www`->apex 301 redirect.
4. Set `NEXT_PUBLIC_SITE_URL=https://<live-domain>`, update Supabase `Site URL` + `Redirect URLs` (`https://<live-domain>/auth/callback`, `https://<live-domain>/reset-password`), update Google Cloud OAuth authorized redirect URI (`https://<project-ref>.supabase.co/auth/v1/callback`).
