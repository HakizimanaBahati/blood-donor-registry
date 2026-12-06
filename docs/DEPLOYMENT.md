# Production deployment runbook

This repository deploys as three separate services:

```text
Browser ──> Vercel (Next.js) ──> Render (Django REST API) ──> Supabase PostgreSQL
                  └────────────> Supabase Auth
```

This guide describes the repository configuration. A successful local build does not
confirm that production credentials, hosted database policies, or live services work.
Do not deploy a branch until its commit has been reviewed and selected for production.

## Render: Django API

Create a Render **Web Service** from the approved GitHub repository and branch:

| Setting | Value |
|---|---|
| Root Directory | `backend` |
| Runtime | Python 3 |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `gunicorn config.wsgi:application --bind 0.0.0.0:$PORT` |
| Health Check Path | `/health` |
| Python version | `3.14.10` (`PYTHON_VERSION`) |

Set these variables in the Render service environment. Enter secret values in Render's
secret store; do not put them in Git or Vercel.

| Variable | Requirement |
|---|---|
| `DJANGO_DEBUG` | `false` |
| `DJANGO_SECRET_KEY` | Required; generate a unique, strong value |
| `DJANGO_ALLOWED_HOSTS` | Exact Render hostname, without `https://` |
| `DATABASE_URL` | Supabase PostgreSQL connection string for a least-privilege app role; include `sslmode=require` |
| `CORS_ALLOWED_ORIGINS` | Exact Vercel production origin, including `https://`, no trailing slash |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_JWKS_URL` | Optional; derived from `SUPABASE_URL` when unset |
| `SUPABASE_JWT_ISSUER` | Optional; derived from `SUPABASE_URL` when unset |
| `SUPABASE_JWT_AUDIENCE` | Optional; defaults to `authenticated` |
| `SUPABASE_JWT_SECRET` | Only if the project still uses HS256; otherwise leave unset |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key for public registration and admin invitations; required for the registration workflow |
| `ADMIN_NOTIFICATION_EMAILS` | Comma-separated admin addresses for registration notices |
| `FRONTEND_BASE_URL` | Exact Vercel production origin used in notification links |
| `EMAIL_BACKEND`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS`, `EMAIL_USE_SSL`, `DEFAULT_FROM_EMAIL` | SMTP configuration for the outbox worker |
| `NOTIFICATION_MAX_ATTEMPTS`, `NOTIFICATION_RETRY_MINUTES`, `NOTIFICATION_CLAIM_LEASE_MINUTES` | Outbox retry policy (defaults 5 / 10 / 15) |
| `REGISTRATION_RATE_LIMIT`, `ADMIN_ACTION_RATE_LIMIT` | Throttle rates (defaults 10/hour and 120/minute) |
| `CSRF_TRUSTED_ORIGINS` | Leave unset for the current bearer-token API unless a cookie/CSRF flow is added |

`SUPABASE_ADMIN_LOCAL_EMULATION` must stay unset. It defaults to `DJANGO_DEBUG`, and production
startup fails if it is enabled. Keep `TEST_DATABASE_URL` unset on Render.

Do not set `TEST_DATABASE_URL` on Render. The application requires `DATABASE_URL` and
`DJANGO_SECRET_KEY` when `DJANGO_DEBUG=false`. Production startup also requires
`SUPABASE_SERVICE_ROLE_KEY`, at least one valid `ADMIN_NOTIFICATION_EMAILS` address, and a
bare HTTPS `FRONTEND_BASE_URL` that appears in `CORS_ALLOWED_ORIGINS`. Malformed admin email
entries fail startup without echoing the address.

`DATABASE_URL` must use the documented least-privilege login role (`bdr_api` through the
Supabase pooler). That role is non-superuser, has no `BYPASSRLS`, and is a member of
`authenticated` so Django can use `SET LOCAL ROLE authenticated` for RLS while still restoring
`bdr_api` to call trusted workflow functions. Confirm the Supabase migration state, grants,
RLS policies, and pooler mode before using real data. Do not apply migrations to an existing
production database without reviewing their effects and taking an approved backup.

The domain schema is owned by `supabase/migrations/`, not Django migrations. Consequently,
`python manage.py showmigrations` only reports Django's built-in apps and does not verify
that Supabase SQL migrations `0001`–`0012` are applied. `0011_registration_workflow.sql` adds the
account lifecycle, audit and notification outbox schema; `0012_active_rls_roles.sql` makes the RLS
role helpers require `profiles.status = 'active'`. Check the Supabase migration ledger
and schema/RLS state using an authorized dashboard or read-only operator query.

This app parses `DATABASE_URL` with `dj-database-url`, including PostgreSQL URL options.
Use `sslmode=require` so the client refuses an unencrypted connection. This encrypts the
connection but does not verify the server certificate; `verify-full` with the Supabase CA
certificate provides server identity verification. Configure the CA as a protected Render
file if using that stronger mode. The current local connection negotiated TLS with
`sslmode=require`.

The inspected local connection uses Supabase's shared **session** pooler on port `5432`.
That is compatible with Django's request transactions. Prefer direct or session mode for
this persistent Render service. Do not switch this configuration to shared transaction
pooling on port `6543` without further work: Psycopg defaults to preparing statements
after repeated executions, while Supabase's shared transaction pooler does not support
prepared statements. The application has no `prepare_threshold=None` override. If
transaction pooling is selected, add and validate that setting before deployment.
See [Supabase connection modes and SSL](https://supabase.com/docs/guides/database/connecting-to-postgres).

The `/health` endpoint returns application liveness only. It does not check PostgreSQL.

The production-mode Django deployment check currently warns that
`XFrameOptionsMiddleware` and `CsrfViewMiddleware` are absent, HSTS is unset, and
`SECURE_SSL_REDIRECT` is disabled. This is a JSON API using bearer tokens, and the settings
defer HTTPS proxy assumptions to Render. Before go-live, confirm the API is not serving
HTML that needs frame protection, browser auth remains bearer-token based, and Render
enforces HTTPS. Reassess HSTS and proxy-aware redirect settings after confirming Render's
forwarded-protocol behavior; do not enable them blindly.

## Registration workflow and notification worker

Public signup (`POST /api/auth/register/`) creates only a `pending`, role-less profile. Admin
actions are available at `/api/admin/users/...` and in the frontend at `/admin/users`. Roles and
statuses are read from `public.profiles`, never from JWT claims. After `0012`, direct
PostgREST/RLS access also requires `status = 'active'`, so suspended or rejected users cannot use
a stale admin/hospital role through direct database requests. See
[`REGISTRATION_WORKFLOW.md`](REGISTRATION_WORKFLOW.md) for the full API contract and SQL details.

Before enabling the workflow in production:

1. Run the **read-only pre-migration diagnostic** in
   [`REGISTRATION_WORKFLOW.md`](REGISTRATION_WORKFLOW.md#9-pre-migration-diagnostic-read-only).
   Resolve legacy duplicates or role/hospital inconsistencies in a separately reviewed migration;
   `0011` preserves existing rows and adds new constraints as `NOT VALID`.
2. Apply `supabase/migrations/0011_registration_workflow.sql` in the Supabase SQL Editor after
   review and an approved backup, then apply `supabase/migrations/0012_active_rls_roles.sql`.
   Django migrations do not own this schema. Do not allow direct browser/PostgREST access until the
   active-status checks below have been reviewed.
3. Run the **post-migration grant/RLS verification** queries in
   [`REGISTRATION_WORKFLOW.md`](REGISTRATION_WORKFLOW.md#10-post-migration-grant-verification-read-only).
   Local tests do not verify hosted Supabase state, so do not claim these grants pass until an
   operator has run the queries against the production project. That section also contains the
   `0012` active-status helper-definition and inactive-profile RLS checks.
4. Configure Supabase Auth email confirmation, signup/invite emails, Site URL and the exact Vercel
   `/auth/callback` redirect. Do not use wildcard redirects.
5. Set the Render variables listed above and restart the API. Confirm startup validation passes.
6. Schedule the outbox worker with the same Render environment. For example, a Render Cron Job can
   run `python manage.py send_notification_outbox --limit 100`. Without this runner, account state
   changes still succeed but emails stay queued. Delivery is at-least-once: durable claims prevent
   concurrent double-send, but a crash after SMTP acceptance can produce a duplicate email.

## Vercel: Next.js frontend

Import the approved repository and branch into Vercel:

| Setting | Value |
|---|---|
| Root Directory | `frontend` |
| Framework Preset | Next.js |
| Install Command | `npm install` |
| Build Command | `npm run build` |
| Output Directory | Next.js default |
| Node.js Version | `22.x` (supported by Vercel; Next.js package requires Node.js `>=20.9.0`) |

Set these variables in the Vercel **Production** environment:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | `https://blood-donor-registry-pkel.onrender.com` |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public publishable/anon key only |
| `NEXT_PUBLIC_ALLOW_DEV_LOGIN` | `false` (or unset) |

Never add `DJANGO_SECRET_KEY`, `DATABASE_URL`, `SUPABASE_JWT_SECRET`, or a Supabase
service-role/secret key to Vercel or any `NEXT_PUBLIC_*` variable.

## Gemini assistant

The authenticated `/api/analytics/assistant/` endpoint is disabled by default. To use the
free tier, configure a Gemini API key from the free-tier project and set the following
values in the Render backend environment, then restart the service:

| Variable | Requirement |
|---|---|
| `GEMINI_API_KEY` | Server-side key; keep it only in Render's secret store |
| `GEMINI_FREE_TIER_ENABLED` | Set to `true` only with informed consent to free-tier data handling and when the app is not offered to users in the EEA, Switzerland, or UK |
| `GEMINI_MODEL` | Optional; defaults to `gemini-3.5-flash-lite` |
| `AI_ASSISTANT_RATE_LIMIT` | Optional; defaults to `10/minute` |

For unrestricted international access, use a paid-tier project instead and set
`GEMINI_PAID_SERVICE=true`; leave `GEMINI_FREE_TIER_ENABLED` unset or false. Do not enable
both tier flags.

Do not configure the key in Vercel, the frontend, or any `NEXT_PUBLIC_*` variable. The API
sends the user's question and aggregate registry counts to Gemini. On the free tier, Google
may use submitted prompts and responses to improve its products, and human reviewers may
process them; do not submit sensitive, confidential, or personal information. The API
excludes donor-level rows, suppresses aggregate groups below five, scopes hospital request
metrics to the authenticated hospital, and does not persist chat messages. Known
donor/hospital names, email addresses, and phone numbers are rejected before the provider
call, but users must also avoid entering other personal, account, or medical information.
Google's Gemini API terms require paid service when making API clients available to users
in the EEA, Switzerland, or UK. See Google's [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)
and [Additional Terms](https://ai.google.dev/gemini-api/terms). The assistant is not a
clinical tool and must not be used for individual eligibility or transfusion decisions.

## Connect the deployed origins

After Vercel has a production URL:

1. Set Render `CORS_ALLOWED_ORIGINS` to that exact origin and ensure
   `DJANGO_ALLOWED_HOSTS` contains the Render hostname.
2. In Supabase Auth, set the Site URL and add the exact Vercel callback URL:
   `https://<actual-vercel-domain>/auth/callback`.
3. Confirm `NEXT_PUBLIC_API_BASE_URL` points to the Render API URL above.
4. Redeploy services after environment changes.

Do not use guessed domains or wildcard CORS/redirects.

## Deploy and verify

1. Review the selected GitHub commit and confirm it contains the intended backend and
   frontend. The local branch/commit may differ from the production branch.
2. Configure and deploy the Render service. Confirm the service is live, then request
   `https://blood-donor-registry-pkel.onrender.com/health`; expect HTTP 200 and
   `{"status":"ok"}`. This verifies liveness only. Request `/` as well; expect HTTP 200
   with `{"name":"Blood Donor Registry API","status":"ok","version":"1.0"}`. The trailing-slash
   form `/health/` is also accepted.
3. Configure and deploy the Vercel project. Confirm its deployment status is Ready and
   record its actual production domain.
4. Apply exact origins and Supabase redirect settings as described above.
5. Apply the registration workflow prerequisites above, then provision or review accounts using
   `/register` and the administrator workflow in [`REGISTRATION_WORKFLOW.md`](REGISTRATION_WORKFLOW.md).
   Existing bootstrap users can still be assigned with [`SUPABASE_SETUP.md`](SUPABASE_SETUP.md).
   Donor registration remains a separate authenticated API workflow.
6. With approved test accounts and non-sensitive test records, verify login, self-registration,
   admin approval/role assignment/activation, status errors, notification delivery, donor
   registration, logout, password recovery/callback, role-protected routes, API authorization,
   CORS, donor/hospital/request workflows, database reads/writes, and rejection of unauthorized
   requests. Record outcomes; do not infer database health from `/health`.

## Rollback and troubleshooting

- For an application regression, use the hosting dashboard to restore the previous known
  good Render deployment and Vercel deployment. Confirm that both sides use compatible
  API settings after rollback.
- A code rollback does not reverse database migrations. Handle database rollback only
  through a separately reviewed, backed-up migration plan. For registration workflow changes,
  follow [`REGISTRATION_WORKFLOW.md`](REGISTRATION_WORKFLOW.md#11-rollback-considerations): stop
  the outbox worker, preserve profile and audit data, and remove `0011` objects only in reverse
  dependency order.
- Render `400` responses can indicate a missing hostname in `DJANGO_ALLOWED_HOSTS`.
  Browser CORS failures require the exact Vercel origin in Render's
  `CORS_ALLOWED_ORIGINS`.
- Login/callback problems require checking the public Supabase URL/key, JWT issuer and
  audience settings, and the exact Auth redirect allowlist.
- A failed build should be diagnosed from the platform build log and reproduced locally
  with `python manage.py check`, `python manage.py check --deploy`, `npm run typecheck`,
  `npm run lint`, and `npm run build`.

## Current verification boundary

Repository checks do not establish the state of Render, Vercel, or hosted Supabase. Before
claiming production readiness, capture the actual production URLs, deployment commit IDs,
health and API results, auth flow results, and database/RLS verification evidence. Hosted
`0011` grant verification has **not** been performed from this workspace; it remains an operator
action. The earlier production `/api/auth/me/` 401 also remains unresolved and requires Render logs
with `jwt_failure_category`. Do not weaken JWT verification to hide it.
