# Registration, approval and account lifecycle

This document describes the self-service registration workflow, administrator-controlled account
lifecycle, audit trail and email notifications. It covers the Django REST API, the SQL-owned
schema, and the Next.js screens.

> **Verification boundary:** local tests apply the SQL files to an isolated PostgreSQL cluster.
> They do **not** apply `0011_registration_workflow.sql` or `0012_active_rls_roles.sql` to hosted
> Supabase, change Auth settings, verify hosted grants, or modify production data. Hosted checks
> below are read-only queries for an authorized operator.

## 1. Trust model

- Supabase JWT verification is unchanged. Django verifies signature, expiry, issuer and audience,
  then resolves the application profile by the verified `sub` claim.
- `public.profiles` is the **single source of truth** for role and account status. JWT role claims,
  request bodies and browser state never grant access.
- Public registration can create only a `pending` profile with `role = NULL`.
- Only an **active** authenticated administrator can approve, assign a role, activate, reject,
  suspend, reactivate or create an account. SQL functions re-check admin status and forbid
  self-changes.
- Direct PostgREST access uses the same rule: the RLS role helpers require `status = 'active'`.
  A suspended, rejected, pending or otherwise non-active profile cannot inherit admin/hospital
  access merely because its `role` column is still set.
- The browser never receives `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, database URLs or
  any other secret. Supabase Admin REST calls are made only from Django.
- RLS remains enabled. Browser roles have **no** direct privileges on the notification outbox or
  reconciliation table.

### Trusted backend execution

Django opens the production database session as `bdr_api`. The claims middleware does
`SET LOCAL ROLE authenticated` for verified JWTs so RLS policies can see `request.jwt.claim.sub`.
That means a grant to `bdr_api` alone is not sufficient while a request is running: `current_user`
is `authenticated`.

The workflow is therefore:

1. `common.db_roles.trusted_backend_role()` reads `current_user`.
2. When it is `authenticated`, it calls `RESET ROLE`, restoring the session login role (`bdr_api`
   in production, `postgres` in the isolated local cluster). Transaction-local JWT GUCs are not
   cleared, so `bdr_uid()` still returns the verified actor.
3. The privileged `SECURITY DEFINER` function runs. It checks `session_user` against the trusted
   login roles (`bdr_api`, or `postgres` locally). A caller-controlled GUC is **never** used as
   the authorization check.
4. The helper restores `SET LOCAL ROLE authenticated` after a successful call. If the SQL call
   aborted the transaction, the enclosing transaction rolls back the temporary role change.

A PostgREST browser request has `session_user = authenticator` and `current_user = authenticated`.
It cannot satisfy the `session_user` guard, and all privileged function `EXECUTE` grants were
revoked from `anon`, `authenticated`, `PUBLIC` and `service_role`. This closes the arbitrary RPC
enqueue path without weakening JWT verification or RLS.

| Operation | Session login (`session_user`) | Effective role during SQL | Privilege source |
|---|---|---|---|
| Public registration | `bdr_api` | `bdr_api` → definer | `EXECUTE` granted to `bdr_api` |
| Admin lifecycle request | `bdr_api` | `authenticated` → `bdr_api` → definer | Trusted helper + `EXECUTE` grant |
| PostgREST RPC attempt | `authenticator` | `authenticated` | Denied by revoked grant and session guard |
| Outbox worker | `bdr_api` | `bdr_api` | `SELECT`/`UPDATE` grant + RLS policy |
| Local automated tests | `postgres` | `postgres` → definer | Trusted local login role |

## 2. Account states

| Status | Meaning | Usable protected endpoints? |
|---|---|---|
| `pending` | Registration submitted, role unassigned | No — `account_pending_approval` |
| `approved` | Admin reviewed and assigned a role, but not yet activated | No — `account_not_activated` |
| `active` | Fully usable account with a role | Yes |
| `rejected` | Registration declined, no application access | No — `account_rejected` |
| `suspended` | Previously usable account temporarily blocked | No — `account_suspended` |

An `active` profile without a role is denied with `role_not_assigned`. Existing bootstrapped
profiles keep `status = 'active'` and their existing role when the migration is applied.

Allowed administrator transitions:

```text
(pending) --approve+role--> approved --activate--> active --suspend--> suspended --reactivate--> active
(pending|approved) --reject--> rejected
(any status) --assign-role--> same status with updated role/hospital
```

`activate` accepts only `approved → active`. `reactivate` accepts only `suspended → active`, so an
administrator cannot use the wrong action to create a misleading audit event. `approve` and
`assign-role` require a valid `admin` or `hospital` role. `hospital` also requires a hospital ID;
`admin` must not have one. Audit rows record the verified actor from `bdr_uid()`, not a request-body
value.

## 3. SQL-owned schema

`supabase/migrations/0011_registration_workflow.sql` adds:

- `public.profiles.status`, `email`, `phone`, `updated_at`, status/role/email/phone CHECK
  constraints (added `NOT VALID` so legacy rows are preserved), a nullable role, a non-unique
  lower-email lookup index, a partial unique index for pending registrations, and an `updated_at`
  trigger.
- `public.account_events` with actor ID, affected profile ID, action, previous/new status and role,
  details and timestamp.
- `public.notification_outbox` with idempotency key, recipient, subject, body, event type,
  `queued`/`processing`/`sent`/`failed` status, attempts, claim token, lease, backoff schedule,
  sanitized error and timestamps.
- `public.auth_reconciliation`, a credential-free record of Auth cleanup failures.
- `SECURITY DEFINER` functions, all guarded by `bdr_trusted_backend_session()`:
  - `bdr_enqueue_notification` — validates event type, recipient, subject, body, dedupe key and
    profile before an idempotent outbox insert.
  - `bdr_create_registration` — creates a pending, role-less profile after Django creates the Auth
    user; returns `false` for duplicates/races.
  - `bdr_create_admin_user` — creates an administrator-managed account after an Auth invite.
  - `bdr_transition_account` — validates and applies lifecycle changes and writes audit events.
  - `bdr_record_reconciliation` — records failed Auth cleanup for operator reconciliation.
- RLS policies and narrow grants described below.

Apply this after migrations `0001`–`0010` in the Supabase SQL Editor. See
[`SUPABASE_SETUP.md`](SUPABASE_SETUP.md) for the ordered list. Do not apply it from Django.

`supabase/migrations/0012_active_rls_roles.sql` is the H1 remediation. Apply it after `0011`:

- It adds `public.bdr_is_active()` and redefines `bdr_is_admin()`, `bdr_is_hospital()` and
  `bdr_hospital_id()` with the same signatures but an additional `status = 'active'` requirement.
- It fixes the helper search paths to `pg_catalog, pg_temp` with schema-qualified objects.
- It preserves the existing EXECUTE grants (`authenticated`, `service_role`; not `PUBLIC`/`anon`),
  all RLS policies, table grants, JWT verification, hospital ownership checks and user identity
  checks. The self-profile SELECT policy is intentionally unchanged so the backend can return a
  specific account-status error.
- It is wrapped in one transaction and is safe to rerun. Existing bootstrapped profiles are
  active by default, so legitimate admin/hospital workflows keep working.

Local regression coverage is in
[`backend/authentication/tests/test_rls_active_status.py`](../backend/authentication/tests/test_rls_active_status.py).

### Exact grants

| Object | Granted privileges | Notes |
|---|---|---|
| `bdr_trusted_backend_session()` | `EXECUTE` to `bdr_api` | Not granted to browser roles |
| `bdr_enqueue_notification()` | `EXECUTE` to `bdr_api` only | Revoked from `PUBLIC`, `anon`, `authenticated`, `service_role` |
| `bdr_create_registration()` | `EXECUTE` to `bdr_api` only | Same revocations |
| `bdr_create_admin_user()` | `EXECUTE` to `bdr_api` only | Same revocations |
| `bdr_transition_account()` | `EXECUTE` to `bdr_api` only | Same revocations |
| `bdr_record_reconciliation()` | `EXECUTE` to `bdr_api` only | Same revocations |
| `public.account_events` | `SELECT` to `authenticated` | Policy limits rows to admins or the affected user |
| `public.notification_outbox` | `SELECT`, `UPDATE` to `bdr_api` | No insert/update/select for browser roles; worker policy for `bdr_api` |
| `public.auth_reconciliation` | `SELECT` to `bdr_api` | Function inserts; no browser access |
| Role `bdr_api` | `NOINHERIT`, non-superuser, no `BYPASSRLS`, member of `authenticated` | Required for `SET LOCAL ROLE authenticated` |

There is no `INSERT` grant on the outbox: every row is created by the validated function. There is
no `DELETE` grant: terminal rows are retained for audit diagnostics.

## 4. API endpoints

### Public registration

`POST /api/auth/register/` (`AllowAny`, throttled by `registration`)

```json
{
  "full_name": "Jordan Lee",
  "email": "jordan@example.com",
  "phone": "+1 555 010 1234",
  "password": "StrongPass1!",
  "password_confirm": "StrongPass1!"
}
```

Successful response (HTTP 202):

```json
{
  "message": "Your registration has been submitted successfully. Your account is awaiting administrator approval. You will receive an email when your account has been reviewed and activated.",
  "status": "pending"
}
```

The password policy is enforced on the server: at least 12 characters with lowercase, uppercase,
a number and a symbol. A duplicate email receives the same response, without creating a second
profile or sending another notification.

Authentication/provider failure returns HTTP 503 with `registration_unavailable`. A profile write
failure after Auth user creation also returns HTTP 503 and never a false success.

### Administrator endpoints

All require a valid JWT for an `active` admin profile and are throttled by `admin_action`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/admin/users/` | Paginated list; `search`, `status`, `role` filters |
| GET | `/api/admin/users/pending/` | Same shape, only `pending` registrations |
| GET | `/api/admin/users/{uuid}/` | Account detail |
| POST | `/api/admin/users/create/` | Create an Auth user via Admin REST and a role-assigned profile |
| POST | `/api/admin/users/{uuid}/{action}/` | `approve`, `assign-role`, `activate`, `reject`, `suspend`, `reactivate` |
| POST | `/api/admin/users/{uuid}/resend-notification/` | Queue the notification appropriate to the current status |

Action body:

```json
{ "role": "hospital", "hospital_id": "11111111-1111-4111-8111-111111111111" }
```

`role` is required for `approve` and `assign-role`, and ignored for other actions. Admin-created
accounts accept `status` of `approved` or `active`; the browser never supplies or receives a
password. Supabase sends the secure setup/invitation email.

### Profile and status errors

`GET /api/auth/me/` includes `status` along with `id`, `full_name`, `role` and `hospital_id`.
Protected endpoints return these codes in the standard error envelope:

| Code | When |
|---|---|
| `account_pending_approval` | Registration not yet reviewed |
| `account_not_activated` | Approved but not active |
| `account_rejected` | Registration declined |
| `account_suspended` | Account suspended |
| `role_not_assigned` | No role in the application profile |

The frontend maps these codes to localized messages in English, French and Kinyarwanda.

## 5. Auth/profile compensation

Supabase Auth and PostgreSQL cannot participate in one ordinary database transaction. Registration
therefore:

1. Calls the server-side Auth Admin API first. Calling the provider first avoids a fast local-only
   duplicate branch that would reveal email existence through response timing.
2. Creates the pending profile and queues notifications in one database transaction.
3. If profile creation fails or loses a race, calls the server-side Admin REST delete endpoint.
   The delete is idempotent and treats a 404 as success.
4. If cleanup also fails, writes `public.auth_reconciliation` with the Auth user ID, email, a fixed
   reason code and a timestamp. No credentials, tokens, SMTP values or raw provider errors are
   recorded.
5. Returns a generic duplicate response or HTTP 503. The raw database/provider error is never
   exposed to the browser.

The same compensation applies to administrator invitations whose profile write fails. A failed
invitation is not reported as a successful account creation.

**Remaining timing limitation:** both duplicate and new registrations make the same provider call,
but provider-side timing can still differ for an existing email. No artificial delay is used because
it would be unreliable and would slow legitimate registration.

## 6. Email notifications

Notifications are written to `public.notification_outbox` in the same database transaction as the
state change, so a temporary SMTP failure cannot silently lose them. Templates contain no tokens,
passwords or secret keys and use only the configured `FRONTEND_BASE_URL` for links.

| Event type | Recipient | Trigger |
|---|---|---|
| `registration_received` | New user | Public registration |
| `admin_registration_required` | `ADMIN_NOTIFICATION_EMAILS` | Public registration |
| `admin_account_created` | New user | Admin-created account |
| `account_approve` | User | Approval; distinct from activation and not described as active |
| `account_activate` | User | Activate or resend for `active` |
| `account_reactivate` | User | Reactivate |
| `account_reject` | User | Reject or resend for `rejected` |
| `account_suspend` | User | Suspend or resend for `suspended` |

Approval uses a stable dedupe key (`account:{profile.id}:approve`), so a repeated or retried
approval cannot enqueue a second approval email. Activation always generates its own email. Resend
for an `approved` but inactive account sends the approval notice, not an activation notice.

Deliver due rows with:

```powershell
python manage.py send_notification_outbox --limit 100
```

### Outbox concurrency and retry design

- A worker first recovers abandoned `processing` rows whose lease expired. If the attempt count is
  already at `NOTIFICATION_MAX_ATTEMPTS`, the row becomes terminally `failed`; otherwise it returns
  to `queued`.
- Due rows are claimed inside a short transaction with `SELECT ... FOR UPDATE SKIP LOCKED`. The
  claim sets `status = processing`, a fresh `claim_token`, `attempts += 1`, and a lease expiry.
  The transaction commits **before** SMTP is called, so no database lock is held during network I/O.
- A second worker cannot see or claim the processing row. Final updates are conditional on both
  the primary key and `claim_token`, so a worker whose lease expired cannot overwrite a newer claim.
- Success sets `sent` and `sent_at`. Failure sets a bounded, redacted error category (`type` name
  and, when available, a numeric SMTP code) and schedules exponential backoff using
  `NOTIFICATION_RETRY_MINUTES`. Only the exception class and numeric code are stored; provider
  messages, authentication headers, access tokens and message bodies are never stored.
- At `NOTIFICATION_MAX_ATTEMPTS`, the row becomes `failed` and no further retry is scheduled.
  `--force` ignores only `next_attempt_at`; it never retries a terminal row or bypasses the maximum.
- Multiple workers are supported. Delivery is **at-least-once**, not exactly-once: a crash after
  SMTP accepts a message but before the database acknowledgement can cause a duplicate. Templates
  are deterministic and dedupe keys prevent duplicate queueing, but operators should design mailbox
  automation with this limitation in mind.

On Render, run this command on a schedule (for example a Render Cron Job using the same environment
and image). Without a runner, profiles still update correctly but emails remain queued.

## 7. Frontend screens

- `/register` — public form with mirrored password requirements; calls `POST /api/auth/register/`.
- `/register/submitted` — confirmation that approval is required before sign-in.
- `/login` — links to `/register`.
- `/admin/users` — admin-only list with search/status/role filters, pending review, role/hospital
  selection, approve/assign/activate/reject/suspend/reactivate, resend notification and account
  creation. It is wrapped by `ProtectedRoute` with `allowedRoles={["admin"]}`.

Status errors from the API are localized in `AuthProvider` through
`frontend/lib/account-status.ts`.

## 8. Operator runbook

1. **Read-only pre-migration diagnostic:** run the queries in section 9 against the existing
   production database. Resolve or explicitly accept any reported legacy violations. The migration
   never deletes or rewrites profile rows.
2. **Database:** apply `0011_registration_workflow.sql` in the Supabase SQL Editor after review and
   an approved backup, then apply `0012_active_rls_roles.sql`. Do not apply either from Django.
   Validate the `NOT VALID` constraints from `0011` only after legacy rows are clean, and run the
   active-status RLS checks in section 10 before enabling direct browser/PostgREST access.
3. **Supabase Auth:** enable/limit email confirmation appropriately; set Site URL and add the exact
   Vercel `/auth/callback` redirect. Confirm signup and invite emails are enabled and that the
   redirect allowlist contains the exact production origin. No wildcard redirects.
4. **Render API:** set `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_NOTIFICATION_EMAILS`,
   `FRONTEND_BASE_URL`, SMTP settings, `NOTIFICATION_MAX_ATTEMPTS`,
   `NOTIFICATION_RETRY_MINUTES`, `NOTIFICATION_CLAIM_LEASE_MINUTES`,
   `REGISTRATION_RATE_LIMIT` and `ADMIN_ACTION_RATE_LIMIT`. Leave
   `SUPABASE_ADMIN_LOCAL_EMULATION` and `TEST_DATABASE_URL` unset. Restart and confirm startup
   validation passes.
5. **Outbox runner:** schedule `python manage.py send_notification_outbox` with the same Render
   environment. Start conservatively and monitor queued/failed counts.
6. **Vercel frontend:** set `NEXT_PUBLIC_API_BASE_URL`, the public Supabase URL/key and
   `NEXT_PUBLIC_ALLOW_DEV_LOGIN=false`; rebuild after environment changes.
7. **Smoke test (non-production data):** register a test user, confirm the admin notice, approve,
   confirm the approval notice (not an activation notice), activate, confirm activation, sign in,
   then test reject/suspend/reactivate and the corresponding status errors.

Never place the service-role key in Vercel or any `NEXT_PUBLIC_*` variable.

## 9. Pre-migration diagnostic (read-only)

These queries use `to_jsonb(p)` so they also work on databases where the newer columns do not yet
exist. Run them before applying `0011_registration_workflow.sql`.

```sql
-- Case-insensitive duplicate emails that would block a full unique index.
SELECT lower(coalesce(to_jsonb(p) ->> 'email', '')) AS email, count(*)
FROM public.profiles p
WHERE nullif(to_jsonb(p) ->> 'email', '') IS NOT NULL
GROUP BY 1
HAVING count(*) > 1
ORDER BY 1;

-- Existing hospital-role profiles without a hospital.
SELECT id, to_jsonb(p) ->> 'role' AS role, hospital_id
FROM public.profiles p
WHERE to_jsonb(p) ->> 'role' = 'hospital' AND hospital_id IS NULL;

-- Existing profiles with a hospital but no role.
SELECT id, to_jsonb(p) ->> 'role' AS role, hospital_id
FROM public.profiles p
WHERE (to_jsonb(p) ->> 'role' IS NULL OR to_jsonb(p) ->> 'role' = '')
  AND hospital_id IS NOT NULL;

-- Unexpected legacy statuses (missing status is treated as active).
SELECT id, coalesce(to_jsonb(p) ->> 'status', 'active') AS status
FROM public.profiles p
WHERE coalesce(to_jsonb(p) ->> 'status', 'active')
      NOT IN ('pending', 'approved', 'active', 'rejected', 'suspended');

-- Invalid legacy email/phone values.
SELECT id, to_jsonb(p) ->> 'email' AS email
FROM public.profiles p
WHERE nullif(to_jsonb(p) ->> 'email', '') IS NOT NULL
  AND (to_jsonb(p) ->> 'email') !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$';

SELECT id, to_jsonb(p) ->> 'phone' AS phone
FROM public.profiles p
WHERE nullif(to_jsonb(p) ->> 'phone', '') IS NOT NULL
  AND (to_jsonb(p) ->> 'phone') !~ '^[+]?[0-9][0-9() .-]{6,35}$';

-- Existing active accounts that must keep access.
SELECT count(*) AS total_profiles,
       count(*) FILTER (
           WHERE coalesce(to_jsonb(p) ->> 'status', 'active') = 'active'
       ) AS active_profiles
FROM public.profiles p;
```

If duplicate emails or role/hospital inconsistencies are found, resolve them through a separately
reviewed data migration. Do not let `0011` silently delete or rewrite them. The new constraints are
intentionally `NOT VALID`; after cleanup, an operator may explicitly validate them:

```sql
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_status_valid;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_role_valid;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_role_hospital_consistent;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_email_format;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_phone_format;
ALTER TABLE public.notification_outbox VALIDATE CONSTRAINT notification_outbox_event_type_valid;
```

## 10. Post-migration grant verification (read-only)

Run these in the SQL Editor after an authorized operator applies the migration. Do not claim they
passed locally against hosted Supabase.

```sql
-- Privileged functions: bdr_api yes, browser roles no.
SELECT p.proname, r.rolname,
       has_function_privilege(r.rolname, p.oid, 'EXECUTE') AS can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN pg_roles r
WHERE n.nspname = 'public'
  AND p.proname IN (
      'bdr_trusted_backend_session', 'bdr_enqueue_notification',
      'bdr_create_registration', 'bdr_create_admin_user',
      'bdr_transition_account', 'bdr_record_reconciliation'
  )
  AND r.rolname IN ('bdr_api', 'authenticated', 'anon', 'service_role')
ORDER BY p.proname, r.rolname;

-- Table privileges: worker-only outbox and reconciliation access.
SELECT table_name, grantee,
       string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('notification_outbox', 'auth_reconciliation', 'account_events')
  AND grantee IN ('bdr_api', 'authenticated', 'anon', 'service_role')
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- bdr_api attributes: non-superuser, no BYPASSRLS.
SELECT rolname, rolsuper, rolbypassrls, rolinherit, rolcanlogin
FROM pg_roles
WHERE rolname = 'bdr_api';

-- bdr_api can assume authenticated (SET ROLE membership).
SELECT caller.rolname AS member, target.rolname AS settable_role
FROM pg_auth_members m
JOIN pg_roles caller ON caller.oid = m.member
JOIN pg_roles target ON target.oid = m.roleid
WHERE caller.rolname = 'bdr_api' AND target.rolname = 'authenticated';

-- RLS still enabled.
SELECT relname, relrowsecurity
FROM pg_class
WHERE oid IN (
    'public.profiles'::regclass,
    'public.account_events'::regclass,
    'public.notification_outbox'::regclass,
    'public.auth_reconciliation'::regclass
)
ORDER BY relname;

-- Constraint validation state.
SELECT conname, convalidated
FROM pg_constraint
WHERE conrelid IN (
    'public.profiles'::regclass,
    'public.notification_outbox'::regclass
)
AND conname LIKE '%valid%'
ORDER BY conname;
```

Expected: `bdr_api` has `EXECUTE` on all listed functions; `authenticated`, `anon` and
`service_role` have none. The outbox has only `SELECT,UPDATE` for `bdr_api`; reconciliation only
`SELECT` for `bdr_api`; `account_events` has `SELECT` for `authenticated`. `rolsuper` and
`rolbypassrls` are `false`, the membership row exists, and RLS is `true` for all four tables.

### Active-status RLS checks (`0012`)

Confirm the helper definitions, fixed search paths and unchanged browser grants:

```sql
SELECT p.proname,
       p.prosecdef AS security_definer,
       p.proconfig AS settings,
       pg_get_functiondef(p.oid) AS definition,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
      'bdr_is_active', 'bdr_is_admin', 'bdr_is_hospital', 'bdr_hospital_id'
  )
ORDER BY p.proname;
```

Expected: all four are `SECURITY DEFINER`, `proconfig` contains a fixed
`search_path=pg_catalog, pg_temp`, `authenticated` and `service_role` have `EXECUTE`, `anon` does
not, and each admin/hospital helper definition includes `p.status = 'active'`.

Then check behavior with a real inactive profile UUID in a rolled-back transaction. Replace
`<INACTIVE_PROFILE_UUID>` with a pending, approved, rejected or suspended profile that still has
an admin or hospital role:

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '<INACTIVE_PROFILE_UUID>', true);

SELECT public.bdr_is_active()      AS active,
       public.bdr_is_admin()       AS admin,
       public.bdr_is_hospital()    AS hospital,
       public.bdr_hospital_id()    AS hospital_id;

SELECT (SELECT count(*) FROM public.donors)    AS donors,
       (SELECT count(*) FROM public.hospitals) AS hospitals,
       (SELECT count(*) FROM public.requests)  AS requests;

SELECT count(*) AS own_profile
FROM public.profiles
WHERE id = '<INACTIVE_PROFILE_UUID>';
ROLLBACK;
```

Expected: all four helper values are false/NULL, all three protected-table counts are `0`, and
`own_profile` is `1`. Repeat with an active admin and an active hospital profile; the corresponding
helper should be true and protected rows should be visible. This is session/transaction state only
and does not change data.

The automated local test suite additionally proves that a `SET LOCAL SESSION AUTHORIZATION
authenticated` caller gets a database error from `bdr_enqueue_notification` while Django's trusted
enqueue succeeds, and that an inactive admin cannot call `bdr_transition_account` even through the
trusted `bdr_api` session.

## 11. Rollback considerations

1. Roll back the application deployment first to a version compatible with the previous schema.
2. Stop the outbox worker before changing outbox privileges or tables.
3. Archive any rows that must be retained. Do **not** drop `public.profiles` columns or delete
   profile/account data during rollback. The new columns are additive.
4. Remove only the objects introduced by `0011`, in reverse dependency order:
   policies → grants → functions (`bdr_record_reconciliation`, `bdr_transition_account`,
   `bdr_create_admin_user`, `bdr_create_registration`, `bdr_enqueue_notification`,
   `bdr_trusted_backend_session`) → tables (`auth_reconciliation`, `notification_outbox`,
   `account_events`). Use separate reviewed SQL; do not automate a destructive drop.
5. If reverting to an older code version that expects `role NOT NULL` or a full unique email index,
   restore those constraints in a separate reviewed migration after checking the data diagnostics
   in section 9.
6. Do not remove the `bdr_api` role or its membership from `authenticated` while any deployment
   still uses the documented least-privilege connection.
7. If only the H1 hardening must be undone, use a separate reviewed migration to restore the
   role-only helper bodies from `0004` while keeping `0011`'s `profiles.status` column. Do not
   delete status data or rewrite the `0011` migration history.

## 12. Local verification

```powershell
# Isolated local cluster; never hosted data.
.\scripts\local-db.ps1 start
.\scripts\apply-local-migrations.ps1
& ".\.venv\Scripts\python.exe" ".\backend\manage.py" check
& ".\.venv\Scripts\python.exe" ".\backend\manage.py" test --verbosity 1

Push-Location frontend
npm test -- --run --no-file-parallelism --maxWorkers=1 --testTimeout=15000
npm run typecheck
npm run lint
$env:NEXT_PUBLIC_API_BASE_URL = "https://blood-donor-registry-pkel.onrender.com"
$env:NEXT_PUBLIC_SUPABASE_URL = "https://<project>.supabase.co"
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "<public-key>"
npm run build
Pop-Location
```

The frontend tests use a single worker here because parallel jsdom environments can time out on
resource-constrained workstations.

Local results do not substitute for the hosted verification queries in section 10.

## 13. Known limitations

- The earlier production `/api/auth/me/` 401 remains independently unresolved. Render logs with
  `jwt_failure_category` are needed to determine whether it is an env/issuer mismatch, an expired
  token or JWKS egress failure. This work does not weaken JWT verification.
- SMTP and PostgreSQL cannot provide exactly-once email delivery across a crash after SMTP accepts
  a message. The outbox provides controlled at-least-once delivery with durable claims.
- Hosted Supabase was not modified while implementing this remediation. Migration application, Auth
  email configuration, grant verification and the outbox scheduler require operator access.
- The frontend password checklist mirrors the backend policy for usability; the API remains the
  authoritative validator.
