# OTZ Phase 4 Migration Guide: Persistent `audit_logs` and Atomic Listing RPCs

## Scope
Migration file: [20261213210000_create_audit_logs_and_listing_rpcs.sql](file:///c:/Users/adity/Downloads/project/OTZ/supabase/migrations/20261213210000_create_audit_logs_and_listing_rpcs.sql)

This migration introduces:
1. **Preflight compatibility check on `public.audit_logs`:** If `public.audit_logs` already exists, checks `information_schema.columns` for every required column and compatible PostgreSQL type (`id`, `actor_id`, `action`, `entity`, `entity_id`, `before`, `after`, `metadata`, `timestamp`, `created_at`) and aborts cleanly with SQLSTATE `42P07` if incompatible, without modifying or dropping existing tables.
2. **`public.audit_logs`:** Durable PostgreSQL storage for operational audit records previously persisted only to local `src/data/db/audit_logs.json`.
3. **`public.assert_listings_service_role()`:** `SECURITY INVOKER` guard restricting privileged listing write RPCs to `service_role`.
4. **`public.otz_create_listing_with_audit(p_listing, p_actor_id)`:** Trims and validates non-empty listing IDs, normalizes missing keys and explicit JSON `null` values on JSONB array/object columns (`NULLIF(..., 'null'::jsonb)`), forces `state = 'submitted'`, `verified = false`, `is_otz_original = false`, and appends the `submit_host_listing` audit event in one PostgreSQL transaction.
5. **`public.otz_moderate_listing_with_audit(p_id, p_state, p_verified, p_rejection_reason, p_actor_id, p_action)`:** Locks the target row with `FOR UPDATE`, validates strict consistency across `p_state`, `p_verified`, and `p_action` (`publish_listing` requires `published` + `true`; `reject_listing` requires `rejected` + `false` + non-empty `p_rejection_reason`), applies transitions, and records `before`/`after` snapshots in `public.audit_logs` in one transaction.
6. **`public.otz_bulk_import_listings_with_audit(p_listings, p_actor_id)`:** Validates trimmed non-empty listing IDs, normalizes JSONB fields, inserts all CSV rows in a single `INSERT` (rolling back the entire batch on `23505` duplicate keys or check constraint failures), and appends one `csv_bulk_import` audit entry in the same transaction. In the application layer, [bulkInsertListings](file:///c:/Users/adity/Downloads/project/OTZ/src/lib/listingsRepository.js#L558) chunks explicit ID conflict pre-checks in slices of 100 before calling the atomic RPC.

## Privilege Model

- `public.audit_logs`: RLS enabled; `REVOKE ALL` executed against `PUBLIC`, `anon`, and `authenticated`, followed by `GRANT SELECT ON public.audit_logs TO authenticated` (governed by `"Admins can view audit logs"` using `public.is_listings_admin()`), and `GRANT ALL ON public.audit_logs TO service_role`. Neither `anon` nor `authenticated` has write privileges on `public.audit_logs`.
- Transactional RPCs (`assert_listings_service_role`, `otz_create_listing_with_audit`, `otz_moderate_listing_with_audit`, `otz_bulk_import_listings_with_audit`): `SECURITY INVOKER` with `SET search_path = public, auth`; `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated` and granted solely to `service_role`.

## Operational Prerequisites

1. **Dependency order:** Requires migration [20261211154500_create_listings_table.sql](file:///c:/Users/adity/Downloads/project/OTZ/supabase/migrations/20261211154500_create_listings_table.sql) (`public.listings`, `public.is_listings_admin()`) to be applied first.
2. **Required before Supabase write endpoints succeed:** When `isServerSupabaseConfigured()` is `true`, [src/lib/listingsRepository.js](file:///c:/Users/adity/Downloads/project/OTZ/src/lib/listingsRepository.js) executes writes through these RPCs so listing mutations and audit logging never succeed independently or fall back silently to local JSON. If this migration has not yet been applied to the target database, Supabase listing writes fail closed with HTTP `503`.
3. **Unconfigured local development:** When Supabase is unconfigured in non-production environments, `listingsRepository.js` writes to `FileDb` (`listings.json` + `audit_logs.json`) synchronously in development.
4. **Rollback:** Drop `otz_bulk_import_listings_with_audit`, `otz_moderate_listing_with_audit`, `otz_create_listing_with_audit`, `assert_listings_service_role`, and `public.audit_logs` only if no dependent audit records need retention.
