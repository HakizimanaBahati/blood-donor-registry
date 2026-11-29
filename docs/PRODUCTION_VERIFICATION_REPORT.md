# Production verification report

**Report date:** 2026-11-29

**Repository:** `HakizimanaBahati/blood-donor-registry`

**Branch:** `main`

**Commit inspected:** `f1e0f8136121790dfef6f844652f3114687c9b31` (`f1e0f81`)

**Backend under test:** `https://blood-donor-registry-pkel.onrender.com`

**Verdict:** **FAIL** for full production availability. Repository preparation is **PASS WITH CONDITIONS**; live services are not ready for public access.

This report separates what was actually executed and observed from what could not be verified
without Render, Vercel, or Supabase dashboard access.

---

## Status definitions

| Label | Meaning |
|---|---|
| **Verified** | Confirmed by local execution or live HTTP evidence in this task |
| **Failed** | Live behavior contradicts the required behavior |
| **Not verified** | No authorized access or evidence was available |
| **Requires manual dashboard configuration** | Repository changes cannot complete the item |

---

## 1. Git and source state

| Check | Status | Evidence |
|---|---|---|
| `git fetch origin main` completed | Verified | Local fetch succeeded |
| Branch is `main` | Verified | `git branch --show-current` → `main` |
| HEAD is `f1e0f81` | Verified | `f1e0f8136121790dfef6f844652f3114687c9b31` |
| `origin/main` is `f1e0f81` | Verified | `f1e0f81 fix(i18n): correct locale negotiation and translations` |
| Fix commit `b8e16bf` is in `origin/main` | Verified | `git merge-base --is-ancestor b8e16bf origin/main` succeeded |
| Working tree clean at inspection start | Verified | `git status --short` produced no output |
| Root route source exists | Verified | `backend/config/urls.py`: `path("", ApiRootView.as_view(), name="api-root")` |
| `/health` and `/health/` source routes exist | Verified | `backend/config/urls.py` has both paths |
| Root JSON source is correct | Verified | `backend/config/root.py` returns `{"name":"Blood Donor Registry API","status":"ok","version":"1.0"}` |

No commit, push, deployment trigger, or dashboard change was made during this task.

---

## 2. Live backend HTTP checks

Observed at approximately `Sun, 29 Nov 2026 17:50 UTC`.

| Check | Status | Evidence |
|---|---|---|
| `GET /` | **Failed** | `HTTP 404`, HTML `Not Found`, `content-type: text/html`, `cf-cache-status: DYNAMIC`, `x-render-origin-server: gunicorn` |
| `GET /health` | **Verified** | `HTTP 200`, body `{"status":"ok"}` |
| `GET /health/` | **Failed** | `HTTP 404`, HTML `Not Found`, `cf-cache-status: DYNAMIC`, `x-render-origin-server: gunicorn` |
| `GET /api/donors/` unauthenticated | **Verified** | `HTTP 401`, body `{"error":{"code":"authentication_failed","message":"Authentication is required or the supplied token is invalid.","details":null}}`, `www-authenticate: Bearer` |
| `GET /api/auth/me/` | **Verified** | `HTTP 401` JSON auth error; route present |
| `GET /api/hospitals/` | **Verified** | `HTTP 401` JSON auth error; route present |
| `GET /api/requests/` | **Verified** | `HTTP 401` JSON auth error; route present |
| `GET /api/analytics/summary/` | **Verified** | `HTTP 401` JSON auth error; route present |
| `GET /api/analytics/donors-per-blood-type/` | **Verified** | `HTTP 401` JSON auth error; route present |

The 404 responses came from `gunicorn` and were marked `cf-cache-status: DYNAMIC`, so they are
not stale CDN cache artifacts. The live backend is behaving like a pre-`b8e16bf` revision.

Protected routes remain protected. Authentication was not bypassed or disabled.

---

## 3. Deployment status and logs

| Check | Status | Evidence |
|---|---|---|
| Render deployed revision | **Not verified** | `GET https://api.render.com/v1/services?name=blood-donor-registry-pkel` → `HTTP 401 {"message":"Unauthorized"}` |
| Render CLI/API key available | **Not verified** | No Render CLI and no Render API key in environment |
| GitHub deployment records | **Not verified** | `gh api repos/.../deployments` returned no records |
| Repository webhooks | **Not verified** | No webhooks found |
| Commit status contexts | **Verified** | `b8e16bf` and `f1e0f81` show Vercel failure and Supabase Preview failure; no Render status |
| Render startup logs | **Not verified** | Cannot access Render logs without dashboard/API credentials |
| Render platform health | **Verified** | `https://status.render.com/api/v2/status.json` → `HTTP 200`, `"All Systems Operational"` |

Render platform status is healthy, so the live failure is not explained by a platform-wide outage.

---

## 4. Live Vercel frontend checks

| Check | Status | Evidence |
|---|---|---|
| Branch URL loads app | **Failed** | `HTTP 302` to `https://vercel.com/sso-api?...`; followed page title `Login - Vercel`; `Protected Deployment: True`; app marker absent |
| Second URL loads app | **Failed** | `HTTP 302` to Vercel SSO; login page; `Protected Deployment: True`; app marker absent |
| Second URL deployment type | **Not verified** | Hashed `vercel.app` hostname is preview/immutable-style; exact type requires Vercel dashboard |
| Stable production domain | **Not verified** | No stable production domain was supplied or observed |
| Frontend production association with `main` | **Requires manual dashboard configuration** | Vercel commit status exists, but project/repo/branch settings require dashboard verification |
| Browser API calls to Render | **Failed / blocked** | CORS preflight responses lack `access-control-allow-origin` (see below) |

Neither supplied URL currently proves public frontend availability.

---

## 5. CORS checks

Preflight requests from both supplied Vercel origins to
`https://blood-donor-registry-pkel.onrender.com/api/donors/` returned:

```text
HTTP/1.1 200 OK
vary: origin
vary: Accept-Encoding
```

No `access-control-allow-origin` header was present for either origin.

| Check | Status |
|---|---|
| CORS preflight responds | Verified |
| CORS allows Vercel origins | **Failed** |
| Access-Control-Allow-Credentials unnecessary for bearer API | Verified from source |

---

## 6. Supabase verification boundary

| Check | Status | Notes |
|---|---|---|
| Frontend production config rejects missing/local/service-role values | Verified | `frontend/lib/supabase-config.ts` and its tests |
| Backend JWT verification requires exp/sub/iat, verifies signature, audience, issuer, UUID subject | Verified | `backend/authentication/jwt.py` and test suite |
| Backend database role/RLS flow design exists in source | Verified | `backend/authentication/middleware.py`, `supabase/migrations/0005_rls.sql` |
| Hosted project URL/key association | **Requires manual dashboard configuration** | Public URL is supplied; browser-safe key must be set in Vercel |
| Hosted RLS enabled and policies applied | **Not verified** | Requires Supabase dashboard/read-only SQL |
| Hosted migration ledger `0001`–`0010` | **Not verified** | Django migrations do not own domain tables |
| Hosted DB role is non-superuser and non-`BYPASSRLS` | **Not verified** | Critical RLS requirement |
| JWKS endpoint reachability from Render | **Not verified** | Outside local execution boundary |
| Redirect URLs / Site URL | **Requires manual dashboard configuration** | Exact values are in `PRODUCTION_DEPLOYMENT_GUIDE.md` |
| Authenticated Supabase login/logout/password reset | **Not verified** | No authorized production credentials were used |

No production database records were read, modified, or deleted.

---

## 7. Local test results actually executed

### Backend

| Command | Result |
|---|---|
| `.venv\Scripts\python.exe manage.py test --noinput --verbosity 1` | `Ran 159 tests`, `OK`, `System check identified no issues (0 silenced).` |
| Production-like `manage.py check --deploy` | Completed with **5 warnings, 0 errors** |

Deploy-check warnings:

- `security.W002` — no `XFrameOptionsMiddleware`
- `security.W003` — no `CsrfViewMiddleware`
- `security.W004` — HSTS not configured
- `security.W008` — `SECURE_SSL_REDIRECT` not enabled at Django layer
- `security.W009` — short check-only dummy `DJANGO_SECRET_KEY`

W002/W003/W004/W008 are documented deliberate choices for a bearer-token JSON API behind
HTTPS-terminating platforms. W009 is a test-input artifact, not the Render key.

### Frontend

| Command | Result |
|---|---|
| `npm test -- --run` | `Test Files 12 passed (12)`, `Tests 63 passed (63)` |
| `npm run typecheck` | Exit `0` |
| `npm run lint` | Exit `0` |
| `npm run build` with production-like `NEXT_PUBLIC_API_BASE_URL` | Next.js 16.4.6 compiled successfully; TypeScript finished; `15/15` pages generated |

The production build used:

```text
NEXT_PUBLIC_API_BASE_URL=https://blood-donor-registry-pkel.onrender.com
NEXT_PUBLIC_ALLOW_DEV_LOGIN=false
```

Supabase public values were read from the existing gitignored local `.env.local`; no secret values
are reproduced here. Multilingual behavior is covered by the full frontend and backend suites.

---

## 8. Repository changes made in this task

| File | Reason |
|---|---|
| `frontend/lib/api.ts` | Fail fast in production on missing/insecure/local API base URL; keep local dev fallback |
| `frontend/__tests__/api.test.ts` | Cover production API URL validation and preserve local fallback behavior |
| `backend/config/settings.py` | Validate production hosts/CORS/DB TLS/Supabase URL; skip `.env` when `DJANGO_DEBUG=false` |
| `backend/config/tests/test_settings.py` | Update production fixtures and add validation regression tests |
| `backend/config/test_runner.py` | Refuse tests unless `TEST_DATABASE_URL` is a loopback database |
| `backend/authentication/tests/test_dev_login_guard.py` | Assert dev login returns 403 when `DEBUG=False` |
| `backend/.env.example` | Add safe production template and mark local/test values clearly |
| `frontend/.env.example` | Add safe Vercel production template and disable demo-login default |
| `docs/PRODUCTION_DEPLOYMENT_GUIDE.md` | New production runbook with exact dashboard settings and verification steps |
| `docs/PRODUCTION_VERIFICATION_REPORT.md` | This evidence-based verification report |

No `.env` file, secret, production database record, or dashboard setting was changed.

An unrelated `.kilo/` untracked directory was present in the working tree and was not touched.

---

## 9. Acceptance criteria mapping

| Criterion | Status |
|---|---|
| Frontend accessible through stable Vercel production domain | **Failed / requires manual dashboard configuration** |
| Backend accessible through Render | Partially verified; `/health` works, `/` and `/health/` fail |
| Supabase auth and database integration work | **Not verified** with production credentials |
| No accidental localhost dependency in production | Repository hardened; deployed frontend still needs verified env and rebuild |
| CORS configured correctly | **Failed** on live backend; exact origins must be set in Render |
| CSRF configured correctly | Acceptable for bearer-token API; document manual decision |
| Authentication and authorization enforced | Verified for unauthenticated requests; authenticated workflows not verified |
| Donor registration / blood requests / dashboards work | **Not verified** with authorized credentials |
| English, Kinyarwanda, French work | Local suites pass; live UI not accessible |
| Root and health endpoints return expected responses | `/health` passes; `/` and `/health/` fail |
| Frontend production build passes | Verified |
| Backend tests pass | Verified |
| No production secrets exposed | Verified in repository; dashboard storage not inspected |

---

## 10. Overall assessment

**FAIL** for complete online production access.

The repository is materially more production-safe than before this task, all local checks pass, and
the source fix from `b8e16bf` is present in GitHub. However:

1. Both Vercel URLs redirect to a Vercel login/protected-deployment page.
2. The live Render backend still returns `404` for `/` and `/health/`.
3. CORS preflight does not allow either supplied Vercel origin.
4. Render deployed revision and logs could not be verified.
5. Supabase hosted configuration and authenticated workflows could not be verified.

Production availability must not be claimed until these blockers are resolved and re-tested with
live HTTP evidence.
