# Connect the registry to Supabase (SQL Editor path)

This guide applies the production schema **without adding fictional sample data or sharing database
credentials**. It assumes the recommended architecture: Supabase hosts PostgreSQL and Auth, while
the Django API and Next.js dashboard stay exactly as they are.

If you instead want a full Supabase-native rewrite (PostgREST/RLS/Edge Functions replacing Django),
tell me before running this — that is a different setup.

## Already configured locally

The gitignored env files already contain the **public** project values:

- `backend/.env`: `SUPABASE_URL` and `SUPABASE_JWKS_URL`
- `frontend/.env.local`: Supabase URL and the `sb_publishable_...` key

No `sb_secret_...` key or database password is stored in this repository.

---

## 1. Create real Auth users first

In the Supabase dashboard:

1. Go to **Authentication → Users → Add user**.
2. Create three users, for example:
   - `admin@example.com` — administrator
   - `hospital1@example.com` — hospital A
   - `hospital2@example.com` — hospital B
3. Confirm the emails (or disable email confirmation for this project).
4. Open **Authentication → Users** and copy each user's **UUID**. You need these in step 3.

> Do **not** run `supabase/local/seed_auth_users.sql` in Supabase. That file creates fake users for
> the offline cluster only.

---

## 2. Apply the production schema

In **SQL Editor → New query**, paste and run each file below in this exact order:

1. `supabase/migrations/0001_roles.sql`
2. `supabase/migrations/0002_tables.sql`
3. `supabase/migrations/0003_indexes.sql`
4. `supabase/migrations/0004_functions.sql`
5. `supabase/migrations/0005_rls.sql`
6. `supabase/migrations/0006_request_donor_link.sql`
7. `supabase/migrations/0009_harden_function_search_paths.sql`
8. `supabase/migrations/0010_revoke_rls_auto_enable.sql`
9. `supabase/migrations/0011_registration_workflow.sql`
10. `supabase/migrations/0012_active_rls_roles.sql`
11. `supabase/migrations/0013_profile_management.sql`
12. `supabase/storage_avatars.sql`

Do **not** run `supabase/seed.sql` in a production project. It creates fictional hospitals,
donors, and requests labelled `[TEST]`; use it only in an isolated local or disposable test database.
If it was already applied, review [`supabase/cleanup_seed_fixtures.sql`](../supabase/cleanup_seed_fixtures.sql).
The cleanup script targets only unchanged fixture IDs and defaults to `ROLLBACK`.

> The live project also contains corrective migrations `0007_fix_donors_phone_regex` and
> `0008_fix_donors_phone_regex_literal_plus`, which fixed the donor phone CHECK expression after
> the first apply. `0002_tables.sql` now contains the corrected `[+]` expression, so fresh projects
> do not need those two corrective migrations.

`0001_roles.sql` also creates the dedicated least-privilege login role `bdr_api`, grants it
`USAGE ON SCHEMA public`, and makes it a member of `authenticated` so Django can use
`SET LOCAL ROLE authenticated`. Use that role, not `postgres`, in the production database URL.

`0011_registration_workflow.sql` is required for public signup and admin account management. It
adds the `status`, `email`, `phone` and `updated_at` profile columns, nullable roles,
`account_events`, `notification_outbox`, `auth_reconciliation` and the privileged workflow
functions. It preserves existing profiles and does not disable RLS. Privileged functions are
granted only to `bdr_api` and check `session_user`; browser roles have no outbox access.

`0012_active_rls_roles.sql` must be applied after `0011`. It redefines
`bdr_is_admin()`, `bdr_is_hospital()` and `bdr_hospital_id()` so direct PostgREST/RLS access also
requires `profiles.status = 'active'`, and adds `bdr_is_active()` as the canonical status check.
It does not change grants, RLS policies, JWT verification, hospital ownership checks or the
self-profile read needed for account-status errors.

`0013_profile_management.sql` must be applied after `0012`. It adds the API-only, self-scoped
profile update function and guarded Auth-user reconciliation. The administrator interface can
then find Supabase Auth users that have no registry profile and add them as pending, role-less
accounts; reconciliation does not grant those accounts access.

Run `storage_avatars.sql` after the migrations to create the private `avatars` bucket and
owner-only policies. Profile photos are served with short-lived signed URLs and are not
publicly readable.

Before applying `0011` and `0012` to an existing project, run the read-only pre-migration
diagnostic and after applying them run the grant/RLS verification queries in
[`REGISTRATION_WORKFLOW.md`](REGISTRATION_WORKFLOW.md). Local tests do not verify hosted grants.
See the same document for rollback considerations and the at-least-once notification-worker
runbook.

You can open each file from your local clone and paste its full contents into the editor.

### Do not run these in Supabase

| File | Why |
|---|---|
| `supabase/local/0000_auth_emulation.sql` | Supabase already provides the `auth` schema and roles |
| `supabase/local/seed_auth_users.sql` | Creates fake local-only users with fake passwords |
| `supabase/tests/verify_database.sql` | Contains psql-only `\echo` commands and local demo UUIDs; use the queries below instead |

The migrations are idempotent (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, etc.), so re-running them is
safe.

---

## 3. Assign roles to your real users

The `profiles` table deliberately does **not** trust JWT role claims. For bootstrap/admin-created
users, the preferred production path is `/admin/users` after `0011_registration_workflow.sql` is
applied. The SQL below remains valid for initial bootstrap accounts; run it after replacing the
three placeholders with the UUIDs you copied in step 1:

```sql
SELECT public.assign_role(
    'PASTE_ADMIN_AUTH_UUID'::uuid,
    'admin',
    'Your Admin Name',
    NULL
);

SELECT public.assign_role(
    'PASTE_HOSPITAL1_AUTH_UUID'::uuid,
    'hospital',
    'Hospital One User',
    'PASTE_REAL_HOSPITAL_UUID'
);

SELECT public.assign_role(
    'PASTE_HOSPITAL2_AUTH_UUID'::uuid,
    'hospital',
    'Hospital Two User',
    'PASTE_ANOTHER_REAL_HOSPITAL_UUID'
);
```

Create real hospital records through the admin interface before assigning hospital accounts, then
replace the hospital UUID placeholders with those records' IDs. The function checks that each user
really exists in `auth.users` and rejects invalid role/hospital combinations. Execution is revoked
from `anon` and `authenticated`, so users cannot promote themselves. New profiles default to
`status = 'active'`; after `0012`, a profile that is pending, approved, rejected or suspended fails
the RLS role helpers even if it still has an admin or hospital role.

---

## 4. Verify in the SQL Editor

### Current row counts

These counts vary with the real data in the project; do not expect sample fixture counts.

```sql
SELECT 'hospitals' AS table_name, count(*) FROM public.hospitals
UNION ALL SELECT 'donors', count(*) FROM public.donors
UNION ALL SELECT 'requests', count(*) FROM public.requests
UNION ALL SELECT 'profiles', count(*) FROM public.profiles
ORDER BY table_name;
```

### RLS enabled on all domain tables

Expected: `true` for all four rows.

```sql
SELECT relname AS table_name, relrowsecurity AS rls_enabled
FROM pg_class
WHERE oid IN (
    'public.donors'::regclass,
    'public.hospitals'::regclass,
    'public.profiles'::regclass,
    'public.requests'::regclass
)
ORDER BY relname;
```

### Required indexes

```sql
SELECT indexname
FROM pg_indexes
WHERE schemaname = 'public' AND indexname LIKE 'ix_%'
ORDER BY indexname;
```

You should see `ix_donors_blood_type`, `ix_donors_last_donation`, `ix_donors_search`,
`ix_requests_hospital_id`, `ix_requests_blood_type`, `ix_requests_hospital_created`,
`ix_profiles_role`, and the other sorting/pagination indexes.

### 90-day eligibility boundary presence

```sql
SELECT
    count(*) FILTER (WHERE last_donation IS NULL) AS no_history,
    count(*) FILTER (WHERE CURRENT_DATE - last_donation >= 90) AS eligible_by_90_days,
    count(*) FILTER (WHERE CURRENT_DATE - last_donation < 90) AS ineligible
FROM public.donors;
```

You should see at least one donor in each category. The server — not the browser — calculates the
final `eligible`, `days_until_eligible` and `eligibility_badge` fields.

---

## 5. Point Django at the hosted database (do this locally)

Running the SQL above creates the tables in Supabase, but the app still uses the isolated local
database until `DATABASE_URL` is changed. Set it in `backend/.env` yourself — no need to paste it
here:

```text
DATABASE_URL=postgresql://bdr_api.qfqfyadsgmmyfcfoaozq:<DB_PASSWORD>@aws-0-<REGION>.pooler.supabase.com:5432/postgres?sslmode=require
```

- Use `bdr_api` as the role so the trusted workflow guard and least-privilege grants apply.
- `qfqfyadsgmmyfcfoaozq` is your project ref.
- Replace `<REGION>` and `<DB_PASSWORD>` with the values from **Project Settings → Database →
  Connection string**.
- The session pooler on port `5432` is recommended for Django. Append `?sslmode=require`.
- `backend/.env` is gitignored; never commit it.

Then restart the backend and I can run the full verification suite against Supabase.

---

## 6. Before a real deployment

- Set `DJANGO_DEBUG=false` in `backend/.env` so `POST /api/auth/dev-login/` is disabled.
- Set a strong `DJANGO_SECRET_KEY`, real `DJANGO_ALLOWED_HOSTS` and real `CORS_ALLOWED_ORIGINS`.
- Remove or set `NEXT_PUBLIC_ALLOW_DEV_LOGIN=false` in `frontend/.env.local`.
- Set Render's `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_NOTIFICATION_EMAILS`, `FRONTEND_BASE_URL`,
  SMTP settings and outbox retry variables. Keep the service-role key server-side only.
- To enable Gemini's free tier, set `GEMINI_API_KEY` from Google AI Studio and
  `GEMINI_FREE_TIER_ENABLED=true` in the **backend** Render service. Keep
  `GEMINI_PAID_SERVICE=false` (or unset) and use `GEMINI_MODEL=gemini-3.5-flash-lite`.
  Never put the key in a `NEXT_PUBLIC_*` variable or share it in chat. Free-tier availability
  and quotas are controlled by Google. After deployment, sign in and verify
  `GET /api/analytics/assistant/` reports `available: true` and `service_tier: "free"`, then
  send a non-sensitive test question.
- Use real Supabase Auth sign-in in the browser; Django verifies each access token through JWKS.

---

## What to tell me after running this

Reply with:

1. **SQL applied** — all listed files ran without errors.
2. **Workflow verification run** — the pre-migration diagnostic, post-migration grant/RLS queries
   and any required constraint validation were reviewed by an authorized operator.
3. **UUIDs assigned** — the three `assign_role` calls succeeded (you do not need to paste the UUIDs).
4. **DATABASE_URL updated locally** — if you want me to switch the running app to Supabase and
   re-run tests/curl checks.

I will then verify the connection and confirm the dashboards work with real Supabase Auth users.
