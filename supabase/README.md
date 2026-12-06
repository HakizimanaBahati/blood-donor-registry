# Supabase database setup

## Files

| File | Purpose |
|---|---|
| `migrations/0001_roles.sql` | Supabase-compatible roles and grants (idempotent on plain Postgres) |
| `migrations/0002_tables.sql` | `hospitals`, `donors`, `profiles`, `requests` with PK/FK/CHECK constraints |
| `migrations/0003_indexes.sql` | Required indexes, composite search index, sorting/pagination indexes |
| `migrations/0004_functions.sql` | `updated_at` triggers, JWT claim helpers, secure `assign_role()` bootstrap |
| `migrations/0005_rls.sql` | RLS enablement and role-based policies |
| `migrations/0006_request_donor_link.sql` | Optional `requests.donor_id` link |
| `migrations/0007`–`0008` | Corrective donor phone `CHECK` migrations for older databases |
| `migrations/0009_harden_function_search_paths.sql` | Fixed search paths for `bdr_uid()` and `set_updated_at()` |
| `migrations/0010_revoke_rls_auto_enable.sql` | Removes the Supabase dashboard helper from client roles |
| `migrations/0011_registration_workflow.sql` | Account statuses, audit events, notification outbox and trusted workflow functions |
| `migrations/0012_active_rls_roles.sql` | Active-status enforcement for admin/hospital RLS helpers |
| `migrations/0013_profile_management.sql` | Self-service profile updates and recovery of Auth users missing registry profiles |
| `storage_avatars.sql` | Private avatar bucket and per-user Storage policies |
| `seed.sql` | Fictional test fixtures for an isolated local or disposable test database only |
| `tests/verify_database.sql` | Executable acceptance assertions |
| `local/` | Plain-Postgres auth emulation and test users — **never use on a real Supabase project** |

All sample records are labelled `[TEST]` and use `@example.invalid` emails and fictional
`+1-555-...` numbers. Donation dates are relative to `CURRENT_DATE`, so the 10-day
Break-It donor never ages out of the exercise.

## Apply migrations to a real Supabase project

1. Create a Supabase project. Note the **Project URL**, **anon key**, and either the
   legacy **JWT secret** or the project's asymmetric signing configuration. Never use
   the service-role key in the browser.
2. Open **SQL Editor → New query** and run the migrations in the reviewed order. The current
   production order is documented in [`../docs/SUPABASE_SETUP.md`](../docs/SUPABASE_SETUP.md);
   `0012` must follow `0011`, and `0013` must follow `0012`. Run `storage_avatars.sql` after
   the migrations. Early migrations are idempotent; do not blindly rerun `0011` on an existing
   database because it can reset `NOT VALID` constraint validation.
3. Do **not** run `seed.sql` in a production project. It inserts fictional donors, hospitals,
   and requests labelled `[TEST]`; use it only in an isolated local or disposable test database.
   If it was already applied, review [`cleanup_seed_fixtures.sql`](cleanup_seed_fixtures.sql);
   that script targets only unchanged fixture IDs and defaults to `ROLLBACK`.
4. Create the login users in **Authentication → Users → Add user** (email + password).
   Copy each generated user UUID from the dashboard.
5. Assign application roles with the SECURITY DEFINER function (run as the SQL Editor's
   `postgres` role):

```sql
-- Initial admin (hospital_id must be NULL)
SELECT public.assign_role('PASTE_ADMIN_AUTH_USER_UUID', 'admin', 'Admin Name', NULL);

-- Hospital staff (must be linked to a hospital record)
SELECT public.assign_role('PASTE_HOSPITAL_AUTH_USER_UUID', 'hospital', 'Hospital User',
                          '11111111-1111-4111-8111-111111111111');
```

`assign_role()` is revoked from `anon` and `authenticated`, so an ordinary user cannot
promote themselves. `profiles.role` is also protected by a CHECK constraint and a
column-level UPDATE grant, so even direct PostgREST updates cannot change it. With `0012`
applied, RLS additionally requires `profiles.status = 'active'`: a suspended or rejected
profile with a stale admin/hospital role gets no protected-table access.

After applying `0013`, administrators can use **Find missing registrations** in user management
to reconcile Supabase Auth users that lack a `profiles` row. Reconciliation only creates
pending, role-less profiles; an administrator must still review and assign each account.
Profile images use the private bucket and are accessible only to their owner through signed URLs.

## RLS summary

| Table | SELECT | INSERT / UPDATE / DELETE |
|---|---|---|
| `donors` | active admin or active hospital | active admin only |
| `hospitals` | active admin, or the active user's own hospital | active admin only |
| `profiles` | own row (needed for status errors) or active admin | `full_name` only, own row; role changes only via trusted functions |
| `requests` | active admin, or rows of the active user's hospital | active admin, or rows of the active user's hospital |

`anon` has no grants on these tables. The Django API enforces the same rules in code,
so a misconfigured database role cannot by itself bypass authorisation. `0012` implements
the active-status part of these rules in SQL; hosted behavior still requires operator
verification.

## Local verification (no Supabase credentials needed)

```powershell
.\scripts\local-db.ps1 start                  # isolated cluster on port 55432
.\scripts\apply-local-migrations.ps1          # migrations + seed + assertions
.\scripts\local-db.ps1 stop
```

On Windows, `local-db.ps1` registers a dedicated `BDRLocalPG` service running as
`NetworkService`. This is required because PostgreSQL refuses to run under an elevated
token, and the service keeps the server alive after the invoking shell exits. No existing
PostgreSQL installation or service is modified.

`apply-local-migrations.ps1` first creates a minimal `auth.users` stand-in
(`supabase/local/0000_auth_emulation.sql`) so the real migrations and seed can run on a
plain PostgreSQL cluster. It ends by running `tests/verify_database.sql`, which asserts
row counts, constraints, indexes, RLS enablement, cross-hospital isolation and anonymous
denial.

## Connection string for Django

Use the documented least-privilege `bdr_api` connection string in `backend/.env`; see
[`../docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md) for the full production requirements and
pooler mode. Do not use `postgres` or `service_role` for normal API traffic.

Django does **not** need to read `auth.users`; it resolves roles and statuses from
`public.profiles`. Trusted workflow functions enforce the `bdr_api`/`postgres` session guard
and keep their transaction-local JWT actor context.
