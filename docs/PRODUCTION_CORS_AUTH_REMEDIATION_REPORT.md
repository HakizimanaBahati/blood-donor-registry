# Production CORS and Authentication Connectivity Remediation Report

**Date:** 2026-11-30

**Repository:** `HakizimanaBahati/blood-donor-registry`

**Local HEAD / `origin/main` before these changes:** `6773c21eb475a0b3e992aedd28d9c2756b3da060` (`fix(deploy): harden production configuration`)

**Deployment state:** These changes are committed to source control but **not deployed**. No deploy, dashboard edit, migration, or production data change was performed.

## 1. Executive diagnosis

### Root cause of the production CORS failure — FAIL / MANUAL ACTION REQUIRED

The Django source configuration is correct, but the deployed Render service is not returning CORS headers for the Vercel origins. Live preflight responses from Render returned `HTTP 200` with `vary: origin` but **no `Access-Control-Allow-Origin`** for either:

- `https://blood-donor-registry-wheat.vercel.app`
- `https://blood-donor-registry-dfy4f609e-bahati7pro-8082s-projects.vercel.app`

The same preflight from `http://localhost:3000` returned the expected `Access-Control-Allow-Origin`, methods, and headers. This proves the Django CORS layer works when the origin is configured. It also shows why `OPTIONS 200` is not sufficient evidence: `django-cors-headers` short-circuits preflight with `200` before checking the origin, then adds `Access-Control-Allow-Origin` only for allowlisted origins.

The precise cause is therefore a **missing or stale `CORS_ALLOWED_ORIGINS` value on Render**. The canonical value must be set manually:

```text
CORS_ALLOWED_ORIGINS=https://blood-donor-registry-wheat.vercel.app
```

The deployment-specific hashed Vercel URL was observed, but it is **not automatically approved** as a permanent production origin.

### Secondary genuine frontend defect — fixed

The login page unconditionally set `login.signInFailed` (“Check your email and password”) whenever `signInWithPassword()` returned `null`. That also happens when Supabase login succeeds but the following `/api/auth/me/` fetch fails because of CORS/network/backend problems. As a result, a connectivity failure was presented as an invalid-credentials error.

The UI now keeps the provider’s specific error visible instead of overwriting it with the credential hint. This is a UI correctness fix; it is **not** a CORS configuration fix and does not weaken authentication.

### Vercel build blocker from the prior investigation — MANUAL ACTION REQUIRED

The failed Vercel deployment `dpl_2JqHGbtoXpYALQ14R15G5B6B7eWU` for commit `6773c21` failed while prerendering `/_not-found` because the Production environment lacked a public Supabase key. The root layout evaluates `AuthProvider` → `lib/api.ts` / `lib/supabase.ts` at module load during prerender. Add one of `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel Production and rebuild.

## 2. Status summary

| Area | Status | Evidence |
|---|---|---|
| CORS source/middleware configuration | PASS | `corsheaders` installed and first in `MIDDLEWARE`; explicit HTTPS allowlist parsing; no wildcard; production validation; local preflight passes. |
| Live Render CORS for canonical origin | FAIL | `OPTIONS /api/auth/me/` → `200`, `vary: origin`, no `Access-Control-Allow-Origin`. |
| Live Render CORS for hashed Vercel origin | FAIL | Same missing response header; origin also not permanently approved. |
| Local preflight with canonical origin | PASS | Local Django emitted the canonical origin, methods, headers, and `vary: origin`. |
| Authorization header / methods | PASS | Local preflight allows `authorization`, `accept`, `accept-language`, `content-type`; methods include `GET`, `OPTIONS`, `POST`, `PUT`, `PATCH`, `DELETE`. |
| Preflight without JWT | PASS | New backend test confirms `OPTIONS` succeeds without an authenticated user. |
| Authenticated GET reaches Django after allowed preflight | PASS locally / NOT VERIFIED live | Local unauthenticated GET is CORS-allowed and correctly returns `401`; live authenticated GET needs valid production token and corrected Render config. |
| ES256 JWT verification implementation | PASS | JWKS + algorithm allowlist + signature/issuer/audience/expiry/sub/iat checks; no unsigned or arbitrary algorithms; no HS256 secret needed for this ES256 project. |
| Existing admin/hospital authorization | PASS | Existing and targeted backend tests pass; role comes from the profile table, not user-supplied claims. |
| Frontend bearer-token sending | PASS | Existing `api.test.ts` verifies `Authorization: Bearer <JWT>`; `AuthProvider` passes the returned access token to `/api/auth/me/`. |
| Frontend error distinction | PASS after fix | New tests show CORS/network errors are shown as connectivity errors and Supabase credential errors separately; no token in UI/logs. |
| Backend checks/tests | PASS | `manage.py check` clean; final suite 165 tests OK. |
| Frontend tests/typecheck/lint | PASS | 13 files / 66 tests; `tsc --noEmit`; `eslint .` clean. |
| Frontend production build | PASS with required env | `next build` succeeded when `NEXT_PUBLIC_API_BASE_URL` was explicitly supplied; `/_not-found` generated successfully. |
| Live Supabase login → frontend token → dashboard routing | NOT VERIFIED | Requires browser access, valid credentials, corrected hosting config, and a new deployment. |
| Render/Vercel dashboard values and deployed revision | NOT VERIFIED | No dashboard/API access was used or permitted. |
| Production RLS / least-privilege DB role | NOT VERIFIED | No production database changes or checks were performed. |

## 3. Root cause analysis in detail

### 3.1 Actual request path

1. `frontend/app/login/page.tsx` calls `useAuth().signInWithPassword(email, password)`.
2. `frontend/components/AuthProvider.tsx` calls `supabase.auth.signInWithPassword(...)`.
3. On success it reads `data.session.access_token` and calls `refresh(accessToken)`.
4. `refresh()` calls `fetchProfile(token)` from `frontend/services/auth.ts`.
5. `fetchProfile()` calls `apiRequest("/api/auth/me/", { token })` in `frontend/lib/api.ts`.
6. `apiRequest()` sets:
   - `Accept: application/json`
   - `Accept-Language: <locale>`
   - `Authorization: Bearer <JWT>` when a token is present
   - `Content-Type: application/json` for JSON bodies
7. The browser sends `OPTIONS /api/auth/me/` first because `Authorization` is not a CORS-safelisted request header.
8. Django `corsheaders.middleware.CorsMiddleware` handles the preflight before authentication middleware and DRF.
9. `authentication.middleware.SupabaseClaimsMiddleware` verifies the token and sets transaction-local Supabase claims for RLS.
10. DRF `SupabaseJWTAuthentication` verifies the Bearer token and resolves the local `AppUser`; `MeView` returns `id`, `full_name`, `role`, and `hospital_id`.
11. `postLoginPath(nextPath, profile.role)` routes the user to the admin or hospital dashboard.

### 3.2 Why the live `OPTIONS 200` result is a failure

Live evidence from `https://blood-donor-registry-pkel.onrender.com/api/auth/me/`:

| Origin | Status | `Access-Control-Allow-Origin` | Other CORS headers |
|---|---:|---|---|
| `https://blood-donor-registry-wheat.vercel.app` | 200 | **absent** | none relevant; `vary: origin` only |
| `https://blood-donor-registry-dfy4f609e-bahati7pro-8082s-projects.vercel.app` | 200 | **absent** | none relevant; `vary: origin` only |
| `http://localhost:3000` | 200 | `http://localhost:3000` | methods and headers present |

This matches a deployment where `CORS_ALLOWED_ORIGINS` still contains only localhost or a stale value. It does **not** match a source-code middleware-order bug.

### 3.3 Another possible blocker: Vercel public key

The failed deployment for `6773c21` was attached to current `main`; there was no commit mismatch. GitHub showed `Vercel = failure`, deployment `dpl_2JqHGbtoXpYALQ14R15G5B6B7eWU`. The Supabase Preview check also failed with `Remote migration versions not found in local migrations directory`; that is separate from this CORS fix and remains unresolved.

## 4. Files inspected

### Backend

- `backend/config/settings.py`
- `backend/config/urls.py`
- `backend/config/wsgi.py`
- `backend/config/test_runner.py`
- `backend/config/tests/test_settings.py`
- `backend/config/tests/test_root_endpoints.py`
- `backend/authentication/jwt.py`
- `backend/authentication/authentication.py`
- `backend/authentication/middleware.py`
- `backend/authentication/permissions.py`
- `backend/authentication/services.py`
- `backend/authentication/views.py`
- `backend/authentication/urls.py`
- `backend/authentication/tests/test_auth.py`
- `backend/common/test_helpers.py`
- `backend/requirements.txt`
- `backend/.env.example`

### Frontend

- `frontend/lib/api.ts`
- `frontend/lib/supabase.ts`
- `frontend/lib/supabase-config.ts`
- `frontend/lib/i18n/index.ts`, `en.ts`, `fr.ts`, `rw.ts`, `locales.ts`
- `frontend/services/auth.ts`
- `frontend/components/AuthProvider.tsx`
- `frontend/components/I18nProvider.tsx`
- `frontend/components/ProtectedRoute.tsx`
- `frontend/app/layout.tsx`
- `frontend/app/login/page.tsx`
- `frontend/app/auth/callback/page.tsx`
- `frontend/app/auth/reset-password/page.tsx`
- `frontend/app/admin/dashboard/page.tsx`
- `frontend/app/hospital/dashboard/page.tsx`
- `frontend/__tests__/api.test.ts`
- `frontend/__tests__/api-locale.test.ts`
- `frontend/__tests__/auth-provider.test.tsx`
- `frontend/__tests__/i18n-pages.test.tsx`
- `frontend/__tests__/password-recovery.test.tsx`
- `frontend/__tests__/supabase-config.test.ts`
- `frontend/next.config.ts`
- `frontend/vitest.config.mts`
- `frontend/package.json`
- `frontend/.env.example`

### Documentation and repository state

- `docs/DEPLOYMENT.md`
- `docs/PRODUCTION_DEPLOYMENT_GUIDE.md`
- `docs/PRODUCTION_VERIFICATION_REPORT.md`
- Related production readiness, security, and configuration reports under `docs/`
- `git status`, `HEAD`, `origin/main`, GitHub commit status

## 5. Files changed and exact changes

No credentials, secrets, wildcard origins, JWT bypasses, RLS changes, migrations, or production data changes were introduced.

| File | Change |
|---|---|
| `backend/config/settings.py` | Added explicit `CORS_ALLOW_METHODS` and `CORS_ALLOW_HEADERS`. Headers are `accept`, `accept-language`, `authorization`, `content-type`, `user-agent`, `x-csrftoken`, `x-requested-with`; methods mirror the previous django-cors-headers defaults. This makes the `Accept-Language` preflight contract explicit; it does not add wildcard access. |
| `backend/config/tests/test_settings.py` | Added canonical-origin fixture and tests for comma-separated HTTPS origin parsing/stripping and explicit CORS methods/headers. |
| `backend/config/tests/test_cors.py` | **New.** Four regression tests: canonical-origin preflight without JWT, unauthenticated GET with CORS header and `401`, unapproved origin receives no allow-origin, and localhost works when explicitly configured. |
| `frontend/app/login/page.tsx` | Added an effect that clears the generic `login.signInFailed` fallback when the auth provider has a specific error, so backend/CORS/network failures are not mislabeled as bad credentials. |
| `frontend/__tests__/api.test.ts` | Added a test that a failed `fetch` (CORS/network) becomes a connectivity `ApiError` with status `0` and a message that does not mention email/password. |
| `frontend/__tests__/login-error-distinction.test.tsx` | **New.** Two tests: CORS/network profile failure is shown as a connectivity error; Supabase credential failure is shown separately. Both assert no token is displayed or logged. |
| `docs/PRODUCTION_CORS_AUTH_REMEDIATION_REPORT.md` | **New.** This report. |

Untracked `.kilo/` was left untouched and was not committed.

## 6. CORS middleware and configuration verification — PASS

- `django-cors-headers==4.9.0` is pinned in `backend/requirements.txt` and installed.
- `corsheaders` is in `INSTALLED_APPS`.
- `corsheaders.middleware.CorsMiddleware` is the **first** middleware, ahead of `SecurityMiddleware`, `LocaleMiddleware`, `CommonMiddleware`, and `SupabaseClaimsMiddleware`. Therefore preflight and error/redirect responses can receive CORS headers.
- `CORS_ALLOWED_ORIGINS` is parsed from a comma-separated environment value, with whitespace stripped and empty entries dropped.
- Production validation rejects missing origins, wildcards, HTTP origins, and loopback origins.
- `CORS_ALLOW_CREDENTIALS = False`; the frontend uses a Bearer header, not cookies.
- `CSRF_TRUSTED_ORIGINS` remains separate and is not derived from CORS.
- No custom response handler or project middleware was found that strips CORS headers.
- Live localhost preflight proves a reverse proxy is not stripping valid Django CORS headers in general, but the exact Render proxy configuration is **NOT VERIFIED** without dashboard access.

### Local canonical-origin preflight — PASS

With `CORS_ALLOWED_ORIGINS=https://blood-donor-registry-wheat.vercel.app` supplied to the local Django process:

```text
STATUS 200
ALLOW_ORIGIN https://blood-donor-registry-wheat.vercel.app
ALLOW_METHODS DELETE, GET, OPTIONS, PATCH, POST, PUT
ALLOW_HEADERS accept, accept-language, authorization, content-type, user-agent, x-csrftoken, x-requested-with
```

This is **local evidence only**. It does not mean Render is fixed.

## 7. JWT verification findings — PASS

Inspected `backend/authentication/jwt.py`, `authentication.py`, `middleware.py`, `permissions.py`, `services.py`, `views.py`, and existing tests.

- Supported algorithms are `HS256`, `RS256`, and `ES256`; the observed Supabase JWKS uses `ES256`.
- JWKS keys are loaded from `SUPABASE_JWKS_URL`, derived from `SUPABASE_URL` when not explicitly set.
- Verification requires:
  - allowed algorithm
  - valid signature from the JWKS key matching `kid`
  - `exp`
  - `sub` as a UUID
  - `iat`
  - audience `authenticated`
  - issuer `https://qfqfyadsgmmyfcfoaozq.supabase.co/auth/v1`
- Unsigned tokens and unsupported algorithms are rejected.
- Tampered signatures, unknown `kid`, JWKS retrieval failure, wrong issuer/audience, expired tokens, malformed subjects, and missing `sub` are covered by tests.
- No Supabase JWT secret is required for this ES256/JWKS configuration; `SUPABASE_JWT_SECRET` remains a legacy HS256 fallback only.
- User-supplied `role` / `app_metadata.role` claims do not grant privileges; `get_app_user()` resolves the role from the registry profile table and existing `IsAdminUser` / `IsHospitalUser` permissions remain in force.
- Verification failures are logged with redaction and without tokens.

Live JWKS and expected issuer/audience values were observed earlier. A live authenticated GET with a real production Supabase token remains **NOT VERIFIED**.

## 8. Backend verification results

### Commands and outputs

```text
python manage.py check
System check identified no issues (0 silenced).
```

```text
python manage.py test config.tests.test_cors config.tests.test_settings authentication.tests.test_auth
Ran 70 tests in 0.672s
OK
```

```text
python manage.py test
Ran 165 tests in 2.827s
OK
Found 165 test(s).
System check identified no issues (0 silenced).
```

Baseline before changes was 159 passing tests; final is 165 passing tests.

### New backend coverage — PASS

- `OPTIONS` preflight from the canonical production origin returns `Access-Control-Allow-Origin` and does not require a JWT.
- `GET /api/auth/me/` without a token from an allowed origin receives CORS headers and still returns `401`.
- Unapproved origins receive no allow-origin header.
- Localhost works only when explicitly configured.
- Production settings parse comma-separated HTTPS origins with whitespace stripped.
- Production settings explicitly allow the required methods/headers and do not use wildcards.

Existing authentication tests continue to cover missing, malformed, expired, invalid, unsigned, tampered, wrong-issuer/audience, unknown-kid, and forged-role cases.

## 9. Frontend verification results

### Baseline and final

```text
npm test -- --run        # baseline
Test Files  12 passed (12)
Tests       63 passed (63)
```

```text
npm test -- --run        # final
Test Files  13 passed (13)
Tests       66 passed (66)
```

```text
npm run typecheck        # PASS, no output
npm run lint             # PASS, no output
```

### Build

The first local `npm run build` attempt failed during `/_not-found` prerender because the local production API configuration did not satisfy `resolveApiBaseUrl()`:

```text
Error: The Django API base URL is not configured for this production build.
```

Re-running with the required production-equivalent value supplied explicitly:

```text
$env:NEXT_PUBLIC_API_BASE_URL='https://blood-donor-registry-pkel.onrender.com'
npm run build
```

resulted in:

```text
✓ Compiled successfully
✓ Generating static pages using 11 workers (15/15)
○ /_not-found
```

The successful local build used the local public Supabase key already present in `frontend/.env.local`; no key value is recorded in this report. This does **not** prove the Vercel Production environment is configured.

## 10. Manual Render environment changes — MANUAL ACTION REQUIRED

Owner must set the following in the Render dashboard and then restart/redeploy the backend so the new environment value is picked up:

```text
CORS_ALLOWED_ORIGINS=https://blood-donor-registry-wheat.vercel.app
```

Rules:

- Use the exact origin: scheme + host, no trailing slash, no path.
- Do **not** use `*`.
- Do not add the hashed Vercel deployment URL unless the owner explicitly approves it as a production origin. If approved, use a comma-separated exact list, for example:

  ```text
  CORS_ALLOWED_ORIGINS=https://blood-donor-registry-wheat.vercel.app,https://blood-donor-registry-dfy4f609e-bahati7pro-8082s-projects.vercel.app
  ```

- Keep `CORS_ALLOW_CREDENTIALS=False`; it is correct for Bearer-token requests.
- Keep `CSRF_TRUSTED_ORIGINS` separate; do not derive it from CORS.
- Confirm `DJANGO_DEBUG=false`, `DJANGO_SECRET_KEY`, `DATABASE_URL`, `DJANGO_ALLOWED_HOSTS`, and `SUPABASE_URL` remain correct.
- Ensure `TEST_DATABASE_URL` is unset.
- Do not add `SUPABASE_JWT_SECRET` for the current ES256/JWKS configuration unless a separate legacy HS256 migration decision is made.

No Render dashboard setting was changed by this work.

## 11. Remaining Vercel configuration requirements — MANUAL ACTION REQUIRED

Set these in Vercel Project Settings → Environment Variables → Production:

```text
NEXT_PUBLIC_SUPABASE_URL=https://qfqfyadsgmmyfcfoaozq.supabase.co
NEXT_PUBLIC_API_BASE_URL=https://blood-donor-registry-pkel.onrender.com
NEXT_PUBLIC_ALLOW_DEV_LOGIN=false
```

And add **one** public key variable:

```text
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<Supabase publishable key>
```

or, for a legacy project key:

```text
NEXT_PUBLIC_SUPABASE_ANON_KEY=<Supabase anon/public key>
```

If both are present, the publishable key takes precedence.

Never place these in `NEXT_PUBLIC_*`:

- `service_role`
- `sb_secret_...`
- Supabase JWT secret
- database URL
- any server-side secret

After setting variables, trigger a new Vercel build/redeploy because `NEXT_PUBLIC_*` values are inlined at build time. Also confirm the canonical `https://blood-donor-registry-wheat.vercel.app` domain/alias is assigned to the intended Production deployment.

## 12. Live checks still requiring dashboard/browser access — NOT VERIFIED / MANUAL ACTION REQUIRED

After the Render env change and a new Vercel build:

1. Confirm the deployed Render revision includes the source changes in this report.
2. Re-run preflight from the canonical origin:

   ```bash
   curl -i -X OPTIONS \
     -H 'Origin: https://blood-donor-registry-wheat.vercel.app' \
     -H 'Access-Control-Request-Method: GET' \
     -H 'Access-Control-Request-Headers: authorization,content-type,accept-language' \
     https://blood-donor-registry-pkel.onrender.com/api/auth/me/
   ```

   Require `Access-Control-Allow-Origin: https://blood-donor-registry-wheat.vercel.app`, GET/OPTIONS in allowed methods, and `authorization` in allowed headers.

3. In a browser signed in from the canonical origin, verify Supabase `POST /auth/v1/token?grant_type=password` returns `200`, the frontend obtains the access token, and the following Django request sends `Authorization: Bearer <JWT>`.
4. Verify `GET /api/auth/me/` returns the correct user, role, and hospital scope.
5. Verify admin and hospital users land on the correct dashboards and that hospital scoping still blocks cross-hospital data.
6. Confirm an unapproved origin still receives no allow-origin header.
7. Confirm `/health` returns `200` and inspect Render logs for CORS/auth errors.
8. Confirm Vercel `/_not-found` prerender succeeds on the new build.
9. Confirm Supabase redirect URLs allow the canonical Vercel auth callback/reset paths.
10. Confirm production DB role and RLS behavior with an authorized least-privilege role. Do not rerun migrations or change roles as part of this fix.

## 13. Risks and unresolved issues

- **Production login will continue to fail until the Render `CORS_ALLOWED_ORIGINS` value is corrected and the backend picks it up.** Local passing tests do not fix the deployed service.
- Adding the hashed Vercel origin broadens the browser-accessible API origin list; it should be temporary and explicitly approved.
- The previous Vercel Production build still needs a public Supabase key. Without it, `/_not-found` will keep failing at prerender.
- The Supabase Preview check remains failed with `Remote migration versions not found in local migrations directory`; this was not changed or resolved here because it is outside the CORS/auth flow and would require dashboard/CLI authorization.
- Live ES256 validation, RLS enforcement, production DB role behavior, and dashboard routing remain **NOT VERIFIED** because no valid production credentials or hosting dashboard access were used.
- No production readiness claim is made. The work establishes the correct local configuration and regression coverage; live production verification is still required.

## 14. Final classification

- **PASS:** source CORS model and middleware order; explicit methods/headers; local canonical-origin preflight; ES256/JWKS verification implementation and tests; backend and frontend suites; typecheck; lint; local build with required env; frontend error distinction.
- **FAIL:** live Render CORS for both observed Vercel origins; prior Vercel Production build caused by missing public Supabase key; pre-fix login UI masking of backend connectivity errors.
- **NOT VERIFIED:** live authenticated `/api/auth/me/`, live Supabase login from the canonical origin, dashboard routing with live data, deployed revision/environment values, production RLS/DB role, Supabase Preview migration check.
- **MANUAL ACTION REQUIRED:** set Render `CORS_ALLOWED_ORIGINS`; set Vercel public Supabase key; confirm canonical Vercel Production domain; redeploy/restart; perform the live checks in Section 12.
