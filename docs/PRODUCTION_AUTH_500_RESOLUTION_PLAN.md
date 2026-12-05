# Production authentication HTTP 500 — resolution plan

**Incident:** `GET /api/auth/me/` returns HTTP 500 in production.

**Status:** Diagnosis confirmed; production schema state **unknown**; production **not fixed**. Investigation gate: **`HOLD`** at Q0 (session login identity `MISMATCH`; endpoint/connection method `UNKNOWN`).

**Operation class of this document:** planning and review only. No database was contacted, no SQL was executed, and no migration, deployment, commit, or push was performed while producing it.

**Date:** 2026-12-02

**Related documents (conclusions preserved):**

- [`API_AUTH_ME_PRODUCTION_500_INVESTIGATION.md`](API_AUTH_ME_PRODUCTION_500_INVESTIGATION.md)
- [`API_AUTH_ME_500_EVIDENCE_AND_REMEDIATION_GATE.md`](API_AUTH_ME_500_EVIDENCE_AND_REMEDIATION_GATE.md)
- [`STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md`](STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md)
- [`STAGING_MIGRATION_VERIFICATION_RUNBOOK.md`](STAGING_MIGRATION_VERIFICATION_RUNBOOK.md)
- [`PRODUCTION_SCHEMA_MISMATCH_REMEDIATION.md`](PRODUCTION_SCHEMA_MISMATCH_REMEDIATION.md)
- [`PRODUCTION_SCHEMA_MISMATCH_INVESTIGATION.md`](PRODUCTION_SCHEMA_MISMATCH_INVESTIGATION.md)

**Primary deliverables:**

- This plan.
- [`PRODUCTION_READ_ONLY_SCHEMA_CHECK.sql`](PRODUCTION_READ_ONLY_SCHEMA_CHECK.sql) — SELECT/WITH-only diagnostics Q0–Q22.

---

## Safety statement

This plan does **not** authorize any database connection or change.

While it was produced:

- No connection was made to production, staging, Supabase, Render, Vercel, or any hosted database.
- No SQL was executed.
- No migration was applied, re-run, or generated.
- No DDL, DML, `GRANT`, `REVOKE`, role change, ownership change, or environment change was made.
- No credentials, tokens, connection strings, project secrets, or personal data were printed.
- `.kilo/` was not inspected or modified.
- Nothing was committed, pushed, branched, or deployed.

Production state is **UNKNOWN** until an authorized operator runs the read-only checks and records the results. Staging evidence never proves production state.

---

## 0. Authoritative project identity and deployment baseline

The following references are authoritative for this investigation. They do not prove service health, deployed code, or database schema.

| Component | Authoritative reference | Verification status |
|---|---|---|
| GitHub repository | `https://github.com/HakizimanaBahati/blood-donor-registry` | Local clone remote matches this URL. |
| Production frontend | `https://blood-donor-registry-wheat.vercel.app/` | URL supplied; deployed commit **UNKNOWN**. |
| Production backend | `https://blood-donor-registry-pkel.onrender.com` | URL supplied; deployed commit **UNKNOWN**. |
| Supabase production project | `https://qfqfyadsgmmyfcfoaozq.supabase.co` | Project reference `qfqfyadsgmmyfcfoaozq`; live identity **NOT YET VERIFIED** from this workspace. |

Architecture assumed by the evidence:

- Next.js frontend on Vercel.
- Django REST Framework backend on Render.
- Supabase PostgreSQL database.
- Supabase Auth issues the tokens.
- Django verifies JWTs and resolves application roles from `public.profiles`.
- PostgreSQL RLS enforces database access controls.
- Supabase SQL migrations own the schema; Django migrations do not.

### 0.1 Project identity gate

Before any separately authorized production read-only investigation:

1. The operator must confirm in the Supabase dashboard that the selected project reference is exactly `qfqfyadsgmmyfcfoaozq` and that its URL is `https://qfqfyadsgmmyfcfoaozq.supabase.co`.
2. The operator must confirm that the Render backend's database target and `SUPABASE_URL` correspond to that same project, without printing or copying the connection string or any secret.
3. The operator must confirm the Render service identity is `https://blood-donor-registry-pkel.onrender.com` and record the deployed commit identifier when it is independently available.
4. The operator must confirm the Vercel project identity is `https://blood-donor-registry-wheat.vercel.app/` and record the deployed commit identifier when it is independently available.
5. At least two independent facts must agree: project reference, database name, session login role, Render service identity, or Vercel deployment metadata.
6. If the project reference cannot be confirmed as `qfqfyadsgmmyfcfoaozq`, **STOP**. Do not run the read-only script and do not treat any result as production evidence.

SQL alone cannot prove the Supabase project reference. Q0 identifies the database/session; the project reference must be confirmed from the Supabase dashboard and the Render configuration mapping.

### 0.2 Repository and deployment baseline

Locally observed on 2026-12-02, without contacting GitHub or any hosted service:

| Fact | Observed value |
|---|---|
| Remote | `https://github.com/HakizimanaBahati/blood-donor-registry.git` |
| Branch | `main` |
| Local HEAD / `origin/main` | `494e5ad3f90f162ce8cd0f90e139973670d5188a` |
| HEAD commit date | `2026-11-30T11:46:06+02:00` |
| HEAD subject | `feat(auth): add registration and admin approval workflow` |
| Working tree | Dirty; several pre-existing modifications are present |
| Deployed Render commit | **UNKNOWN** |
| Deployed Vercel commit | **UNKNOWN** |

These are repository facts, not deployment facts.

- Do not assume GitHub `main` matches the deployed Render or Vercel versions.
- The production traceback shape is older than the current worktree, so the deployed backend is not proven to equal local HEAD.
- Record deployed commit identifiers only when Render/Vercel or another independent source provides them.
- Do not deploy, push, or synchronize anything to make the versions match during diagnosis.

---

## 1. Incident summary

| Item | Value |
|---|---|
| Failing endpoint | `GET /api/auth/me/` |
| Production backend | `https://blood-donor-registry-pkel.onrender.com` |
| Production frontend | `https://blood-donor-registry-wheat.vercel.app/` |
| Observed response | HTTP 500 |
| Observed body | `{"error":{"code":"internal_error","message":"An unexpected error occurred. Please try again later.","details":null}}` |
| Confirmed database error | `django.db.utils.ProgrammingError: column profiles.status does not exist` |
| Failure location | authenticated profile lookup in `backend/authentication/services.py`, `get_app_user()` |
| Observed traceback timestamp | `[02/Dec/2026:18:34:11 +0000]` |
| Current production fix status | **Not fixed** |
| Current production schema status | **Unknown** |
| Current blocker | Read-only access was authorized; Q0 stopped because the observed session login role did not match the configured connection identity. Independently confirm the expected role before resuming. |

The endpoint itself is small: `MeView.get()` only serializes `request.user`. The database work happens earlier, in DRF authentication, when `SupabaseJWTAuthentication.authenticate()` calls `get_app_user()`.

Local worktree evidence:

- `backend/authentication/authentication.py:77` calls `get_app_user(verified.subject, request_id=request_id)`.
- `backend/authentication/services.py:101` defines `get_app_user(subject, *, request_id=None)`.
- The production traceback references `get_app_user(verified.subject)` at `services.py:53`.

The deployed production build is therefore **older than the current worktree**. Diagnostics and error-logging changes visible in the worktree are not proven to be deployed. Do not use local line numbers to claim production runtime state.

### 1.1 Security follow-up

A live Bearer token was exposed during earlier evidence collection. The operator must treat it as compromised and revoke/rotate it independently of this schema incident. This plan does not handle token revocation.

---

## 2. Confirmed runtime cause

### 2.1 Confirmed

The production process reached the profile query and PostgreSQL rejected it because the resolved `profiles` relation has no `status` column.

Evidence:

1. The error class is `django.db.utils.ProgrammingError`.
2. The message is the PostgreSQL `undefined_column` message for `profiles.status`.
3. `get_app_user()` selects the unmanaged `Profile` model.
4. `Profile` declares `status = models.CharField(max_length=20, default="active")`.
5. The compiled query therefore references `profiles.status`.
6. `MeView` performs no independent query, so the failure is in authentication/profile resolution.

### 2.2 Strongly inferred, not directly observed

The SQLSTATE is **inferred** as `42703` (`undefined_column`) from the PostgreSQL message text. The production traceback does not print `diag.sqlstate`. The worktree diagnostics that would log a validated SQLSTATE are not proven to be deployed.

### 2.3 Not established

The repository cannot establish **why** the resolved relation lacks `status`. Valid possibilities:

- `0011_registration_workflow.sql` was never applied.
- `0011` was applied partially and failed before adding the column (or before committing visible state).
- `0011` was applied to a different database/project/schema than the one serving the API.
- The session search path resolves a different `profiles` relation.
- A restore or branch reset reverted the schema.
- Catalog visibility or privileges prevent a reliable conclusion.

These possibilities are classified in the decision matrix in section 8. Do not choose a repair until the actual schema and security objects are compared.

### 2.4 Why the response is 500, not 401/403

`get_app_user()` catches `DatabaseError`, logs metadata, and re-raises. `common/errors.py` therefore treats it as an unhandled exception and returns `internal_error` with HTTP 500. This is the correct security boundary: a database/schema failure is not an authentication failure and must not be disguised as 401 or 403.

---

## 3. Stage A — Expected database schema

### 3.1 Complete expected `public.profiles` structure after `0011`

`0002_tables.sql:38-50` creates the base table. `0011_registration_workflow.sql:48-103` adds lifecycle columns, constraints, indexes, and the update trigger.

| Column | Expected type | Null | Default | Constraints / notes |
|---|---|---|---|---|
| `id` | `uuid` | NO | none | Primary key; foreign key to `auth.users(id)` with `ON DELETE CASCADE`. This is the Supabase Auth user id, not a generated application id. |
| `full_name` | `varchar(200)` | NO | none | `profiles_full_name_not_blank`: `length(btrim(full_name)) > 1`. |
| `role` | `varchar(20)` | YES after `0011` | none | `profiles_role_valid`: `role IS NULL OR role IN ('admin','hospital')`, added `NOT VALID`. `0011` drops the original `NOT NULL`. |
| `status` | `varchar(20)` | NO | `'active'` | `profiles_status_valid`: `status IN ('pending','approved','active','rejected','suspended')`, added `NOT VALID`. **The column whose absence causes the incident.** |
| `email` | `varchar(320)` | YES | none | `profiles_email_format`, added `NOT VALID`. |
| `phone` | `varchar(40)` | YES | none | `profiles_phone_format`, added `NOT VALID`. |
| `hospital_id` | `uuid` | YES | none | Foreign key to `public.hospitals(id)` with `ON DELETE RESTRICT`. |
| `created_at` | `timestamptz` | NO | `now()` | Set on insert. |
| `updated_at` | `timestamptz` | NO | `now()` | Maintained by `trg_profiles_updated_at` before update. |

**Correction to a common assumption:** `profiles.id` has **no** `gen_random_uuid()` default in `0002`. It is supplied by the Supabase Auth / registration workflow and references `auth.users(id)`. Any plan that assumes an application-generated id is wrong.

Expected constraint set on `profiles` after `0011`:

- `profiles_pkey` — primary key on `id`.
- `profiles_id_fkey` — `id` references `auth.users(id)` on delete cascade.
- `profiles_hospital_id_fkey` — `hospital_id` references `hospitals(id)` on delete restrict.
- `profiles_full_name_not_blank` — checked.
- `profiles_role_valid` — replaced by `0011`, `NOT VALID`.
- `profiles_role_hospital_consistent` — replaced by `0011`, `NOT VALID`.
- `profiles_status_valid` — new in `0011`, `NOT VALID`.
- `profiles_email_format` — new in `0011`, `NOT VALID`.
- `profiles_phone_format` — new in `0011`, `NOT VALID`.

Auto-generated constraint names may differ on a database created by a different tool, so the read-only check lists actual constraints and definitions instead of relying only on names.

### 3.2 `profiles.status` contract

| Property | Expected value |
|---|---|
| Type | `character varying(20)` |
| Nullability | `NOT NULL` |
| Default | `'active'` |
| Constraint name | `profiles_status_valid` |
| Constraint state | Added `NOT VALID` by `0011` |
| Permitted values | `pending`, `approved`, `active`, `rejected`, `suspended` |
| Semantics | Authoritative application lifecycle state; never taken from a JWT claim |

Application handling in `get_app_user()`:

- `pending` → `AccountStatusError("account_pending_approval")` → HTTP 403.
- `approved` → `AccountStatusError("account_not_activated")` → HTTP 403.
- `rejected` → `AccountStatusError("account_rejected")` → HTTP 403.
- `suspended` → `AccountStatusError("account_suspended")` → HTTP 403.
- Any other non-`active` value → `AccountStatusError("role_not_assigned")` → HTTP 403.
- `active` → proceed to role/hospital checks.

Because the constraint is `NOT VALID`, pre-existing rows are not rewritten. It still applies to new writes and to updates of existing rows.

### 3.3 Objects added or changed by `0011`

Role/session bootstrap:

- Ensures `bdr_api` exists with `LOGIN NOINHERIT NOSUPERUSER NOREPLICATION NOBYPASSRLS`, or repairs its attributes.
- `GRANT USAGE ON SCHEMA public TO bdr_api`.
- `GRANT authenticated TO bdr_api`.
- `public.bdr_trusted_backend_session()` returns true only when `session_user IN ('bdr_api','postgres')`; EXECUTE is revoked from `PUBLIC`, `anon`, `authenticated`, `service_role` and granted to `bdr_api`.

Profile lifecycle:

- Adds `status`, `email`, `phone`, `updated_at`.
- Because `status` is added `NOT NULL DEFAULT 'active'`, PostgreSQL assigns `active` to every pre-existing profile row. This preserves existing users, but it also means any legacy row that should have been `pending`/`suspended` is treated as active until an operator corrects it.
- Copies `email` from `auth.users` where it is currently null.
- Replaces/creates the five profile constraints listed above.
- Drops `NOT NULL` from `role`.
- Creates `profiles_email_lower_idx` on `lower(email)` where email is not null.
- Creates unique `profiles_pending_email_unique` on `lower(email)` where email is not null and status is `pending`.
- Drops and recreates `trg_profiles_updated_at` using `public.set_updated_at()`.

Lifecycle tables:

- `public.account_events` — audit trail with action constraint.
- `public.notification_outbox` — durable outbox with status/event-type constraints, dedupe key, claim/lease columns, due and lease indexes.
- `public.auth_reconciliation` — records failed Auth cleanup with a partial unique open-item index.

Workflow functions (all `SECURITY DEFINER`, pinned `search_path`, EXECUTE restricted to `bdr_api`):

- `public.bdr_enqueue_notification(varchar, varchar, varchar, text, varchar, uuid)`
- `public.bdr_create_registration(uuid, varchar, varchar, varchar)`
- `public.bdr_create_admin_user(uuid, varchar, varchar, varchar, varchar, uuid, varchar)`
- `public.bdr_transition_account(uuid, varchar, varchar, uuid)`
- `public.bdr_record_reconciliation(uuid, varchar, varchar)`

RLS and grants on new tables:

- `account_events`: RLS enabled; `authenticated` gets `SELECT`; policy allows admin or own events.
- `notification_outbox`: RLS enabled; `bdr_api` gets `SELECT, UPDATE`; backend policy for `bdr_api`.
- `auth_reconciliation`: RLS enabled; `bdr_api` gets `SELECT`; backend select policy for `bdr_api`.

`0011` does **not** change the `profiles` table grants or profile RLS policies from `0005`.

### 3.4 Security and active-role changes introduced by `0012`

`0012_active_rls_roles.sql` is additive and wrapped in `BEGIN`/`COMMIT`.

It creates:

- `public.bdr_is_active()` — true only when the verified JWT subject has `profiles.status = 'active'`.

It replaces:

- `public.bdr_is_admin()` — now requires `role = 'admin'` **and** `status = 'active'`.
- `public.bdr_is_hospital()` — now requires `role = 'hospital'` **and** `status = 'active'`.
- `public.bdr_hospital_id()` — returns `hospital_id` only when the user is an active hospital user.

It preserves the existing helper grant model:

- Revoke from `PUBLIC`, `anon`.
- Grant EXECUTE to `authenticated`, `service_role`.

It does **not**:

- Add `profiles.status`.
- Change table grants.
- Change RLS policy text.
- Change JWT verification.
- Change hospital ownership or user identity checks.

`0012` is required for **database-level** active-account enforcement. The application layer already rejects non-active statuses during authentication, but RLS policies that call the old helpers would otherwise continue to authorize inactive users for direct database/PostgREST access. `0012` is therefore a security completion step, not a standalone fix for the incident.

### 3.5 Dependency graph

```text
0001 roles
  └─ 0002 tables (profiles base, no status)
       ├─ 0003 indexes
       ├─ 0004 functions (bdr_uid, bdr_is_admin, bdr_is_hospital, bdr_hospital_id, set_updated_at)
       ├─ 0005 RLS + profile grants (SELECT, UPDATE(full_name))
       ├─ 0006 request.donor_id
       ├─ 0007/0008 donor phone regex corrections
       ├─ 0009 pinned search_path
       ├─ 0010 revoke rls_auto_enable
       └─ 0011 profile lifecycle + audit/outbox/reconciliation + workflow functions
            └─ 0012 active-status RLS helpers (reads profiles.status)
```

`0011` does not depend on `0012`. `0012` depends on `0011`.

### 3.6 Are the migrations safe on a partially migrated database?

Not automatically.

- `0011` has **no** transaction wrapper. A failure partway through leaves partial objects and columns. Some statements are idempotent, but the file as a whole is not atomic.
- `0012` is transactional; a failure rolls the whole file back.
- Re-running `0011` is not a substitute for understanding the current state. It can fail on:
  - duplicate pending emails when creating `profiles_pending_email_unique`;
  - missing or inaccessible `auth.users` during the email backfill;
  - insufficient privileges for role repair or grants;
  - incompatible pre-existing objects or constraints from manual changes.
- Applying only `profiles.status` is prohibited: it would leave the application running against a schema that is missing lifecycle tables, constraints, indexes, trigger, workflow functions, and active-status RLS enforcement.

Therefore: diagnose first, rehearse on staging, then apply the reviewed migrations in order under explicit authorization.

### 3.7 What the application currently assumes

- `public.profiles` exists and is resolvable as unqualified `profiles`.
- It has `id`, `full_name`, `role`, `status`, `email`, `phone`, `hospital_id`, `created_at`, `updated_at`.
- `status` is readable and authoritative.
- The `hospital` relation is joinable through `hospital_id`.
- Authentication requires a profile row; missing profile → `PermissionDenied` (403), not 401.
- Non-active statuses → `AccountStatusError` (403), not 500.

Any mismatch between the expected contract and the resolved relation produces either a 500 (`DatabaseError`) or an incorrect authorization result.

The authenticated read path assumes **`0011` has completed**, because it selects `status`, `email`, `phone`, and `updated_at` through the unmanaged model. It does not call `0012` helpers directly, but the RLS policies on `profiles` and the other domain tables call `bdr_is_admin()` / `bdr_hospital_id()`. Therefore the application is safe to read only when `0011` is complete; the database is fully enforcing the active-account model only when `0012` is also complete.

---

## 4. Migration dependency analysis

### 4.1 Migration chain

| Migration | Effect relevant to this incident | Transactional? |
|---|---|---|
| `0001_roles.sql` | Creates/repairs `anon`, `authenticated`, `service_role`, `bdr_api`. | No explicit wrapper; guarded blocks. |
| `0002_tables.sql` | Creates `profiles` without `status`, `email`, `phone`, `updated_at`; creates domain tables. | No explicit wrapper. |
| `0003_indexes.sql` | Adds indexes including `ix_profiles_role`. | No explicit wrapper. |
| `0004_functions.sql` | Creates `bdr_uid()`, `bdr_is_admin()`, `bdr_is_hospital()`, `bdr_hospital_id()`, `set_updated_at()`. | No explicit wrapper. |
| `0005_rls.sql` | Enables RLS; grants `authenticated` SELECT on profiles and UPDATE(full_name) only. | No explicit wrapper. |
| `0006_request_donor_link.sql` | Adds `requests.donor_id`. | No explicit wrapper. |
| `0007` / `0008` | Correct donor phone regex constraint. | No explicit wrapper. |
| `0009` | Pins `search_path` on helper/trigger functions. | No explicit wrapper. |
| `0010` | Revokes `rls_auto_enable` from client roles if present. | No explicit wrapper. |
| `0011` | Adds profile lifecycle columns/constraints/indexes/trigger; creates lifecycle tables and workflow functions; repairs `bdr_api` and grants. | **No transaction wrapper.** Partial failure is possible. |
| `0012` | Adds `bdr_is_active()`; replaces four RLS helpers to require active status. | **`BEGIN`/`COMMIT`.** |

### 4.2 Is the `0011` → `0012` sequence mandatory?

**Yes.**

`0012` defines SQL-language functions whose bodies reference `p.status`. PostgreSQL validates function bodies at creation with default settings. If `profiles.status` does not exist, `0012` fails. It is also semantically dependent: revoking inactive-account access without the status column is impossible.

`0012` must never be applied as a substitute for `0011`. It adds no profile columns and cannot repair the current 500.

### 4.3 Is `0011` safe to re-run?

Potentially, but only after schema comparison and staging rehearsal.

Idempotent-looking features:

- `ADD COLUMN IF NOT EXISTS`
- `CREATE TABLE IF NOT EXISTS`
- `CREATE INDEX IF NOT EXISTS`
- `DROP CONSTRAINT IF EXISTS` then add
- `DROP TRIGGER IF EXISTS` then create
- `CREATE OR REPLACE FUNCTION`
- guarded role creation/repair

Non-idempotent or risk-bearing features:

- `UPDATE public.profiles ... FROM auth.users` — repeats a data backfill; depends on `auth.users` visibility and privileges.
- Unique index creation — fails if duplicate pending emails exist.
- Constraint replacement — can fail on incompatible existing definitions or lock behavior.
- Role `ALTER` and privilege statements — require the trusted migration owner.
- Lack of a transaction wrapper — a failure leaves partial state.

Re-running `0011` is therefore a **reviewed remediation option for case C**, not a default response to a missing ledger row.

### 4.4 Why a missing ledger entry is not enough to apply a migration

The Supabase ledger records tooling history, not current schema truth. A database can have:

- an applied schema with a missing/renamed ledger row;
- a ledger row for a migration that failed partway;
- a restored snapshot whose ledger and schema disagree;
- objects created manually or by a different tool;
- a different project/schema entirely.

The repair decision must compare actual columns, constraints, indexes, trigger, tables, functions, RLS, roles, and grants. The matrix in section 8 encodes this rule.

### 4.5 What is explicitly not a fix

- Adding only `profiles.status`.
- Applying `0012` alone.
- Using Django migrations to alter the Supabase schema.
- Disabling RLS or JWT verification.
- Granting broader privileges to make the error disappear.
- Re-running `0011` blindly because the ledger row is absent.
- Editing production environment variables or connection targets without an approved change.
- Treating a staging success as production verification.

---

## 5. Stage B — Production read-only investigation

### 5.1 Script

All diagnostics are in [`PRODUCTION_READ_ONLY_SCHEMA_CHECK.sql`](PRODUCTION_READ_ONLY_SCHEMA_CHECK.sql). Every statement is `SELECT` or `WITH ... SELECT`.

The file contains no data change, schema change, privilege change, transaction control, role switch, or session configuration. It uses `current_setting('search_path')` only to **read** the effective setting.

### 5.2 Query map and evidence standard

| Query | Purpose | Required privileges | Expected output | Interpretation | Empty/zero result | STOP condition |
|---|---|---|---|---|---|---|
| Q0 | Identify database, session, role, recovery state | CONNECT | One row matching the authorized production target | Confirms which system produced the evidence | Not possible | Target mismatch, recovery mode, unexpected role |
| Q1 | Show effective schemas and how unqualified `profiles` resolves | CONNECT | `public.profiles` | Detects search-path drift | Not possible | Resolves to another relation/schema |
| Q2 | List every relation named `profiles`; kind/owner/RLS | Catalog read | One row: `public.profiles`, table, RLS enabled | Detects duplicates, views, wrong owner | Inconclusive unless catalog visible | Multiple relations, non-table, RLS off |
| Q3 | Compare columns to the full contract | Catalog read | All 9 rows `PASS` | Locates missing/mismatched columns | Expected rows still appear as MISSING | `status` missing with partial lifecycle columns |
| Q4 | Show constraints and validation state | Catalog read | Status/role/hospital/email/phone constraints as reviewed | Detects incomplete or drifted constraints | Inconclusive without relation visibility | Status constraint missing or wrong value set |
| Q5 | Show indexes | Catalog read | Both lifecycle indexes with reviewed predicates | Detects incomplete 0011 | Inconclusive if catalog unreadable | Unique index predicate differs |
| Q6 | Show profile trigger | Catalog read | `trg_profiles_updated_at` enabled on `set_updated_at()` | Detects missing/disabled trigger | Inconclusive without relation visibility | Wrong function or disabled |
| Q7 | Ledger presence/readability | Catalog/ledger read | Supabase readable; Django informational | Gates Q8/Q9 | NULL oid = not visible | Ledger contradicts schema (case E) |
| Q8 | Supabase rows for 0011/0012 | Ledger SELECT | Two rows or explicit absence | History only; never proof | Zero rows = not recorded, not absent schema | Row present but schema incomplete |
| Q9 | Django migration rows | Ledger SELECT | Informational | Rules out Django schema ownership | Possible on fresh service | Any proposal to use Django for profiles |
| Q10 | Lifecycle table existence/RLS | Catalog read | Three tables, RLS enabled | Detects partial 0011 | Fixed list always returns rows | Partial set or RLS off |
| Q11 | Function existence/security/pinned path | Catalog read | All signatures; expected SECURITY DEFINER; pinned | Detects partial 0011/0012 | Fixed list always returns rows | SECURITY DEFINER without pinned path |
| Q12 | Function ACLs | Catalog read | bdr_api-only privileged functions; helpers to authenticated/service_role | Detects over-grant | Inconclusive if functions absent | PUBLIC/anon execute privileged function |
| Q13 | Role existence/attributes | `pg_roles` read | Four roles with expected attributes | Confirms trusted login model | Missing rows = absent | bdr_api missing/superuser/BYPASSRLS |
| Q14 | Memberships | `pg_auth_members` read | `bdr_api` member of `authenticated` | Confirms role-switch model | Inconclusive if roles absent | Membership in service_role/superuser |
| Q15 | Table ACLs | Catalog read | Reviewed grants only | Detects privilege drift | Inconclusive if relations invisible | anon privilege or unexpected writes |
| Q16 | Column privileges | `column_privileges` read | SELECT all expected; UPDATE full_name only | Separates privilege error from missing column | Inconclusive if no rows | authenticated can update sensitive columns |
| Q17 | RLS flags | Catalog read | Enabled on all four tables | Detects RLS regression | Fixed list returns rows | RLS disabled |
| Q18 | RLS policies | `pg_policies` read | Reviewed policies present | Detects missing/broad policies | Inconclusive if RLS state unknown | Broad policy or unexpected function |
| Q19 | Visibility sufficiency | Catalog/ACL read | Public usage and profile SELECT visible; RLS state known | Decides whether negatives are trustworthy | One row always | Critical visibility unavailable (case G) |
| Q20 | Status distribution | Profile SELECT | Only the five reviewed values | Data contract evidence | Zero rows = empty or hidden | Unexpected/NULL values |
| Q21 | Pending-email duplicate aggregate | Profile SELECT | Zero duplicates | Pre-flight for unique index | One aggregate row | Any duplicate group |
| Q22 | Constraint-readiness aggregates | Profile SELECT | All violation counts zero | Pre-flight for later validation | One aggregate row | Unexplained violations |

### 5.3 How to interpret absence

For every empty result, record one of:

- **Conclusive absence** — the catalog/ledger was proven readable, the relation was proven visible, and the query explicitly returned no rows for a fixed expected list.
- **Inconclusive invisibility** — the catalog, ledger, relation, or rows may be hidden by privileges or RLS.
- **Unknown** — the query could not be run due to a gate.

Never convert an empty result into “object does not exist” without Q19 and the relevant presence query.

### 5.4 Required output handling

- Record each query separately, including errors.
- Record UTC timestamp, Q0 database name, Q0 session_user, row count, and label.
- Do not record host names, addresses, ports, connection strings, tokens, or secrets in shared evidence.
- Do not paste profile rows; Q20–Q22 return counts only.
- Keep the raw result file under access control; it may reveal schema/security posture.

---

## 6. Operator execution instructions

These instructions are for an **authorized operator**, after explicit written approval for the named production target. Producing this document is not approval.

### 6.1 Preconditions

1. Written authorization names the production project/database and the read-only investigation window.
2. Before any connection, the operator independently confirms the Supabase project reference is `qfqfyadsgmmyfcfoaozq`, the project URL is `https://qfqfyadsgmmyfcfoaozq.supabase.co`, and the Render service `blood-donor-registry-pkel` maps to that project.
3. The operator privately compares the configured Render `DATABASE_URL` login username with Q0 `session_user` and records only `MATCH` or `MISMATCH`. `current_user` is not the configured login identity. An identity value must never be printed, copied, or recorded.
4. The operator confirms the session will connect to the intended production database, not staging, a preview branch, or a local restore.
5. The operator confirms the session has only read capability (provider read-only SQL console, read replica, or an equivalent controlled read-only session). For the Q0 rerun, the operator must use a read-only transaction; this plan does not supply transaction or session-configuration statements.
6. The operator confirms no application deploy, restart, or environment change will occur during evidence capture.
7. The operator confirms the exposed Bearer token has been revoked or will be revoked immediately.
8. Deployed commit identifiers for Render and Vercel must be recorded only when independently available. GitHub `main` is not proof of either deployed revision.

### 6.2 Execution order

1. Run **Q0**. Stop if identity is not confirmed.
2. Run **Q1** and **Q2**. Stop if search-path ambiguity or duplicate relations exist.
3. Run **Q3**. Record every MISSING/FAIL row.
4. Run **Q4**, **Q5**, **Q6**. Record the actual constraint/index/trigger state.
5. Run **Q7**. Gate Q8/Q9 on readability.
6. Run **Q8** and/or **Q9** only if gated open.
7. Run **Q10**, **Q11**, **Q12**.
8. Run **Q13**, **Q14**, **Q15**, **Q16**.
9. Run **Q17**, **Q18**.
10. Run **Q19** before trusting any negative/empty data result.
11. Run **Q20**, **Q21**, **Q22** only if Q3 and Q19 permit full-row visibility; otherwise label `UNKNOWN`.
12. Classify the state using section 8 and record the exact case.

### 6.3 Execution rules

- Do not run any statement that is not in the reviewed file.
- Do not add diagnostic writes, temporary tables, `EXPLAIN ANALYZE`, or maintenance commands.
- Do not change role, search path, transaction mode, statement timeout, or session settings for diagnosis.
- Do not run application requests against production to “confirm” the schema; the existing 500 is sufficient runtime evidence.
- Do not apply any migration even if the diagnosis seems obvious mid-session.
- Stop immediately on any STOP condition in section 7.

### 6.4 Evidence package

Return:

- Completed Q0–Q22 result table with labels.
- The classified case (A–G).
- The exact observed `profiles` contract versus expected.
- The ledger state with visibility caveats.
- The security-object state (functions, roles, memberships, grants, RLS).
- Any blocking data findings (duplicate pending emails, invalid statuses).
- A recommendation that cites the matrix, not intuition.

---

## 7. STOP conditions

Stop the investigation or remediation and escalate if any of the following occurs.

### 7.1 Identity and access

1. Q0 database name/session role cannot be matched to the authorized production target.
2. Q0 `session_user` does not match the login username in the configured Render `DATABASE_URL`. This is the current stop; compare privately and record only `MATCH` or `MISMATCH`, never the identity value. `current_user` is not a valid substitute for `session_user`.
3. The Supabase project reference cannot be confirmed as `qfqfyadsgmmyfcfoaozq`, or the endpoint/connection method cannot be tied to that project.
4. The session is connected to staging, a preview branch, a read replica with different schema, or an unknown host.
5. The session is in recovery or the target is a restored snapshot not intended for production diagnosis.
6. The operator cannot obtain sufficient catalog visibility for Q19.
7. Any credential, token, or connection string would need to be printed or shared.

### 7.2 Schema and relations

8. More than one relation named `profiles` is visible, or the unqualified name resolves outside `public`.
9. `public.profiles` is absent, is a view/matview/foreign table, or has an unexpected owner.
10. `profiles.status` exists but the application still reports it missing — this indicates a different target, different database, or different deployed code. Do not apply `0012`.
11. Some `0011` objects exist and others are missing (partial migration). Do not re-run blindly.
12. The actual status constraint permits values outside the reviewed set, or `role` is unexpectedly `NOT NULL`.
13. RLS is disabled on `profiles` or any lifecycle table.

### 7.3 Security objects

14. `bdr_api` is missing, is superuser, or has `BYPASSRLS`.
15. `bdr_api` is a member of `service_role`, a superuser role, or another unexpected RLS-bypassing role.
16. `PUBLIC` or `anon` can execute a privileged workflow or the trusted-session guard.
17. `authenticated` can update `role`, `status`, `hospital_id`, or `email` on `profiles`.
18. A `SECURITY DEFINER` function has no pinned `search_path` or an unexpected owner.

### 7.4 Data

19. Duplicate pending emails exist that would block the unique index (Q21).
20. Stored status values fall outside the documented set (Q20).
21. Legacy rows violate role/hospital/email/phone constraints in a way that cannot be explained (Q22).
22. Any proposed resolution requires deleting or rewriting production rows.

### 7.5 Process

23. A backup/restore proof is missing or unverified.
24. Staging identity or staging rehearsal is incomplete.
25. Production authorization is absent, ambiguous, or limited to “make it work”.
26. Anyone proposes: adding only `profiles.status`; applying `0012` alone; disabling RLS/JWT checks; changing roles/grants to bypass the error; using Django migrations for the Supabase schema; or mutating production before staging passes.
27. Any requested action is outside SELECT-only read access.

---

## 8. Stage C — Seven-case remediation decision matrix

> Rule: never recommend applying a migration solely because its ledger entry is missing. Compare the actual schema and security objects first.
>
> Cases A and B both describe `0011` and `0012` as missing. They are distinguished by whether the rest of the `0001`–`0010` baseline is coherent and trustworthy (A) or inconsistent/ambiguous (B). A and B are not interchangeable.

| Case | State | `0011` appropriate? | `0012` appropriate? | Manual repair | Staging rehearsal | Immediate disposition |
|---|---|---|---|---|---|---|
| **A** | Clean pre-0011 baseline; neither ledger entry; all 0001–0010 objects coherent | Yes, after approval and rehearsal | Yes, after 0011 passes | Prohibited | Mandatory full sequence | Prepare staging |
| **B** | Both missing but state is not clean/coherent or history is ambiguous | Not automatically; reconcile baseline first | No | Potentially necessary for base-object repair, only via reviewed procedure | Mandatory | STOP / escalate |
| **C** | 0011 recorded/partially applied; lifecycle objects incomplete | Possibly, if re-run is proven safe; otherwise targeted forward fix | Only after 0011 is complete and verified | Potentially necessary for incompatible partial objects | Mandatory exact-state rehearsal | STOP / classify |
| **D** | 0011 applied and complete; 0012 missing | No — already applied; do not re-run | Yes, after rehearsal | Not for the incident | Mandatory 0012 rehearsal | Prepare staging |
| **E** | Both recorded but actual schema/security mismatch | No automatic apply | No automatic apply | Likely required after reconciliation | Mandatory reconstruction | STOP / escalate |
| **F** | Search path resolves a different `profiles` relation | No — would modify the wrong relation | No | No schema repair until target resolved | Not applicable until identity fixed | STOP |
| **G** | Visibility/privileges prevent reliable conclusion | No | No | No | Not applicable | STOP / escalate |

### Case A — Neither migration applied; clean baseline

**Evidence needed**

- Q0 identity confirmed.
- Q2 exactly one `public.profiles` table, correct owner, RLS enabled.
- Q3 shows only base columns: `id`, `full_name`, `role` (NOT NULL), `hospital_id`, `created_at`; `status`, `email`, `phone`, `updated_at` all `MISSING`.
- Q4 shows only `0002` constraints; no lifecycle constraints.
- Q10 shows none of the three lifecycle tables.
- Q11 shows no lifecycle functions; `bdr_is_active()` missing.
- Q7/Q8 show no readable ledger entry for 0011/0012 (or ledger absent).
- Base functions/tables/indexes from 0001–0010 are coherent.

**0011 appropriate?** Yes, after explicit authorization, verified backup, and staging rehearsal of the exact baseline. It adds the required column and the rest of the lifecycle contract.

**0012 appropriate?** Yes, only after 0011 has completed and passed post-migration validation.

**Staging rehearsal:** Full 0011 → validation → 0012 → RLS/auth regression → rollback drill.

**Risks/dependencies:** `0011` is non-transactional; duplicate pending emails (none expected on a clean baseline) could still fail the unique index; `auth.users` must be accessible for backfill; role repair requires ownership/privileges.

**Manual repair:** Prohibited. Do not add columns by hand.

**STOP/escalation:** Stop if any base object is missing or if `auth.users` is not reachable as expected.

### Case B — Both missing, but state is not clean or history is ambiguous

**Evidence needed**

- Q0 identity confirmed.
- Q3 partially or wholly inconsistent with a clean pre-0011 baseline, or Q2/Q10/Q11 show missing/extra base objects.
- Ledger absent/unreadable, or ledger and schema disagree.
- Evidence that the database was restored, manually changed, or created by a different tool.

**0011 appropriate?** Not automatically. A migration cannot be trusted to converge an unknown baseline. First reconcile `0001`–`0010` correctness.

**0012 appropriate?** No, not until 0011 is complete and verified.

**Staging rehearsal:** Reconstruct the exact observed state in staging, then test a reviewed convergence path. Full sequence only after baseline is proven.

**Risks/dependencies:** Re-running 0011 on unknown state can create conflicting objects, fail the unique index, or leave a worse partial state. Missing base functions/grants may cause unrelated failures.

**Manual repair:** Potentially necessary for base-object repair, but only through a reviewed, staged procedure with backups. Ad hoc production repair is prohibited.

**STOP/escalation:** STOP. Escalate for a schema reconciliation decision.

### Case C — 0011 recorded but lifecycle objects are incomplete

**Evidence needed**

- Q8 records 0011 (or schema shows some 0011 artifacts).
- Q3 shows a subset of lifecycle columns, or Q10/Q11/Q4/Q5/Q6 show some but not all lifecycle objects.
- Q19 confirms visibility.

**0011 appropriate?** Possibly. Because many statements are idempotent, a re-run can converge some partial states, but only after identifying exactly which statements failed and rehearsing that exact state. If an incompatible object exists, re-run may fail again.

**0012 appropriate?** Only after 0011 is complete and post-0011 validation passes. Never as a workaround.

**Staging rehearsal:** Recreate the partial state (or a faithful subset) and rehearse the proposed convergence, including failure/rollback behavior. Verify duplicate-email and `auth.users` preconditions.

**Risks/dependencies:** `0011` has no transaction wrapper, so a second failure can deepen the partial state. Constraint/index/trigger replacements may lock or conflict. Do not assume the first run failed at a known line.

**Manual repair:** Potentially necessary if a partial object is incompatible with the idempotent statements, but only after review and staging. Prohibited as an unreviewed production action.

**STOP/escalation:** STOP and escalate if the failure point cannot be identified, if incompatible objects exist, or if data blocks the unique index.

### Case D — 0011 applied and complete; 0012 missing

**Evidence needed**

- Q3 all profile columns `PASS`, including `status`.
- Q4/Q5/Q6 lifecycle constraints/indexes/trigger present.
- Q10 lifecycle tables present and RLS enabled.
- Q11 0011 workflow functions present; `bdr_is_active()` missing or the existing helpers do not filter on status.
- Q8 records 0011 and not 0012 (or Q11 proves the 0012 bodies are absent).
- Q19 confirms visibility.

**0011 appropriate?** No. It is already applied; re-running it adds risk without addressing the missing active-status enforcement.

**0012 appropriate?** Yes, after staging rehearsal and authorization. It is transaction-wrapped and depends only on the already-present `profiles.status`.

**Staging rehearsal:** Apply 0012 only, then verify helper behavior for active/pending/suspended/admin/hospital profiles, function ACLs, and API regression.

**Risks/dependencies:** Low schema risk, but security-sensitive. If function ownership or `search_path` is wrong, SECURITY DEFINER behavior could change. The application already blocks non-active statuses, so the incident may appear fixed while direct database access remains over-privileged until 0012 lands.

**Manual repair:** Not required for the incident. Prohibited as a substitute for 0012.

**STOP/escalation:** Stop if `profiles.status` is missing (then this is not case D) or if function ownership/ACLs differ from the reviewed model.

### Case E — Both recorded but the actual schema does not match

**Evidence needed**

- Q8 records both 0011 and 0012.
- Q3/Q4/Q5/Q6/Q10/Q11/Q17/Q18 show missing, extra, or different objects.
- Q7/Q8/Q9 may be internally consistent while schema evidence disagrees.
- Evidence of drift: manual changes, a failed later migration, a restore, or a different tool.

**0011 appropriate?** No automatic apply. First explain the drift. Re-running could overwrite or conflict with intentional state.

**0012 appropriate?** No automatic apply. It may also fail or mask the real drift.

**Staging rehearsal:** Reconstruct the observed schema in staging, define a reviewed convergence plan, and test it. This may require a restore rather than a migration.

**Risks/dependencies:** Ledger/schema disagreement is the highest-risk state. Blind forward migration can destroy evidence or create security gaps.

**Manual repair:** Likely required after review, but only as a documented, staged, backed-up procedure.

**STOP/escalation:** STOP. Escalate to the schema owner/operator.

### Case F — Search path resolves a different `profiles` relation

**Evidence needed**

- Q1 shows `to_regclass('profiles')` is not `public.profiles`, or Q2 shows multiple relations named `profiles`.
- Q3 may show `public.profiles` correct while the application still fails.
- Q0 confirms the target, so this is not a staging/production mix-up.

**0011 appropriate?** No. Applying it to `public` does not repair a relation resolved elsewhere.

**0012 appropriate?** No.

**Staging rehearsal:** Not applicable until the resolution target is corrected and verified.

**Risks/dependencies:** The application's unmanaged model uses `db_table = "profiles"` with no schema qualification. The fix may be a connection/search-path correction or an explicit schema qualification in code, but either requires review and deployment.

**Manual repair:** No schema repair until the target is resolved. Do not create or rename relations to “make it match” without a reviewed plan.

**STOP/escalation:** STOP immediately. Mis-targeted migrations are dangerous.

### Case G — Visibility or privileges prevent a reliable conclusion

**Evidence needed**

- Q7 shows ledger not visible/readable.
- Q19 shows missing catalog/table visibility, or RLS hides data.
- Queries return permission errors rather than schema facts.
- The operator cannot obtain a suitably privileged read-only session.

**0011 appropriate?** No. Diagnosis is incomplete.

**0012 appropriate?** No.

**Staging rehearsal:** Not applicable until production diagnosis is reliable.

**Risks/dependencies:** Treating invisibility as absence can lead to unnecessary or duplicate migration attempts. A more privileged read-only session or provider-side schema export may be required.

**Manual repair:** Prohibited.

**STOP/escalation:** STOP and escalate for read-only access with sufficient visibility.

---

## 9. Stage D — Staging rehearsal plan

Do not execute any staging migration as part of this task. Follow the existing [`STAGING_MIGRATION_VERIFICATION_RUNBOOK.md`](STAGING_MIGRATION_VERIFICATION_RUNBOOK.md) and [`STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md`](STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md).

### 9.1 Prerequisites

| Step | Requirement | PASS criterion | FAIL action |
|---|---|---|---|
| S1 | Staging identity verified | Q0-equivalent shows the named staging database, not production | Stop |
| S2 | Backup and restore readiness | Recent backup exists and a restore test has succeeded, or provider PITR is proven | Stop |
| S3 | Baseline evidence captured | Full schema/functions/roles/RLS/ledger export saved | Stop |
| S4 | Preconditions checked | No duplicate pending emails; `auth.users` accessible; required roles exist | Fix staging data only, retest |
| S5 | Migration owner identified | Trusted role can create/replace objects and manage grants | Stop |
| S6 | Application revision identified | Staging runs the same reviewed backend revision as the intended production deploy | Stop |
| S7 | Test accounts ready | Active admin, active hospital, pending, approved, rejected, suspended, missing-profile, invalid-status cases | Stop |

### 9.2 0011 rehearsal

Run `0011` once on staging under the runbook. Measure:

| Check | PASS criterion |
|---|---|
| Migration completion | No error; ledger row recorded if the tool records it |
| Profile columns | All nine expected columns match type/null/default |
| Status constraint | Exists, `NOT VALID`, permits exactly the five values |
| Role constraints | Nullable role; role/hospital consistency present; `NOT VALID` |
| Email/phone constraints | Present and `NOT VALID`; regexes match source |
| Indexes | `profiles_email_lower_idx`, `profiles_pending_email_unique` present with reviewed predicates |
| Trigger | `trg_profiles_updated_at` enabled and calls `set_updated_at()` |
| Tables | `account_events`, `notification_outbox`, `auth_reconciliation` exist |
| Functions | All five workflow functions exist, `SECURITY DEFINER`, pinned path, correct grants |
| RLS | Enabled on the three new tables; policies match reviewed definitions |
| Existing data | No unexpected row loss; email backfill correct; existing roles/status preserved |
| Application smoke | Existing authenticated flows still resolve profiles |

Any failure blocks the 0012 rehearsal.

### 9.3 0012 rehearsal (only after 0011 passes)

| Check | PASS criterion |
|---|---|
| Migration completion | Transaction commits; no error |
| `bdr_is_active()` | True only for an active profile; false for pending/approved/rejected/suspended/missing |
| `bdr_is_admin()` | True only for active admin; false for inactive admin |
| `bdr_is_hospital()` | True only for active hospital; false for inactive hospital |
| `bdr_hospital_id()` | Returns id only for active hospital; NULL otherwise |
| Grants | Helpers executable by `authenticated`, `service_role`; not by `PUBLIC`, `anon` |
| RLS behavior | Inactive users match no protected rows through policies |
| Admin behavior | Active admin retains intended access |
| Policy text | Unchanged; only helper bodies changed |

### 9.4 Authentication regression tests

Run against staging with real JWTs, not only SQL simulation:

| Scenario | Expected |
|---|---|
| Active admin | `GET /api/auth/me/` → 200; correct role/status/hospital |
| Active hospital | 200; correct hospital |
| Pending | 403 `account_pending_approval` |
| Approved but not active | 403 `account_not_activated` |
| Rejected | 403 `account_rejected` |
| Suspended | 403 `account_suspended` |
| Missing profile | 403 `permission_denied` |
| Invalid status | 403 `account_status` / `role_not_assigned` |
| Invalid/expired token | 401 `authentication_failed` |
| Database undefined column | 500 `internal_error` — must not become 401/403 |
| Insufficient DB privilege | 500 `internal_error` — must not become 401/403 |

### 9.5 Rollback verification

Rehearse rollback before production approval:

1. Snapshot/restore path proven.
2. 0012 rollback strategy documented (transaction rollback or forward restore).
3. 0011 partial-failure recovery documented (restore/PITR, because no wrapper).
4. Application rollback independent of schema rollback.
5. Post-rollback schema and API smoke checks pass.

---

## 10. Rollback and recovery requirements

### 10.1 Before any production change

- Verified backup or proven PITR window.
- Documented restore procedure and owner.
- Captured pre-change schema/security evidence.
- Captured current deployed revision and environment mapping.
- Approved maintenance window and monitoring owner.
- Rollback decision criteria and communication path.

### 10.2 `0011`

No transaction wrapper. Recovery options:

- Restore/PITR to the pre-change point.
- Forward-fix under a reviewed migration if the partial state is understood.
- Never “drop the new columns/tables” as an improvised rollback without approval; lifecycle data may already exist and downstream code may depend on it.

### 10.3 `0012`

`BEGIN`/`COMMIT` gives statement-level atomicity. If it fails, it should leave no partial 0012 state. Recovery is typically a forward fix or restore of the previous function definitions under review.

### 10.4 Application rollback

- Rolling back the backend revision is separate from rolling back the schema.
- Do not deploy code that expects the new columns before the schema is verified.
- Do not roll back to code that requires `status` while the database lacks it.
- Keep the token revocation and auth configuration changes independent of schema rollback.

### 10.5 Data created during/after migration

`account_events`, `notification_outbox`, and `auth_reconciliation` may receive rows immediately. A restore rolls those back too. Treat them as production data; do not discard without approval.

---

## 11. Stage E — Application verification plan

### 11.1 Current application behavior

Inspect the deployed revision, not only the worktree. Current worktree behavior:

| Condition | Current behavior | Correct? |
|---|---|---|
| Valid active profile | 200 with `id`, `full_name`, `role`, `status`, `hospital_id` | Yes |
| Profile missing | `get_app_user` returns `None`; authentication raises `PermissionDenied`; handler returns 403 `permission_denied` | Yes |
| Pending / approved / rejected / suspended | `AccountStatusError`; 403 with specific code | Yes |
| Unknown status | `AccountStatusError("role_not_assigned")`; 403 | Yes |
| Invalid role or hospital inconsistency | `AccountStatusError("role_not_assigned")`; 403 | Yes |
| Undefined column | `DatabaseError` logged and re-raised; 500 `internal_error` | Yes as a security boundary |
| Insufficient privilege | `DatabaseError` logged and re-raised; 500 `internal_error` | Yes as a security boundary |
| Invalid token | 401 `authentication_failed` | Yes |

The key requirement is preserved: **database failures must not be converted into 401 or 403.** A schema error is an operational failure, not proof that the caller is unauthenticated or unauthorized.

### 11.2 Deployed-version caveat

The production traceback shape differs from the worktree:

- Production: `get_app_user(verified.subject)`, `services.py:53`.
- Worktree: `get_app_user(verified.subject, request_id=request_id)`, `services.py:101`.

Therefore:

- The worktree diagnostics (SQLSTATE allowlisting, request id) are not proven deployed.
- Any application-verification plan must record the deployed commit/revision.
- Local DB-free tests are not production verification.
- Do not deploy diagnostics as part of an unauthorized repair.

### 11.3 Safe application-level improvements

Potentially safe and independent of production schema changes:

- Add or verify operational alerting on `internal_error` responses and `Authentication profile lookup failed` logs.
- Add a deployment-time schema readiness check that fails fast if required columns are absent.
- Improve runbook links in error logs without exposing SQL text.
- Ensure the deployed revision includes the metadata-only diagnostics.

Not safe / not authorized now:

- Converting database errors to 401/403.
- Silently degrading to a default role or status.
- Caching a synthetic profile.
- Adding only the missing column.
- Disabling RLS or JWT verification.
- Speculative refactoring of authentication.

No application code change is required to complete the read-only diagnosis.

### 11.4 Post-remediation verification sequence

1. Confirm migration completion and schema contract.
2. Confirm function security/ACLs and RLS.
3. Run real-JWT staging regression.
4. Deploy the reviewed backend revision if needed.
5. Confirm production `GET /api/auth/me/` for an active test account.
6. Confirm pending/suspended accounts are rejected correctly.
7. Confirm direct database/PostgREST access is denied for inactive accounts.
8. Monitor 5xx and auth-failure rates.
9. Re-run the read-only check and archive the after-state evidence.

---

## 12. Production authorization checklist

Complete every item before any production connection or change.

### 12.1 Read-only investigation authorization

- [x] Named production target (project/database) confirmed by the operator.
- [ ] Operator name and UTC window recorded.
- [x] Written authorization to connect read-only confirmed by the operator.
- [x] Read-only transaction capability confirmed in Q0.
- [x] No production writes/deploys during capture; only read-only identity checks ran.
- [x] Exposed Bearer token revocation confirmed by the operator; not independently verified.
- [ ] Q0 `session_user` matches the configured Render `DATABASE_URL` login username (outcome-only `MATCH`).
- [ ] Endpoint and connection method match the Render configuration for project `qfqfyadsgmmyfcfoaozq`.
- [ ] Evidence storage location and access control defined.

**Execution result (2026-12-03):** Q0 confirmed the configured database name (`MATCH`), project mapping (`MATCH`), primary status, read-only transaction, and non-superuser login. The `session_user` comparison against the configured `DATABASE_URL` login username returned `MISMATCH`; endpoint and connection method remain `UNKNOWN`. This is a STOP condition; no Q1–Q22 schema query was run. Resolve the identity mismatch privately before repeating Q0. Do not proceed on an assumed pooler mapping.

### 12.2 Repair authorization

- [ ] Q0–Q22 completed and archived.
- [ ] Case classified as A, B, C, D, E, F, or G.
- [ ] Actual schema compared with expected contract.
- [ ] Ledger state reconciled with schema; ledger alone not used as proof.
- [ ] Security objects verified (roles, memberships, function security/ACLs, RLS).
- [ ] Data blockers checked (duplicate pending emails, invalid statuses, legacy violations).
- [ ] Staging rehearsal passed all section 9 criteria.
- [ ] Backup/restore or PITR proven.
- [ ] Rollback plan approved.
- [ ] Migration owner and execution method approved.
- [ ] Change window and monitoring owner approved.
- [ ] Explicit written authorization for each production migration, in order.
- [ ] Separate authorization for application deployment, if needed.

### 12.3 Explicitly prohibited approvals

- [ ] “Just add the column” is rejected.
- [ ] “Run 0012 alone” is rejected.
- [ ] “Disable RLS/JWT to test” is rejected.
- [ ] “Grant more privileges until it works” is rejected.
- [ ] “Use Django migrations” is rejected.
- [ ] “Apply because the ledger row is missing” is rejected.
- [ ] “Staging passed, so production is proven” is rejected.

---

## 13. Exact evidence required before and after remediation

### 13.1 Before

| Evidence | Source | Required? |
|---|---|---|
| Target identity | Q0 | Yes |
| Q0 `session_user` vs configured `DATABASE_URL` login username (outcome-only) | Q0 + private Render config | Yes — `MATCH` required |
| Endpoint and connection method vs project `qfqfyadsgmmyfcfoaozq` | Q0 + Supabase/Render config | Yes |
| Search-path resolution and duplicate relations | Q1, Q2 | Yes |
| Full profile column contract | Q3 | Yes |
| Constraints/indexes/trigger | Q4, Q5, Q6 | Yes |
| Ledger presence/readability and 0011/0012 rows | Q7, Q8, Q9 | Yes, with visibility labels |
| Lifecycle tables | Q10 | Yes |
| Function existence/security/ACLs | Q11, Q12 | Yes |
| Roles and memberships | Q13, Q14 | Yes |
| Table/column ACLs | Q15, Q16 | Yes |
| RLS flags/policies | Q17, Q18 | Yes |
| Visibility sufficiency | Q19 | Yes |
| Status distribution | Q20 | Gated |
| Pending-email duplicates | Q21 | Gated |
| Legacy constraint readiness | Q22 | Gated |
| Classified case | Section 8 | Yes |
| Backup/restore proof | Operator/ops | Yes |
| Deployed revision | Render/deployment record | Yes |
| Staging rehearsal report | Section 9 | Yes before production mutation |
| Production authorization | Written approval | Yes before production mutation |

### 13.2 After

| Evidence | Source | Required? |
|---|---|---|
| Target identity re-confirmed | Q0 | Yes |
| Profile contract all PASS | Q3 | Yes |
| Constraints/indexes/trigger | Q4, Q5, Q6 | Yes |
| Ledger rows reconciled with schema | Q7, Q8 | Yes |
| Lifecycle tables/RLS | Q10, Q17 | Yes |
| Functions/ACLs/roles/memberships | Q11, Q12, Q13, Q14 | Yes |
| Table/column grants | Q15, Q16 | Yes |
| RLS policies | Q18 | Yes |
| Status distribution and data blockers | Q20, Q21, Q22 | Yes |
| Real-JWT API regression | Section 9.4 | Yes |
| Production active-account smoke | Operator | Yes |
| Inactive-account denial | Operator | Yes |
| 5xx/auth error monitoring | Operator | Yes for the agreed window |
| Rollback readiness | Section 10 | Yes |

### 13.3 Evidence that would invalidate a “fixed” claim

- `profiles.status` still missing on the serving relation.
- The application still returns 500 for an active profile.
- 0011 applied but 0012 helpers still authorize inactive users.
- RLS disabled or broadened to compensate.
- Only a subset of the expected columns/objects exists.
- The target is staging or an unknown database.
- No backup/restore proof.
- No staging rehearsal for the applied change.

---

## 14. Final decision

**Final decision: `HOLD`**

Production remediation is on hold at the Q0 identity gate. The operator authorized a read-only production investigation, and a read-only Q0 identity check was performed. It confirmed the database name, project mapping, primary status, read-only transaction, and non-superuser login, but the session login role did not match the configured connection identity and the endpoint/connection method remain unconfirmed. Under the STOP conditions in section 7.1, the investigation cannot advance past Q0. Production remains unfixed and its schema state remains unknown. No Q1–Q22 schema inspection, migration, deployment, or repair was performed or authorized by this decision.

The next safe path is:

1. Privately resolve the Q0 `session_user` vs configured Render `DATABASE_URL` login-username mismatch and confirm the endpoint/connection method, without sharing secrets or changing credentials on assumption.
2. Repeat Q0 using the approved read-only session and proceed only if every identity check passes.
3. Run Q1–Q22 in order, following each gate and STOP condition, and classify the state (A–G).
4. If the result requires remediation, obtain staging authorization and rehearse on the verified staging target.
5. Return with schema evidence, staging results, backup/restore proof, and request separate production migration authorization.
6. Apply only separately approved migrations in order, then verify against section 13.2.

Do not skip directly to applying `0011` or `0012`.

---

## Appendix A — Files inspected

Source and configuration:

- `supabase/migrations/0001_roles.sql`
- `supabase/migrations/0002_tables.sql`
- `supabase/migrations/0003_indexes.sql`
- `supabase/migrations/0004_functions.sql`
- `supabase/migrations/0005_rls.sql`
- `supabase/migrations/0006_request_donor_link.sql`
- `supabase/migrations/0007_fix_donors_phone_regex.sql`
- `supabase/migrations/0008_fix_donors_phone_regex_literal_plus.sql`
- `supabase/migrations/0009_harden_function_search_paths.sql`
- `supabase/migrations/0010_revoke_rls_auto_enable.sql`
- `supabase/migrations/0011_registration_workflow.sql`
- `supabase/migrations/0012_active_rls_roles.sql`
- `backend/authentication/services.py`
- `backend/authentication/models.py`
- `backend/authentication/authentication.py`
- `backend/authentication/views.py`
- `backend/authentication/middleware.py`
- `backend/authentication/urls.py`
- `backend/authentication/permissions.py`
- `backend/authentication/admin_views.py`
- `backend/authentication/registration_views.py`
- `backend/authentication/jwt.py`
- `backend/common/errors.py`
- `backend/common/exceptions.py`
- `backend/common/db_roles.py`
- `backend/config/settings.py`
- `backend/config/urls.py`

Documentation:

- `docs/API_AUTH_ME_PRODUCTION_500_INVESTIGATION.md`
- `docs/API_AUTH_ME_500_EVIDENCE_AND_REMEDIATION_GATE.md`
- `docs/STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md`
- `docs/STAGING_MIGRATION_VERIFICATION_RUNBOOK.md`
- `docs/PRODUCTION_SCHEMA_MISMATCH_REMEDIATION.md`
- `docs/PRODUCTION_SCHEMA_MISMATCH_INVESTIGATION.md`

## Appendix B — Files created by this task

- `docs/PRODUCTION_AUTH_500_RESOLUTION_PLAN.md`
- `docs/PRODUCTION_READ_ONLY_SCHEMA_CHECK.sql`

No migration, application file, checklist, runbook, or remediation document was modified while producing these two deliverables. The evidence-and-gate document was updated earlier in this task to record the confirmed runtime evidence; its conclusions and hash are recorded in the final report. The prior investigation document, checklist, runbook, remediation document, migration `0011`, and migration `0012` remain byte-for-byte unchanged from their recorded hashes.

## Appendix C — Outstanding operator approvals

1. Private resolution of the Q0 `session_user` vs configured `DATABASE_URL` login-username `MISMATCH`, and confirmation of the endpoint/connection method. No credential or role change is implied.
2. Authorization to connect to the named production database **read-only**.
3. Confirmation of the production Supabase project and Render service mapping.
4. Confirmation that the exposed Bearer token has been revoked.
5. Authorization to run the staging rehearsal.
6. Authorization for each production migration, in order.
7. Authorization for any application deployment or configuration change.
8. Approval of the backup/restore and rollback plan.

## Appendix D — Non-actions

Assistant actions while producing and updating this plan:

- No SQL executed by the assistant.
- No database or hosted environment accessed by the assistant.
- No migration applied or generated.
- No DDL/DML/GRANT/REVOKE/role change.
- No credentials, tokens, or connection strings printed.
- No `.kilo/` inspection or modification.
- No commit, push, branch, or deployment.
- No claim that production is fixed.

Operator action, reported separately:

- The operator ran Q0 once, inside a read-only transaction, against the confirmed project. It recorded `MATCH` for database name, project mapping, primary status, read-only transaction, and non-superuser login, and `MISMATCH` for the `session_user` vs configured login-username comparison. No Q1–Q22 query ran. Identity values were not shared with the assistant.
