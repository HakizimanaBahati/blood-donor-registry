# Staging Migration Verification Runbook — `0011` and `0012`

## Purpose and scope

This runbook is for an authorized operator to verify Supabase SQL migrations `0011_registration_workflow.sql` and `0012_active_rls_roles.sql` against an **authorized, backed-up staging database only**.

It is documentation, not evidence of execution.

- **Staging verification status:** NOT STARTED / NOT VERIFIED from this workspace.
- **Production migration status:** **NOT APPLIED / NOT VERIFIED** unless independently verified by an authorized operator. Staging PASS results must never be reported as production verification.
- Repository sources used for accuracy:
  - `supabase/migrations/0011_registration_workflow.sql`
  - `supabase/migrations/0012_active_rls_roles.sql`
  - `docs/REGISTRATION_WORKFLOW.md`
  - `docs/SUPABASE_SETUP.md`
  - `docs/DEPLOYMENT.md`
  - relevant backend source paths cited inline

### Staging-only safety warning

Do not run any step in this runbook against production. Do not use production credentials, production JWTs, production user records, or production mailboxes. If any identifier, project name, database name, or environment value cannot be positively identified as staging, stop.

### Operation labels

Every SQL or operational step is labeled:

- **RO** — read-only; no persistent data change.
- **TX-RO** — transaction-wrapped test that must end in `ROLLBACK`; intended to leave no persistent database change.
- **MUT** — persistent staging data or schema change.

Operational-only checks are additionally labeled **OPS** (console/backup/mailbox actions), and API checks are labeled **APP**. Combined labels are used where a step includes both a database transaction and an operator action.

For every **MUT** step, the runbook states what changes and the approval/prerequisite required.

For **TX-RO** steps, database rollback only reverses database changes. It does not reverse external side effects such as SMTP delivery, Supabase Auth Admin API calls, webhooks, scheduled workers, or other integrations. This runbook keeps helper/RLS checks strictly read-only and does not call workflow-mutating functions inside TX-RO blocks.

### Credentials and identities

Use placeholders only. Never paste passwords, tokens, service-role keys, connection strings, or real secrets into tickets, chat, or this document.

| Placeholder | Meaning |
|---|---|
| `<STAGING_PROJECT_ID>` | Recorded staging project identifier |
| `<TRUSTED_MIGRATION_OWNER>` | Approved login role used to apply migrations |
| `<STAGING_API_BASE_URL>` | Staging backend base URL |
| `<STAGING_ADMIN_TOKEN>` | Staging admin JWT held only in an operator environment variable |
| `<STAGING_HOSPITAL_TOKEN>` | Staging active-hospital JWT held only in an operator environment variable |
| `<CONTROLLED_STAGING_MAIL_DOMAIN>` | Controlled staging mailbox or mail-capture domain |
| `<RUN_ID>` | Unique staging-only run identifier |
| `<ACTIVE_ADMIN_UUID>` | Active admin profile in staging |
| `<ACTIVE_HOSPITAL_UUID>` | Active hospital profile in staging |
| `<HOSPITAL_A_UUID>` | Hospital owned by `<ACTIVE_HOSPITAL_UUID>` |
| `<HOSPITAL_B_UUID>` | Second hospital used for tenant-isolation checks |
| `<INACTIVE_PROFILE_UUID>` | Staging profile with stale admin/hospital role and non-active status |
| `<DUP_REG_EMAIL>` | Dedicated staging email for duplicate-registration smoke test |
| `<DUP_REG_RUN_ID>` | Unique run identifier for the duplicate-registration smoke test |
| `<DUP_REG_PROFILE_UUID>` | Pending profile created by the first registration |
| `<ADMIN_CREATE_AUTH_USER_UUID>` | Existing staging Auth user without a profile, for admin-creation fallback test |
| `<ADMIN_CREATE_PROFILE_UUID>` | Profile created by the admin-creation fallback test |
| `<REG_TARGET_UUID>` | Staging profile used for approve → activate test |
| `<REJECT_AUTH_USER_UUID>` | Staging profile in `pending` or `approved` state for rejection test |
| `<LIFECYCLE_TARGET_UUID>` | Staging profile used for suspend → reactivate test |
| `<MISSING_AUTH_UUID>` | Dedicated, non-production UUID for reconciliation test |
| `<STAGING_TEST_PASSWORD>` | Staging-only test password held only in an operator environment variable |

---

## 1. Preconditions and backup verification

### 1.1 Staging identity check — **RO**

Run in the intended Supabase SQL Editor session.

```sql
SELECT
    current_database()   AS database_name,
    current_user         AS current_role,
    session_user         AS session_login_role,
    inet_server_addr()   AS server_address,
    inet_server_port()   AS server_port;
```

`inet_server_addr()` may be `NULL` or reflect managed proxy topology. It is supplemental evidence only; do not use it alone to accept or reject a database identity.

**Expected**

- `database_name` and operator-recorded project metadata match `<STAGING_PROJECT_ID>`.
- The session is the operator-approved staging project.
- `current_user` / `session_user` are suitable for the operation being performed.

**PASS:** staging identity is positively confirmed by at least two independent recorded facts.
**FAIL:** any production-looking identifier or unresolved ambiguity.

**Stop condition:** stop immediately on FAIL.

### 1.2 Backup and restore verification — **OPS**

Before any migration:

1. Confirm a recent staging backup/snapshot exists.
2. Record its timestamp and restore target.
3. Confirm the restore owner and written restore procedure.
4. Confirm the notification outbox worker can be paused.
5. Confirm the application deployment running against staging is compatible with `0011`/`0012`.

**Expected:** backup is restorable and the restore procedure is understood.

**PASS:** operator records backup timestamp and restore target.
**FAIL:** no backup, unclear restore path, unapproved owner, or incompatible application version.

**Stop condition:** do not apply migrations on FAIL.

---

## 2. Identity model: SQL simulation vs real JWT/API verification

This distinction is mandatory.

### 2.1 Database-level RLS simulation — **TX-RO**

SQL checks that use:

```sql
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '<UUID>', true);
```

only simulate a database session context. They **do not prove**:

- JWT signature validation;
- algorithm allowlisting;
- token expiry enforcement;
- audience/issuer validation;
- Supabase Auth behavior;
- PostgREST authentication behavior;
- middleware behavior in the deployed staging backend.

Never describe simulated GUC values as proof of real JWT authentication.

### 2.2 Actual JWT/API verification — **APP/MUT or APP/RO**

Real authentication tests must use actual staging tokens through the deployed/staging backend. These are defined in Section 8.

### 2.3 Role terms

| Term | Meaning in this runbook |
|---|---|
| `session_user` | Login identity that opened the database session. Middleware `SET LOCAL ROLE` does not change it. |
| `current_user` | Effective role for statement execution. `SET LOCAL ROLE authenticated` changes this for the transaction. |
| `SET LOCAL ROLE` | Transaction-local effective role switch. It does not authenticate a JWT. |
| `SET LOCAL SESSION AUTHORIZATION` | Changes session authorization and requires elevated privilege or appropriate role membership. This runbook does not assume SQL Editor or migration owner can use it. |

This runbook intentionally avoids `SET LOCAL SESSION AUTHORIZATION`. Prefer workflow verification through the real staging application/backend using the intended `bdr_api` login. Keep the `0011` trusted-session guard intact; do not weaken it to make a test pass.

---

## 3. Baseline role and migration-state inspection

### 3.1 Baseline roles — **RO**

```sql
SELECT
    rolname,
    rolcanlogin,
    rolinherit,
    rolsuper,
    rolbypassrls
FROM pg_roles
WHERE rolname IN ('anon', 'authenticated', 'service_role', 'bdr_api')
ORDER BY rolname;
```

```sql
SELECT
    caller.rolname AS member,
    target.rolname AS settable_role
FROM pg_auth_members m
JOIN pg_roles caller ON caller.oid = m.member
JOIN pg_roles target ON target.oid = m.roleid
WHERE caller.rolname = 'bdr_api'
  AND target.rolname = 'authenticated';
```

**Pre-migration interpretation**

- Migration `0011` may create or repair `bdr_api` at `0011:8-19`.
- A missing or misconfigured `bdr_api` before `0011` is a **baseline observation**, not automatically a blocker, if operator policy approves `0011` to repair it.
- After migration, `bdr_api` must be `LOGIN`, `NOINHERIT`, non-superuser, `NOBYPASSRLS`, and a member of `authenticated`.

**Stop condition:** stop if the operator has not approved role creation/repair, or if post-migration role attributes remain unsafe.

### 3.2 Schema/function baseline — **RO**

```sql
SELECT
    to_regclass('public.profiles')        AS profiles,
    to_regclass('public.account_events')  AS account_events,
    to_regclass('public.notification_outbox') AS notification_outbox,
    to_regclass('public.auth_reconciliation') AS auth_reconciliation,
    to_regprocedure('public.bdr_trusted_backend_session()') AS fn_trusted_guard,
    to_regprocedure('public.bdr_enqueue_notification(varchar,varchar,varchar,text,varchar,uuid)') AS fn_enqueue,
    to_regprocedure('public.bdr_create_registration(uuid,varchar,varchar,varchar)') AS fn_create_registration,
    to_regprocedure('public.bdr_create_admin_user(uuid,varchar,varchar,varchar,varchar,uuid,varchar)') AS fn_create_admin,
    to_regprocedure('public.bdr_transition_account(uuid,varchar,varchar,uuid)') AS fn_transition,
    to_regprocedure('public.bdr_record_reconciliation(uuid,varchar,varchar)') AS fn_reconcile,
    to_regprocedure('public.bdr_is_active()') AS fn_is_active,
    to_regprocedure('public.bdr_is_admin()') AS fn_is_admin,
    to_regprocedure('public.bdr_is_hospital()') AS fn_is_hospital,
    to_regprocedure('public.bdr_hospital_id()') AS fn_hospital_id;
```

```sql
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'profiles'
  AND column_name IN ('status', 'email', 'phone', 'updated_at')
ORDER BY column_name;
```

### 3.3 Migration ledger inspection — **RO**

Manually executing SQL in the Supabase SQL Editor may **not** update the Supabase migration ledger. The ledger alone does not prove schema state, and schema state alone does not prove ledger state. Inspect both.

```sql
SELECT to_regclass('supabase_migrations.schema_migrations') AS ledger_table;
```

If present:

```sql
SELECT version, applied_at
FROM supabase_migrations.schema_migrations
WHERE version LIKE '0011%' OR version LIKE '0012%'
ORDER BY version;
```

### 3.4 Decision procedure before any migration action

| State | Evidence | Action |
|---|---|---|
| `0011` unapplied | No `0011` tables/functions/columns; ledger may be empty for `0011` | Apply `0011` using Section 5. |
| `0011` fully applied | All `0011` objects/columns exist and metadata matches Section 6; ledger may or may not record it | Do not rerun `0011`. Proceed only to `0012` state check. |
| `0011` partially applied | Some but not all `0011` objects/columns exist | Stop. Do not rerun. Use Section 12 recovery procedure. |
| `0012` unapplied | `bdr_is_active()` absent or role-only helper definitions; `profiles.status` exists | Apply `0012` using Section 5. |
| `0012` fully applied | Four helpers exist with active-status definitions and expected grants | Do not rerun `0012`. |
| `0012` partially applied | Mixed helper state, e.g. `bdr_is_active()` exists but role-only helpers remain | Stop. Do not rerun. Use Section 12. |
| Ledger/schema conflict | Ledger says applied but schema is partial/absent, or schema is complete but ledger is empty | Treat as operator-reviewed inconsistency. Do not rely on ledger alone. |

`0012` requires the `profiles.status` column introduced by `0011` at `0011:48-52`. Never apply `0012` to a database where that column is absent.

### 3.5 Migration order and project history

Documented fresh-project order is in `docs/SUPABASE_SETUP.md:40-52`:

1. `0001_roles.sql`
2. `0002_tables.sql`
3. `0003_indexes.sql`
4. `0004_functions.sql`
5. `0005_rls.sql`
6. `0006_request_donor_link.sql`
7. `0009_harden_function_search_paths.sql`
8. `0010_revoke_rls_auto_enable.sql`
9. `0011_registration_workflow.sql`
10. `0012_active_rls_roles.sql`
11. `supabase/seed.sql`, only for a fresh fictional dataset

Legacy projects may also contain corrective migrations `0007_fix_donors_phone_regex.sql` and `0008_fix_donors_phone_regex_literal_plus.sql`. Fresh projects do not need them because `0002` already contains the corrected phone expression (`docs/SUPABASE_SETUP.md:54-57`).

Do not skip or apply migrations solely from the generic list. Use the actual staging migration ledger plus schema/function inspection to choose the path.

---

## 4. Duplicate-email and legacy-data diagnostics

All queries in this section are **RO**. They use `to_jsonb(p)` so they also work before `0011` adds the `email` and `status` columns.

### 4.1 Pending-email duplicates — migration blocker — **RO**

```sql
SELECT lower(coalesce(to_jsonb(p) ->> 'email', '')) AS email,
       count(*) AS pending_profiles
FROM public.profiles p
WHERE coalesce(to_jsonb(p) ->> 'status', 'active') = 'pending'
  AND nullif(lower(coalesce(to_jsonb(p) ->> 'email', '')), '') IS NOT NULL
GROUP BY 1
HAVING count(*) > 1
ORDER BY 1;
```

**Expected:** no rows.

**Why it matters:** `0011:97-98` creates `profiles_pending_email_unique` on `lower(email)` where `status = 'pending'`. Existing pending duplicates prevent that partial unique index from being created.

**PASS:** no pending duplicate emails.
**FAIL:** one or more pending duplicate emails.

**Stop condition:** stop before applying `0011`.

**Operator action on FAIL:** investigate the pending profiles. Resolve them only through a separately reviewed data migration or explicitly approved operator procedure. Do not delete records or change account statuses merely to make the migration succeed. Preserve evidence and audit considerations.

### 4.2 Non-pending duplicate emails — data-integrity warning — **RO**

```sql
SELECT lower(coalesce(to_jsonb(p) ->> 'email', '')) AS email,
       count(*) AS non_pending_profiles,
       string_agg(DISTINCT coalesce(to_jsonb(p) ->> 'status', 'active'), ',' ORDER BY coalesce(to_jsonb(p) ->> 'status', 'active')) AS statuses
FROM public.profiles p
WHERE coalesce(to_jsonb(p) ->> 'status', 'active')
      IN ('approved', 'active', 'rejected', 'suspended')
  AND nullif(lower(coalesce(to_jsonb(p) ->> 'email', '')), '') IS NOT NULL
GROUP BY 1
HAVING count(*) > 1
ORDER BY 1;
```

**Expected:** normally no rows, but this is reported separately from pending duplicates.

**Interpretation:** duplicates among approved, active, rejected, or suspended profiles do **not** block the pending-only unique index at `0011:97-98`. They are data-integrity warnings requiring investigation because application duplicate checks query all profiles by email.

**PASS for migration gating:** no pending duplicates; non-pending duplicates are documented with an owner and follow-up decision.
**FAIL for migration gating:** pending duplicates exist.

### 4.3 Legacy consistency checks — **RO**

```sql
SELECT id, to_jsonb(p) ->> 'role' AS role, hospital_id
FROM public.profiles p
WHERE to_jsonb(p) ->> 'role' = 'hospital' AND hospital_id IS NULL;
```

```sql
SELECT id, to_jsonb(p) ->> 'role' AS role, hospital_id
FROM public.profiles p
WHERE (to_jsonb(p) ->> 'role' IS NULL OR to_jsonb(p) ->> 'role' = '')
  AND hospital_id IS NOT NULL;
```

```sql
SELECT id, coalesce(to_jsonb(p) ->> 'status', 'active') AS status
FROM public.profiles p
WHERE coalesce(to_jsonb(p) ->> 'status', 'active')
      NOT IN ('pending', 'approved', 'active', 'rejected', 'suspended');
```

```sql
SELECT id, to_jsonb(p) ->> 'email' AS email
FROM public.profiles p
WHERE nullif(to_jsonb(p) ->> 'email', '') IS NOT NULL
  AND (to_jsonb(p) ->> 'email') !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$';
```

```sql
SELECT id, to_jsonb(p) ->> 'phone' AS phone
FROM public.profiles p
WHERE nullif(to_jsonb(p) ->> 'phone', '') IS NOT NULL
  AND (to_jsonb(p) ->> 'phone') !~ '^[+]?[0-9][0-9() .-]{6,35}$';
```

```sql
SELECT count(*) AS total_profiles,
       count(*) FILTER (
           WHERE coalesce(to_jsonb(p) ->> 'status', 'active') = 'active'
       ) AS active_profiles
FROM public.profiles p;
```

**Expected:** inconsistency queries return no rows; active profile count matches the operator’s staging baseline.

**Stop condition:** stop if legacy violations require cleanup before `0011`.

---

## 5. Controlled migration application

### 5.1 Trusted migration owner check — **RO**

```sql
SELECT session_user, current_user;
```

**Expected:** both are `<TRUSTED_MIGRATION_OWNER>`.

`CREATE OR REPLACE FUNCTION` does **not** change an existing function owner. Applying `0011`/`0012` as the wrong owner can leave unexpected owners in place. See Section 6.

**Stop condition:** stop if identity is wrong.

### 5.2 Apply `0011` — **MUT**

`0011` has no explicit transaction in the source file. To apply it as a complete atomic unit, paste the full file into one SQL Editor query wrapped as follows:

```sql
BEGIN;

-- Paste the complete, unchanged contents of:
-- supabase/migrations/0011_registration_workflow.sql

COMMIT;
```

**What changes:** profile lifecycle columns, constraints/indexes, `account_events`, `notification_outbox`, `auth_reconciliation`, trusted workflow functions, RLS policies and grants.

**Prerequisite/approval:** confirmed staging backup, completed pre-migration diagnostics, approved migration owner, application compatibility.

**Expected:** one successful execution with no partial state.

**Stop condition:** stop immediately on any error, timeout, cancellation, or nested-transaction complaint. Do not blindly rerun.

### 5.3 Apply `0012` — **MUT**

`0012` already includes `BEGIN` at `0012:13` and `COMMIT` at `0012:102`. Paste the complete file exactly once; do not add another wrapper and do not strip statements.

**What changes:** `bdr_is_active()` plus redefinitions of `bdr_is_admin()`, `bdr_is_hospital()`, and `bdr_hospital_id()`.

**Prerequisite/approval:** `0011` fully applied and `profiles.status` present.

**Expected:** one successful execution; helpers require `status = 'active'`.

**Stop condition:** stop immediately on error or partial helper state. Do not blindly rerun.

### 5.4 Immediate post-apply state and constraint recheck — **RO**

Re-run Sections 3.2, 3.3, and 6. If any migration was rerun after a failure, re-check constraint validation state; do not assume an existing constraint remains `VALID`.

```sql
SELECT conrelid::regclass AS table_name,
       conname,
       convalidated,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid IN (
    'public.profiles'::regclass,
    'public.notification_outbox'::regclass
)
AND conname IN (
    'profiles_status_valid',
    'profiles_role_valid',
    'profiles_role_hospital_consistent',
    'profiles_email_format',
    'profiles_phone_format',
    'notification_outbox_status_valid',
    'notification_outbox_event_type_valid'
)
ORDER BY table_name::text, conname;
```

**Expected:** all `0011` constraints exist and their definitions match `0011`. Several are initially created `NOT VALID` by `0011`; a constraint that is present and validated is a legitimate stronger state, not a failure. A definition mismatch or missing constraint is a failure. Compare each `convalidated` value with the migration source and operator-approved decision after any rerun.

---

## 6. Function ownership, security, search path, and grants

### 6.1 Function metadata query — **RO**

Select by schema and function name. Do not compare exact argument text such as `varchar` versus `character varying`; display the actual signature and identity arguments instead.

```sql
SELECT
    p.oid::regprocedure AS function_signature,
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS identity_arguments,
    pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS security_definer,
    p.proconfig AS settings,
    pg_get_functiondef(p.oid) AS definition,
    has_function_privilege('PUBLIC', p.oid, 'EXECUTE') AS public_execute,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
    has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_execute,
    has_function_privilege('bdr_api', p.oid, 'EXECUTE') AS bdr_api_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
      'bdr_trusted_backend_session',
      'bdr_enqueue_notification',
      'bdr_create_registration',
      'bdr_create_admin_user',
      'bdr_transition_account',
      'bdr_record_reconciliation',
      'bdr_is_active',
      'bdr_is_admin',
      'bdr_is_hospital',
      'bdr_hospital_id'
  )
ORDER BY p.proname, p.oid::regprocedure::text;
```

To distinguish an explicit grant from privileges inherited through role membership, also inspect the explicit ACL entries — **RO**:

```sql
SELECT p.oid::regprocedure AS function_signature,
       pg_get_userbyid(a.grantee) AS grantee,
       a.privilege_type
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN LATERAL aclexplode(p.proacl) AS a ON true
WHERE n.nspname = 'public'
  AND p.proname IN (
      'bdr_trusted_backend_session',
      'bdr_enqueue_notification',
      'bdr_create_registration',
      'bdr_create_admin_user',
      'bdr_transition_account',
      'bdr_record_reconciliation',
      'bdr_is_active',
      'bdr_is_admin',
      'bdr_is_hospital',
      'bdr_hospital_id'
  )
  AND a.privilege_type = 'EXECUTE'
ORDER BY function_signature::text, grantee;
```

A `NULL` `proacl` shows no explicit ACL rows; the owner always has implicit rights. `pg_get_userbyid(0)` reports `PUBLIC`.

### 6.2 Expected results by function group

`0011` introduces or manages six functions in total. Group A is the trusted-session guard and is the one function in that set not expected to be `SECURITY DEFINER`; Group B contains the five privileged workflow functions.

#### Group A — trusted backend-session guard (`0011`; one of six)

| Function | Expected |
|---|---|
| `public.bdr_trusted_backend_session()` | **Not** `SECURITY DEFINER`; owner `<TRUSTED_MIGRATION_OWNER>`; `search_path=pg_catalog`; explicit `EXECUTE` grantee: `bdr_api` only; no explicit `EXECUTE` grant to `PUBLIC`, `anon`, `authenticated`, or `service_role` |

Source: `0011:35-45`.

#### Group B — five privileged workflow functions (`0011`; five of six)

| Function | Expected explicit `EXECUTE` grantee |
|---|---|
| `bdr_enqueue_notification(varchar,varchar,varchar,text,varchar,uuid)` | `bdr_api` only |
| `bdr_create_registration(uuid,varchar,varchar,varchar)` | `bdr_api` only |
| `bdr_create_admin_user(uuid,varchar,varchar,varchar,varchar,uuid,varchar)` | `bdr_api` only |
| `bdr_transition_account(uuid,varchar,varchar,uuid)` | `bdr_api` only |
| `bdr_record_reconciliation(uuid,varchar,varchar)` | `bdr_api` only |

All five are expected to be `SECURITY DEFINER`, owned by `<TRUSTED_MIGRATION_OWNER>`, with `search_path=public, pg_catalog`. They must have no explicit `EXECUTE` grant for `PUBLIC`, `anon`, `authenticated`, or `service_role`. Do not assume `service_role` should execute these workflow functions.

Sources: `0011:201-268`, `273-330`, `333-411`, `414-530`, `533-571`.

#### Group C — four helper functions managed by `0012`

| Function | Expected |
|---|---|
| `bdr_is_active()` | `SECURITY DEFINER`; owner `<TRUSTED_MIGRATION_OWNER>`; `search_path=pg_catalog, pg_temp`; explicit `EXECUTE` grantees: `authenticated`, `service_role`; no explicit grant to `PUBLIC`, `anon`, or `bdr_api` |
| `bdr_is_admin()` | Same grants/search path; definition includes `p.status = 'active'` |
| `bdr_is_hospital()` | Same grants/search path; definition includes `p.status = 'active'` |
| `bdr_hospital_id()` | Same grants/search path; definition includes `p.status = 'active'` |

`bdr_api` is a member of `authenticated` and invokes helpers during `SET LOCAL ROLE authenticated` request contexts. The `has_function_privilege('bdr_api', ...)` column may therefore be true through membership depending on PostgreSQL role-inheritance semantics; use the explicit ACL query above to confirm there is no direct `bdr_api` grant. `0012` grants helpers to `authenticated` and `service_role`, not to `bdr_api` directly.

Source: `0012:18-100`.

### 6.3 How to compare actual output

For each metadata row:

1. Compare `function_signature` and `identity_arguments` with the migration signature. Stop on unexpected overloads.
2. Compare `owner` with `<TRUSTED_MIGRATION_OWNER>`. Do not assume `CREATE OR REPLACE FUNCTION` changed it.
3. Confirm `security_definer` matches the group expectation.
4. Confirm `settings` contains the expected `search_path`.
5. Read `definition` and confirm the expected body, including `p.status = 'active'` for the three role helpers and the `bdr_uid()`-based active predicate.
6. Compare the five `has_function_privilege` columns with the group expectation, then compare the explicit ACL grantee rows. Do not treat inherited access as a direct grant.

**PASS:** every function row matches the group expectation.
**FAIL:** wrong owner, wrong definer setting, unexpected search path, missing active predicate, unexpected overload, or broadened grants.

**Stop condition:** stop on FAIL. Do not weaken access restrictions to make a test pass.

### 6.4 Session authorization and pooler identity — **TX-RO/OPS**

Verify through an actual staging backend/backend-equivalent connection using the intended `bdr_api` login. Do not rely on SQL Editor ability to change session authorization.

Using an operator-supplied staging session whose login is `bdr_api`:

```sql
SELECT session_user, current_user, current_database();
```

```sql
BEGIN;

SET LOCAL ROLE authenticated;
SELECT session_user AS request_session_user,
       current_user AS request_current_user;

RESET ROLE;
SELECT session_user AS restored_session_user,
       current_user AS restored_current_user;

SELECT public.bdr_trusted_backend_session() AS trusted_backend_session;

ROLLBACK;
```

This TX-RO block only changes transaction-local role/GUC state and runs `SELECT`s; no external side effects are expected.

**Expected**

- `session_user` remains the `bdr_api` login before, during, and after `SET LOCAL ROLE`.
- `current_user` is `authenticated` after `SET LOCAL ROLE` and returns to `bdr_api` after `RESET ROLE`.
- `trusted_backend_session` is `true` after role restoration.

**Stop condition:** stop if the login identity is unexpected or if the guard must be changed to accommodate it.

---

## 7. RLS verification

### 7.1 SQL-level RLS tests — **TX-RO**

The following tests use controlled GUC values. They prove database policy behavior under a simulated authenticated context only. They do not prove real JWT authentication; see Section 8. The SQL session must be able to `SET LOCAL ROLE authenticated` (for example, the `bdr_api` login with its `authenticated` membership, or an operator-approved superuser session).

Possible external side effects of TX-RO blocks: for the pure `SELECT`/GUC/helper checks in Sections 7.2–7.4, none are expected. Section 7.5 uses no-op `UPDATE` statements to exercise write policies; those row changes roll back, but confirm first that no staging trigger or integration performs an external side effect, because rollback cannot reverse SMTP, webhook, or worker actions already dispatched. No workflow-mutating functions are called in these blocks.

### 7.2 Active admin read access — **TX-RO**

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '<ACTIVE_ADMIN_UUID>', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

SELECT
    public.bdr_is_active() AS active,
    public.bdr_is_admin() AS admin,
    public.bdr_is_hospital() AS hospital,
    public.bdr_hospital_id() AS hospital_id;

SELECT
    (SELECT count(*) FROM public.donors) AS donors,
    (SELECT count(*) FROM public.hospitals) AS hospitals,
    (SELECT count(*) FROM public.requests) AS requests,
    (SELECT count(*) FROM public.profiles) AS profiles;

ROLLBACK;
```

**Expected:** `active=true`, `admin=true`, `hospital=false`, `hospital_id IS NULL`, all counts greater than zero.

### 7.3 Active hospital read isolation — **TX-RO**

This section verifies **reads only**. Write isolation is verified separately in Section 7.5.

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '<ACTIVE_HOSPITAL_UUID>', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

SELECT
    public.bdr_is_active() AS active,
    public.bdr_is_admin() AS admin,
    public.bdr_is_hospital() AS hospital,
    public.bdr_hospital_id() AS hospital_id;

SELECT
    (SELECT count(*) FROM public.donors) AS donors,
    (SELECT count(*) FROM public.hospitals WHERE id = '<HOSPITAL_A_UUID>') AS own_hospital,
    (SELECT count(*) FROM public.hospitals WHERE id = '<HOSPITAL_B_UUID>') AS other_hospital,
    (SELECT count(*) FROM public.requests WHERE hospital_id = '<HOSPITAL_A_UUID>') AS own_requests,
    (SELECT count(*) FROM public.requests WHERE hospital_id = '<HOSPITAL_B_UUID>') AS other_requests,
    (SELECT count(*) FROM public.profiles WHERE id = '<ACTIVE_HOSPITAL_UUID>') AS own_profile,
    (SELECT count(*) FROM public.profiles WHERE id <> '<ACTIVE_HOSPITAL_UUID>') AS other_profiles;

ROLLBACK;
```

**Expected:** active/hospital helpers true; `hospital_id = <HOSPITAL_A_UUID>`; `donors > 0`; own hospital/request counts greater than zero; other hospital/request counts zero; `own_profile = 1`; `other_profiles = 0`.

This is a read-isolation test. Do not claim write isolation from this query.

### 7.4 Inactive users with stale roles — **TX-RO**

Repeat for eight staging profiles: pending/approved/rejected/suspended × admin/hospital. Each must retain a stale `admin` or `hospital` role.

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '<INACTIVE_PROFILE_UUID>', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

SELECT
    public.bdr_is_active() AS active,
    public.bdr_is_admin() AS admin,
    public.bdr_is_hospital() AS hospital,
    public.bdr_hospital_id() AS hospital_id;

SELECT
    (SELECT count(*) FROM public.donors) AS donors,
    (SELECT count(*) FROM public.hospitals) AS hospitals,
    (SELECT count(*) FROM public.requests) AS requests,
    (SELECT count(*) FROM public.profiles WHERE id = '<INACTIVE_PROFILE_UUID>') AS own_profile,
    (SELECT count(*) FROM public.profiles WHERE id <> '<INACTIVE_PROFILE_UUID>') AS other_profiles;

SELECT status, role, hospital_id
FROM public.profiles
WHERE id = '<INACTIVE_PROFILE_UUID>';

ROLLBACK;
```

**Expected:** all helpers false/NULL; protected counts zero; `own_profile = 1`; `other_profiles = 0`; stored role remains stale/non-active.

### 7.5 Write-isolation tests — **TX-RO**

Active admin positive control:

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '<ACTIVE_ADMIN_UUID>', true);

UPDATE public.donors SET name = name;

ROLLBACK;
```

**Expected:** affected row count greater than zero.

Active hospital own/other write controls:

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '<ACTIVE_HOSPITAL_UUID>', true);

UPDATE public.requests SET units = units WHERE hospital_id = '<HOSPITAL_A_UUID>';
-- record row count

UPDATE public.requests SET units = units WHERE hospital_id = '<HOSPITAL_B_UUID>';
-- record row count

ROLLBACK;
```

**Expected:** own-hospital count greater than zero; other-hospital count zero.

Inactive negative control:

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '<INACTIVE_PROFILE_UUID>', true);

UPDATE public.donors SET name = name;
UPDATE public.requests SET units = units WHERE hospital_id = '<HOSPITAL_A_UUID>';

ROLLBACK;
```

**Expected:** both counts zero.

**PASS:** active controls succeed; inactive and cross-tenant writes are denied.
**FAIL:** any inactive write succeeds or active legitimate write fails.

---

## 8. Actual JWT/API authentication tests — **APP**

These tests use real staging JWTs through the deployed/staging application. They are the only tests in this runbook that exercise real token handling.

### 8.1 Health path — **APP/RO**

Confirm the application version exposes the expected path. `backend/config/urls.py:14-17` defines both `/health` and `/health/`; `backend/config/health.py:5-12` returns `{"status":"ok"}`.

```powershell
Invoke-RestMethod -Uri "$env:STAGING_API_BASE_URL/health"
```

**Expected:** HTTP 200 with `status = "ok"`. Health is liveness only, not a database check.

### 8.2 Real active admin token — **APP/RO**

```powershell
Invoke-RestMethod `
  -Uri "$env:STAGING_API_BASE_URL/api/auth/me/" `
  -Headers @{ Authorization = "Bearer $env:STAGING_ADMIN_TOKEN" }
```

**Expected:** HTTP 200; `status = "active"`; role/admin identity matches staging fixture.

### 8.3 Real active hospital token — **APP/RO**

```powershell
Invoke-RestMethod `
  -Uri "$env:STAGING_API_BASE_URL/api/auth/me/" `
  -Headers @{ Authorization = "Bearer $env:STAGING_HOSPITAL_TOKEN" }

Invoke-RestMethod `
  -Uri "$env:STAGING_API_BASE_URL/api/requests/" `
  -Headers @{ Authorization = "Bearer $env:STAGING_HOSPITAL_TOKEN" }
```

**Expected:** HTTP 200; hospital identity and response rows are scoped to `<HOSPITAL_A_UUID>`.

### 8.4 Inactive and missing-token checks — **APP/RO**

Call a protected endpoint such as `GET /api/auth/me/` with each corresponding staging Auth token. These errors come from application authorization (`backend/authentication/authentication.py:77-83` and `backend/authentication/services.py:61-75`), not from the SQL GUC simulations.

| Profile status | Expected HTTP | Expected error code |
|---|---:|---|
| pending | 403 | `account_pending_approval` |
| approved | 403 | `account_not_activated` |
| rejected | 403 | `account_rejected` |
| suspended | 403 | `account_suspended` |
| no token | 401 | `authentication_failed` |

Codes are documented at `docs/API_DOCUMENTATION.md:43-53`.

**PASS:** API behavior matches.
**FAIL:** inactive token receives protected data, wrong code, or 500.

---

## 9. Workflow smoke tests

### 9.1 Test-data requirements — **MUT prerequisites**

All workflow tests change staging data. Use:

- dedicated staging identities;
- unique `<RUN_ID>`;
- controlled addresses under `<CONTROLLED_STAGING_MAIL_DOMAIN>`;
- recorded baseline counts;
- documented cleanup/retention decision before creating data.

Do not casually delete smoke-test users or profiles. Section 11 explains audit-event retention consequences.

### 9.2 Registration and duplicate registration — **MUT**

#### 9.2.1 Baseline counts — **RO**

Use `<DUP_REG_EMAIL>` and `<DUP_REG_RUN_ID>`. Before the first registration, expect zero rows for this dedicated identity.

```sql
SELECT 'auth_users' AS source, count(*) AS rows_found
FROM auth.users
WHERE lower(email) = lower('<DUP_REG_EMAIL>')
UNION ALL
SELECT 'profiles', count(*)
FROM public.profiles
WHERE lower(email) = lower('<DUP_REG_EMAIL>')
UNION ALL
SELECT 'account_events', count(*)
FROM public.account_events e
JOIN public.profiles p ON p.id = e.profile_id
WHERE lower(p.email) = lower('<DUP_REG_EMAIL>')
UNION ALL
SELECT 'notification_outbox', count(*)
FROM public.notification_outbox o
JOIN public.profiles p ON p.id = o.profile_id
WHERE lower(p.email) = lower('<DUP_REG_EMAIL>');
```

#### 9.2.2 First registration — **MUT**

Use the real API so Auth Admin API, profile creation, events, and outbox enqueue are exercised.

```powershell
$body = @{
  full_name        = "Staging Duplicate Test <DUP_REG_RUN_ID>"
  email            = "<DUP_REG_EMAIL>"
  phone            = "+15550000001"
  password         = $env:STAGING_TEST_PASSWORD
  password_confirm = $env:STAGING_TEST_PASSWORD
} | ConvertTo-Json

Invoke-RestMethod -Method Post `
  -Uri "$env:STAGING_API_BASE_URL/api/auth/register/" `
  -ContentType application/json `
  -Body $body
```

**Expected:** HTTP 202 with `status = "pending"`.

**What changes:** creates a staging Auth user, a pending role-less profile, `registration_submitted` audit event, and notification outbox rows according to configuration.

**Prerequisite:** approved staging test identity, controlled mailbox, retention decision.

#### 9.2.3 Post-first-registration counts — **RO**

Re-run the baseline query. Record:

- Auth user count;
- profile count and `<DUP_REG_PROFILE_UUID>`;
- account-event count;
- notification-outbox count.

Expected: one Auth user, one pending profile with `role IS NULL`, one `registration_submitted` event, and at least the user notification row. Admin notification rows depend on `ADMIN_NOTIFICATION_EMAILS`.

#### 9.2.4 Duplicate registration attempt — **MUT**

Repeat the same API request with the same `<DUP_REG_EMAIL>` and the same staging password.

**Expected actual implementation behavior:** HTTP 202 with the same generic registration message. The application deliberately hides duplicates from callers (`backend/authentication/registration_views.py:44-49`, `backend/authentication/registration.py:77-97`). Do not expect a distinct duplicate response.

#### 9.2.5 Post-duplicate verification — **RO**

Re-run the count query.

**Expected:** counts are identical to post-first-registration counts. No additional Auth user, profile, account event, or notification outbox row was created.

**PASS:** first registration creates the expected baseline; duplicate creates nothing additional and still returns 202.
**FAIL:** duplicate creates extra records, returns a distinguishable response, or returns 503/500 unexpectedly.

### 9.3 Admin creation — **MUT**

Preferred: use `POST /api/admin/users/create/` with `<STAGING_ADMIN_TOKEN>` per `docs/REGISTRATION_WORKFLOW.md:190-202`.

SQL fallback is permitted only from an operator session whose login is the intended `bdr_api` identity. Do not use `SET LOCAL SESSION AUTHORIZATION`.

```sql
BEGIN;

SELECT set_config('request.jwt.claim.sub', '<ACTIVE_ADMIN_UUID>', true);

SELECT public.bdr_create_admin_user(
    '<ADMIN_CREATE_AUTH_USER_UUID>'::uuid,
    'Staging Admin Created <RUN_ID>',
    'staging-admin-<RUN_ID>@<CONTROLLED_STAGING_MAIL_DOMAIN>',
    '+15550000002',
    'hospital',
    '<HOSPITAL_A_UUID>'::uuid,
    'active'
);

COMMIT;
```

The `BEGIN`/`COMMIT` wrapper is required: `set_config(..., true)` is transaction-local and would not carry into a separate autocommitted statement in the SQL Editor.

**What changes:** the SQL fallback creates a staging profile and `admin_account_created` audit event only. The preferred API path additionally invites an Auth user and enqueues an `admin_account_created` notification outbox row (`backend/authentication/user_admin.py:103-143`). Do not expect an outbox row from the direct SQL call.

**Prerequisite:** existing staging Auth user without a profile for SQL fallback; active admin actor that is not the target; session login passes the trusted guard; approved staging mailbox and retention decision.

**Expected:** profile is `active`, role `hospital`, hospital `<HOSPITAL_A_UUID>`; actor is `<ACTIVE_ADMIN_UUID>`.

### 9.4 Lifecycle transitions — **MUT**

Use API endpoints where possible:

- `POST /api/admin/users/{uuid}/approve/`
- `POST /api/admin/users/{uuid}/activate/`
- `POST /api/admin/users/{uuid}/reject/`
- `POST /api/admin/users/{uuid}/suspend/`
- `POST /api/admin/users/{uuid}/reactivate/`

`approve` requires a JSON body such as `{"role":"hospital","hospital_id":"<HOSPITAL_A_UUID>"}`; the other listed actions ignore that body (`backend/authentication/admin_views.py:128-139`).

Function signature from `0011:414-419`:

```text
public.bdr_transition_account(
    p_user_id uuid,
    p_action varchar,
    p_role varchar DEFAULT NULL,
    p_hospital_id uuid DEFAULT NULL
)
```

To avoid relying on defaults, pass all four arguments in SQL fallback examples:

```sql
BEGIN;

SELECT set_config('request.jwt.claim.sub', '<ACTIVE_ADMIN_UUID>', true);

-- approve
SELECT public.bdr_transition_account(
    '<REG_TARGET_UUID>'::uuid, 'approve', 'hospital', '<HOSPITAL_A_UUID>'::uuid
);

-- activate
SELECT public.bdr_transition_account(
    '<REG_TARGET_UUID>'::uuid, 'activate', NULL, NULL
);

-- reject
SELECT public.bdr_transition_account(
    '<REJECT_AUTH_USER_UUID>'::uuid, 'reject', NULL, NULL
);

-- suspend
SELECT public.bdr_transition_account(
    '<LIFECYCLE_TARGET_UUID>'::uuid, 'suspend', NULL, NULL
);

-- reactivate
SELECT public.bdr_transition_account(
    '<LIFECYCLE_TARGET_UUID>'::uuid, 'reactivate', NULL, NULL
);

COMMIT;
```

The wrapper keeps the transaction-local actor GUC active for every call. If any transition fails, `COMMIT` is not reached and the whole sequence must be investigated rather than partially rerun.

**What changes:** the SQL fallback changes profile status/role/hospital and writes an audit event only. The preferred API path additionally enqueues the corresponding notification outbox row (`backend/authentication/user_admin.py:52-100`). Do not expect outbox rows from the direct SQL calls.

**Prerequisite:** active admin actor; session login passes the trusted guard; targets in the correct starting state; approved retention decision.

**Expected**

- approve: `pending → approved`, role/hospital assigned, event `registration_approved`;
- activate: `approved → active`, event `account_activated`;
- reject: `pending` or `approved → rejected`, event `registration_rejected`;
- suspend: `active → suspended`, event `account_suspended`;
- reactivate: `suspended → active`, event `account_reactivated`.

**Stop condition:** stop if an inactive actor can transition accounts or if transition rules are violated.

### 9.5 Reconciliation — **MUT**

`public.auth_reconciliation.auth_user_id` has no foreign key in `0011:181-198`; a dedicated arbitrary UUID is valid for this staging test.

```sql
SELECT public.bdr_record_reconciliation(
    '<MISSING_AUTH_UUID>'::uuid,
    'staging-recon-<RUN_ID>@<CONTROLLED_STAGING_MAIL_DOMAIN>',
    'profile_creation_failed'
);
```

**What changes:** inserts an `auth_reconciliation` row.

**Prerequisite:** dedicated UUID, session login that passes the trusted guard, and approval to leave or archive the row under the retention decision.

**Expected:** one open row; duplicate insertion with the same UUID/reason does not create a second open row due to `auth_reconciliation_open_idx` (`0011:197-198`).

### 9.6 Pending-queue and rejected-account verification — **APP/RO**

Keep these checks separate. The pending endpoint is a `status = 'pending'` filter (`backend/authentication/admin_views.py:69-74`; documented at `docs/REGISTRATION_WORKFLOW.md:187-189`). Do not expect a rejected account to appear there.

Pending queue:

```powershell
Invoke-RestMethod `
  -Uri "$env:STAGING_API_BASE_URL/api/admin/users/pending/" `
  -Headers @{ Authorization = "Bearer $env:STAGING_ADMIN_TOKEN" }
```

**Expected:** HTTP 200; every returned item has `status = "pending"`; `<REJECT_AUTH_USER_UUID>` is absent after rejection.

Rejected account:

```powershell
Invoke-RestMethod `
  -Uri "$env:STAGING_API_BASE_URL/api/admin/users/?status=rejected" `
  -Headers @{ Authorization = "Bearer $env:STAGING_ADMIN_TOKEN" }

Invoke-RestMethod `
  -Uri "$env:STAGING_API_BASE_URL/api/admin/users/<REJECT_AUTH_USER_UUID>/" `
  -Headers @{ Authorization = "Bearer $env:STAGING_ADMIN_TOKEN" }
```

**Expected:** HTTP 200; the rejected profile appears in the status-filtered account list, and detail returns `status = "rejected"`.

**PASS:** pending queue contains only pending profiles; rejected account is verified through the general account-management list/detail endpoints.
**FAIL:** rejected account appears in the pending queue, or cannot be found through the status-filtered list/detail endpoints.

---

## 10. Notification verification

An outbox row proves queueing only. It does not prove worker processing or actual email delivery.

Allowed event types are constrained at `0011:164-173` and `234-243`:

- `registration_received`
- `admin_registration_required`
- `account_approve`
- `account_activate`
- `account_reactivate`
- `account_reject`
- `account_suspend`
- `admin_account_created`

### 10.1 Queue-only enqueue test — **MUT**

Use a controlled staging mailbox, not a reserved `.invalid` address. Use a `<RUN_ID>` containing only characters allowed by the dedupe-key check at `0011:246-249` (`A-Z`, `a-z`, `0-9`, `:`, `.`, `_`, `-`).

```sql
SELECT public.bdr_enqueue_notification(
    'staging:<RUN_ID>',
    'staging-notify-<RUN_ID>@<CONTROLLED_STAGING_MAIL_DOMAIN>',
    'Staging RLS verification <RUN_ID>',
    'Staging-only notification body.',
    'account_activate',
    '<ACTIVE_ADMIN_UUID>'::uuid
);
```

```sql
SELECT id, dedupe_key, event_type, status, attempts, next_attempt_at, sent_at
FROM public.notification_outbox
WHERE dedupe_key = 'staging:<RUN_ID>';
```

**What changes:** inserts one outbox row.

**Prerequisite:** controlled mailbox, session login that passes the trusted guard, approved SMTP configuration, retention decision.

**Expected:** one `queued` row. A repeated call with the same dedupe key adds no second row.

### 10.2 Worker claim/processing — **MUT**

Run in the staging backend environment:

```powershell
python manage.py send_notification_outbox --limit 100
```

**What changes:** claims due rows, updates attempts/status, and sends email via configured SMTP.

**Prerequisite:** explicit approval to send staging email; controlled mailbox only.

```sql
SELECT id, dedupe_key, event_type, status, attempts, last_error, sent_at
FROM public.notification_outbox
WHERE dedupe_key = 'staging:<RUN_ID>';
```

**Expected:** `status = 'sent'`, `sent_at IS NOT NULL`, `attempts >= 1`, no terminal failure.

### 10.3 Actual mailbox confirmation — **OPS**

Inspect the controlled staging mailbox or mail-capture service for the exact `<RUN_ID>` message.

**Expected:** message received with expected event-specific subject/body.

**PASS:** queue row, worker processing, and actual mailbox delivery all confirmed.
**FAIL:** missing queue row, terminal outbox failure, or no delivered message.

Do not report email delivery based only on `notification_outbox` state.

---

## 11. Audit events and retention verification

### 11.1 Audit-event inspection — **RO**

```sql
SELECT
    profile_id,
    actor_id,
    action,
    previous_status,
    new_status,
    previous_role,
    new_role,
    created_at
FROM public.account_events
WHERE profile_id IN (
    '<DUP_REG_PROFILE_UUID>'::uuid,
    '<ADMIN_CREATE_PROFILE_UUID>'::uuid,
    '<REJECT_AUTH_USER_UUID>'::uuid,
    '<LIFECYCLE_TARGET_UUID>'::uuid
)
ORDER BY profile_id, created_at;
```

**Expected:** events are present for each smoke operation and actors are active admins for admin actions.

### 11.2 Retention consequences — **RO/OPS**

`account_events.profile_id` is `NOT NULL ... ON DELETE CASCADE` (`0011:108`). Profile rows themselves reference `auth.users` with `ON DELETE CASCADE` (`0002_tables.sql:39`).

Therefore, deleting a staging Auth user/profile may remove audit events where that profile is the subject. Events where the profile was only the actor have `actor_id ... ON DELETE SET NULL` (`0011:109`) and may survive with a null actor.

This is an explicit retention-policy decision. Do not delete smoke-test users or profiles until the operator understands and approves this consequence. If cleanup is required, require explicit approval and consider archiving retained audit records first.

---

## 12. Failure handling and recovery decision procedure

### 12.1 Classify the failure — **OPS**

Distinguish:

- migration failure (SQL error during `0011` or `0012`);
- failed test fixture (missing UUID, wrong starting state, missing token);
- unsupported SQL Editor privilege (for example, inability to use privileged session features);
- application/configuration failure (SMTP, Auth Admin API, token configuration);
- ledger/tooling discrepancy without schema impact.

Do not change the trusted-session guard or function grants to accommodate a failed test.

### 12.2 `0011` partial application — **RO/OPS**

If `0011` fails:

1. Capture the exact error and step.
2. Inspect schema/function state with Sections 3.2 and 6.1.
3. Inspect ledger with Section 3.3.
4. Classify as fully applied, partial, or unapplied.

**Do not blindly rerun `0011`.** If partial, restore from the confirmed backup or use a separately reviewed recovery migration.

### 12.3 `0012` partial application — **RO/OPS**

If `0012` fails:

```sql
SELECT p.oid::regprocedure AS function_signature,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('bdr_is_active', 'bdr_is_admin', 'bdr_is_hospital', 'bdr_hospital_id')
ORDER BY p.proname;

SELECT to_regprocedure('public.bdr_is_active()') AS active_helper_exists;
```

**Clean rollback state:** `bdr_is_active()` absent and role-only helper definitions remain.
**Partial state:** any mixed helper state.

**Do not blindly rerun `0012`.** Use the confirmed backup or a separately reviewed forward-fix migration.

### 12.4 Recovery safety — **OPS**

- Stop the outbox worker before recovery that changes outbox tables or privileges.
- Preserve `account_events`, `notification_outbox`, `auth_reconciliation`, and profile data.
- Do not drop `0011` columns or delete smoke-test users as casual cleanup.
- Re-check constraint validation state and definitions after any rerun; do not assume a previously validated constraint remains validated. A validated `NOT VALID` constraint is acceptable when its definition matches.
- Database rollback does not reverse external side effects such as SMTP delivery, Auth Admin API calls, or scheduled worker actions.

No destructive rollback commands are included in this runbook.

---

## 13. Final pass/fail checklist

| Gate | PASS criterion |
|---|---|
| Staging identity | Positively confirmed as staging; production marked NOT APPLIED / NOT VERIFIED |
| Backup | Recent backup and restore procedure recorded |
| Role baseline | Pre-state recorded; post-state has safe `bdr_api` attributes and membership |
| Migration state | Fully applied/partial/unapplied classified from schema and ledger |
| Duplicate diagnostics | No pending duplicates; non-pending duplicates documented/investigated |
| Migration application | `0011` and `0012` applied as complete units or confirmed already fully applied |
| Function metadata | Owners, definer settings, search paths, definitions, signatures, and grants match Section 6; V9/V10 checks show no implicit/default or explicit PUBLIC/browser EXECUTE |
| Table/column grants | V12a expected grants PASS; V12b reports no unexpected explicit table/column grants for `PUBLIC`, `anon`, `service_role`, `bdr_api`, `authenticated`; target visibility complete |
| Pooler identity | `session_user` remains intended `bdr_api`; guard unchanged |
| SQL RLS reads | Active access, inactive denial, self-profile access, tenant read isolation pass |
| SQL RLS writes | Active positive controls, inactive denial, cross-tenant write denial pass |
| Real JWT/API | Active/inactive/no-token behavior passes through deployed staging application |
| Registration | First registration creates expected baseline; duplicate creates no extras and returns documented 202 |
| Lifecycle workflows | Approve, activate, reject, suspend, reactivate follow documented transitions |
| Account list verification | Pending endpoint contains only pending profiles; rejected account verified via general list/detail |
| Notification | Queue, worker processing, and controlled mailbox delivery all confirmed separately |
| Audit/retention | Expected events present; deletion consequences acknowledged |
| Recovery readiness | Failure classification and reviewed recovery path available |

Only if every gate is PASS may the operator record a staging verification result. This does not authorize production migration.

---

## 14. Unresolved assumptions and operator sign-off

The following still require staging verification or operator decision:

1. Staging project identifier and approved backup/restore target.
2. Trusted migration owner name and whether function owners already match it.
3. Actual staged migration ledger state versus schema state.
4. Whether SQL Editor accepts the `0011` full-file `BEGIN`/`COMMIT` wrapper.
5. Actual `session_user` and pooler mode through the staging backend connection.
6. Whether `SET LOCAL ROLE authenticated` is available in the SQL Editor session used for RLS simulation.
7. Interpretation of `has_function_privilege('bdr_api', ...)` versus explicit ACL grants for inherited `authenticated` access.
8. Availability of dedicated active admin, active hospital, and eight inactive stale-role profiles.
9. Controlled staging mailbox/domain, SMTP configuration, and absence of reserved `.invalid` recipients.
10. Whether `ADMIN_NOTIFICATION_EMAILS` is configured, which affects admin-notification counts.
11. Exact application notification event types and outbox constraints for the deployed staging version.
12. Absence of staging triggers or integrations that could cause external side effects during TX-RO write-policy tests.
13. Cleanup/retention decision for all smoke-test users, audit events, outbox rows, and reconciliation rows.
14. Whether constraints should be validated after cleanup or left `NOT VALID`; either state is acceptable when the constraint definition matches, but the chosen state should be recorded.
15. Application version compatibility with `0011`/`0012`, admin action body requirements, and exact health endpoint behavior.
16. Audit-event retention policy before any Auth user/profile deletion.

Operator sign-off requires:

- name/role;
- staging project identifier;
- backup timestamp;
- run identifier;
- PASS/FAIL result for each checklist gate;
- explicit note that production remains NOT APPLIED / NOT VERIFIED unless separately authorized and evidenced.
