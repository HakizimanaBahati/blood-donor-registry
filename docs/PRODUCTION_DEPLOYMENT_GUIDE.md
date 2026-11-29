# Production deployment guide

This is the repository-side runbook for making Blood Donor Registry available online without
the owner's computer. It covers the intended deployment only:

```text
Browser ── HTTPS ──> Vercel (Next.js) ── HTTPS ──> Render (Django REST API) ──> Supabase PostgreSQL
                          └────────────────────────> Supabase Auth
```

A successful local build or a pushed GitHub commit is **not** proof that production works.
Every live claim must be backed by an HTTP response or a dashboard-observed deployment state.

This guide was prepared without changing Render, Vercel, or Supabase dashboards. Items that
require dashboard access are marked explicitly.

---

## 1. Confirmed public service identifiers

| Item | Value |
|---|---|
| GitHub repository | `HakizimanaBahati/blood-donor-registry` |
| Branch | `main` |
| Latest expected commit | `f1e0f81` |
| Root/health fix | `b8e16bf` |
| Render backend | `https://blood-donor-registry-pkel.onrender.com` |
| Vercel branch URL | `https://blood-donor-registry-git-main-bahati7pro-8082s-projects.vercel.app` |
| Vercel second URL | `https://blood-donor-registry-md0c4rfdm-bahati7pro-8082s-projects.vercel.app` |
| Supabase project URL | `https://qfqfyadsgmmyfcfoaozq.supabase.co` |
| Stable production domain | **Not configured/confirmed** — choose one before go-live |

The two Vercel URLs were observed redirecting to Vercel SSO/login, so they are not currently
public app origins. The `git-main` hostname is the main-branch deployment URL; the hashed
hostname is an immutable/preview-style deployment URL. Assign and verify one stable
production domain in Vercel before finalizing Supabase redirects and CORS.

---

## 2. Repository-side preparation included in this branch

The following production fail-safes are implemented in the repository:

- `frontend/lib/api.ts` now requires `NEXT_PUBLIC_API_BASE_URL` in production, requires HTTPS,
  and rejects loopback/placeholder URLs. Local development still uses
  `http://127.0.0.1:8000` when `NODE_ENV` is not `production`.
- `backend/config/settings.py` now rejects production startup when:
  - `DJANGO_ALLOWED_HOSTS` is missing, a wildcard, or local;
  - `CORS_ALLOWED_ORIGINS` is missing, a wildcard, HTTP, or local;
  - `DATABASE_URL` is missing, local, or lacks `sslmode=require`/`verify-ca`/`verify-full`;
  - `TEST_DATABASE_URL` is set in production;
  - `SUPABASE_URL` is missing, non-HTTPS, local, or the example placeholder.
- An explicit `DJANGO_DEBUG=false` in the deployment environment skips local `.env` loading,
  so a local file cannot silently supply production values.
- `backend/config/test_runner.py` refuses to run tests unless `TEST_DATABASE_URL` points to a
  loopback database, preventing accidental tests against hosted data.
- The development-login guard is covered by a regression test that asserts HTTP 403 when
  `DEBUG=False`.
- `backend/.env.example` and `frontend/.env.example` contain safe placeholders plus production
  templates. No secret values are included.

---

## 3. Render: Django REST API

### 3.1 Service settings to verify in the Render dashboard

| Setting | Required value |
|---|---|
| Repository | `HakizimanaBahati/blood-donor-registry` |
| Branch | `main` |
| Root Directory | `backend` |
| Runtime | Python 3 |
| Python version | `3.14.10` (`PYTHON_VERSION`) |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `gunicorn config.wsgi:application --bind 0.0.0.0:$PORT` |
| WSGI application | `config.wsgi:application` |
| Health Check Path | `/health` |

The exact deployed commit and build revision must be confirmed in the Render dashboard. GitHub
does not currently expose Render deployment records for this repository.

### 3.2 Render environment variables

Set these in Render's secret/environment store. Do not put them in Git.

| Variable | Value |
|---|---|
| `DJANGO_DEBUG` | `false` |
| `DJANGO_SECRET_KEY` | Generate a unique strong value; do not reuse the local value |
| `DJANGO_ALLOWED_HOSTS` | `blood-donor-registry-pkel.onrender.com` |
| `DATABASE_URL` | `postgresql://<API_ROLE>:<DB_PASSWORD>@<SUPABASE_POOLER_HOST>:5432/postgres?sslmode=require` |
| `CORS_ALLOWED_ORIGINS` | See exact origins below |
| `CSRF_TRUSTED_ORIGINS` | Leave blank; this API uses bearer tokens, not cookie CSRF |
| `SUPABASE_URL` | `https://qfqfyadsgmmyfcfoaozq.supabase.co` |
| `SUPABASE_JWT_AUDIENCE` | `authenticated` |
| `SUPABASE_JWKS_URL` | Leave blank to derive from `SUPABASE_URL` (recommended) |
| `SUPABASE_JWT_ISSUER` | Leave blank to derive from `SUPABASE_URL` |
| `SUPABASE_JWT_SECRET` | Only set if the project definitively uses HS256 |

Never set `TEST_DATABASE_URL` on Render. Never add a Supabase service-role/secret key.

Exact CORS origins:

```text
https://blood-donor-registry-git-main-bahati7pro-8082s-projects.vercel.app
https://blood-donor-registry-md0c4rfdm-bahati7pro-8082s-projects.vercel.app
https://<STABLE-PRODUCTION-DOMAIN>
```

Include only origins that are actually used by the deployed app. Do not use `*`.

### 3.3 Database and migrations

- Domain tables are owned by `supabase/migrations/`, not Django migrations. Django migrations do
  not create the donor/request/hospital/profile tables.
- Verify that migrations `0001`–`0010` are applied in the target Supabase project before go-live.
- Do not run `supabase/seed.sql` against production.
- The API login role must be non-superuser, must not have `BYPASSRLS`, and must be able to
  `SET ROLE authenticated` for the request-scoped RLS flow.
- Prefer Supabase session pooling on port `5432` or a direct connection. The shared transaction
  pooler on `6543` requires `prepare_threshold=None`, which this project does not currently set.
- Use `sslmode=require` at minimum; `verify-full` with the Supabase CA is stronger.

---

## 4. Vercel: Next.js frontend

### 4.1 Project settings to verify in the Vercel dashboard

| Setting | Required value |
|---|---|
| Repository | `HakizimanaBahati/blood-donor-registry` |
| Production branch | `main` |
| Root Directory | `frontend` |
| Framework Preset | Next.js |
| Install Command | `npm install` |
| Build Command | `npm run build` |
| Output Directory | Next.js default |
| Node.js Version | `22.x` |
| Deployment Protection | Disabled for the public production deployment |

Confirm the project is connected to the correct GitHub repository and `main` branch. Assign a
stable production domain; do not rely on the two generated `.vercel.app` URLs for public launch.

### 4.2 Vercel Production environment variables

`NEXT_PUBLIC_*` values are inlined into the browser bundle at build time. After changing any of
them, rebuild/redeploy the frontend.

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | `https://blood-donor-registry-pkel.onrender.com` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://qfqfyadsgmmyfcfoaozq.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase public publishable/anon key only |
| `NEXT_PUBLIC_ALLOW_DEV_LOGIN` | `false` or unset |

Never add `DJANGO_SECRET_KEY`, `DATABASE_URL`, `SUPABASE_JWT_SECRET`, a Supabase service-role
key, or any `sb_secret_...` value to Vercel or any `NEXT_PUBLIC_*` variable.

---

## 5. Supabase: Auth, redirects, JWT, and RLS

### 5.1 Auth URLs to configure manually

In Supabase Authentication → URL Configuration:

```text
Site URL:
https://<STABLE-PRODUCTION-DOMAIN>

Redirect URLs:
https://blood-donor-registry-git-main-bahati7pro-8082s-projects.vercel.app/auth/callback
https://blood-donor-registry-md0c4rfdm-bahati7pro-8082s-projects.vercel.app/auth/callback
https://<STABLE-PRODUCTION-DOMAIN>/auth/callback
```

`/auth/reset-password` is an internal navigation target after the callback exchange; it is not
the `redirectTo` sent to Supabase. Add it to the allowlist only if an email template is changed
to link there directly.

Preview deployments generate different origins. Either add their exact `/auth/callback` URLs
temporarily, or accept that password recovery only works on the configured production origins.

### 5.2 JWT validation

The backend verifies Supabase access tokens directly:

- Algorithms: RS256/ES256 via JWKS, or HS256 only when explicitly configured.
- Audience: `authenticated`.
- Issuer derived from `SUPABASE_URL` as `<SUPABASE_URL>/auth/v1`.
- JWKS derived from `SUPABASE_URL` as
  `<SUPABASE_URL>/auth/v1/.well-known/jwks.json`.

Confirm Render can reach the JWKS endpoint. Do not place a service-role key in either service.

### 5.3 RLS and authorization

Local SQL files define RLS and policies for `donors`, `hospitals`, `profiles`, and `requests`.
The backend sets request-scoped JWT claims and `SET LOCAL ROLE authenticated`; profile roles
remain authoritative for admin/hospital access.

Hosted RLS enablement, policy state, grants, role attributes, and migration drift are **not
verified by repository inspection**. Check them in the Supabase dashboard or with an authorized
read-only query before go-live. Do not disable RLS.

---

## 6. Frontend/backend communication

- The browser calls the Render API directly from the Vercel origin.
- `NEXT_PUBLIC_API_BASE_URL` must be HTTPS and contain no trailing slash.
- Every API request sends `Accept: application/json` and `Accept-Language`.
- Bearer tokens are sent in the `Authorization` header. There is no cookie/session bridge.
- Render CORS must allow the exact Vercel origin; `CORS_ALLOW_CREDENTIALS` remains `False`.
- If a browser console reports CORS failure, fix the exact Render `CORS_ALLOWED_ORIGINS` value;
  do not weaken CORS to `*`.

---

## 7. Deploying future commits

1. Run local checks:
   - Backend: `python manage.py check`, `python manage.py check --deploy`, `python manage.py test`.
   - Frontend: `npm run typecheck`, `npm run lint`, `npm test -- --run`, `npm run build`.
2. Review and merge only reviewed commits to `main`.
3. Let Render build/deploy the backend; confirm the deployed revision in the Render dashboard.
4. Let Vercel build/deploy the frontend; confirm the production domain is Ready.
5. If any `NEXT_PUBLIC_*` or Render environment variable changed, force a rebuild/redeploy.
6. Run the verification checklist below. Do not infer success from a green build alone.

---

## 8. Post-deployment verification checklist

Run these from a machine with network access:

```bash
curl -i https://blood-donor-registry-pkel.onrender.com/
curl -i https://blood-donor-registry-pkel.onrender.com/health
curl -i https://blood-donor-registry-pkel.onrender.com/health/
curl -i https://blood-donor-registry-pkel.onrender.com/api/donors/
```

Expected:

| Check | Expected |
|---|---|
| `/` | `200` and `{"name":"Blood Donor Registry API","status":"ok","version":"1.0"}` |
| `/health` | `200` and `{"status":"ok"}` |
| `/health/` | `200` and `{"status":"ok"}` |
| `/api/donors/` unauthenticated | `401` JSON error with `WWW-Authenticate: Bearer` |

CORS preflight example:

```bash
curl -i -X OPTIONS \
  -H 'Origin: https://<STABLE-PRODUCTION-DOMAIN>' \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: authorization,content-type,accept-language' \
  https://blood-donor-registry-pkel.onrender.com/api/donors/
```

Confirm the response includes `access-control-allow-origin` for that exact origin.

Frontend checks:

- Open the stable production domain over HTTPS.
- Confirm no Vercel login/protection page and no blank page/build error.
- Log in with an authorized test account, then verify dashboard, donor registration, blood
  requests, hospital views, analytics, language switching, logout, and password recovery callback.
- Do not claim authenticated workflows work without actually testing them with authorized credentials.

---

## 9. Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| Backend `/health` returns 400 | Render host missing from `DJANGO_ALLOWED_HOSTS` | Set exact Render hostname without scheme |
| Browser API calls blocked by CORS | Vercel origin missing from Render CORS | Add exact HTTPS origin; rebuild backend if env changed |
| Frontend calls `127.0.0.1` | `NEXT_PUBLIC_API_BASE_URL` missing at build time | Set it in Vercel Production and rebuild |
| Vercel page asks for SSO login | Deployment Protection enabled | Disable protection for production or use an allowed Vercel account |
| Password reset link rejected | Supabase redirect allowlist missing exact `/auth/callback` origin | Add exact URL and resend test email |
| JWT 401 after login | Wrong issuer/audience/JWKS key or expired token | Verify Supabase JWT settings and Render env |
| Authenticated DB requests 500 | DB role cannot `SET ROLE authenticated` | Fix role membership/grants with reviewed operator SQL |
| Unauthorized users can read donor data | RLS/policy drift or bypass role | Treat as critical; verify RLS and role attributes immediately |
| Build fails on Supabase config | Missing/invalid public Supabase env at build time | Set both public values in Vercel and rebuild |
| Frontend shows stale API URL | `NEXT_PUBLIC_*` baked into old build | Redeploy after changing Vercel env |

---

## 10. Known deploy-check warnings

`manage.py check --deploy` currently reports warnings, not errors:

- `W002` / `W003`: no X-Frame-Options or CSRF middleware. This is a bearer-token JSON API with
  no browser cookie session; do not add CSRF middleware unless a cookie flow is introduced.
- `W004` / `W008`: HSTS and Django-level SSL redirect are intentionally deferred to the HTTPS
  edge. Confirm Render/Vercel HTTPS behavior before enabling them at Django level.
- `W009`: the key used during the local check was a short placeholder. Render must use a unique
  strong `DJANGO_SECRET_KEY`.

These warnings are documented rather than silently changed because the associated mitigations
could alter established application behavior or require platform-level confirmation.
