# `GET /api/auth/me/` production HTTP 500 — source-code investigation

**Status:** **READ-ONLY INVESTIGATION STOPPED AT Q0 — NOT FIXED.** The operator confirms the production `/api/auth/me/` failure as `django.db.utils.ProgrammingError: column profiles.status does not exist`. This is operator-supplied production evidence; it was not independently re-fetched or verified by this workspace. Q0 connected read-only to the named project, but the session login role did not match the configured connection identity; per Q0, no further queries were run.

**Scope:** Local source inspection, static analysis, DB-free tests, and one authorized read-only production query (Q0). No Q1–Q22 query was run.

**Date:** 2026-12-02

**Safety statement:** One connection to the confirmed Supabase project ran a read-only transaction-state check, Q0 identity `SELECT`, and a read-only catalog check for superuser status. These confirmed the database matched the configured database name, the target project reference matched, the server was primary, the transaction was read-only, and the login was not a superuser; the session login role did not match the configured connection identity, so execution stopped at Q0. No Q1–Q22 query beyond Q0, HTTP request, DDL, DML, `GRANT`, `REVOKE`, role change, migration, or database mutation was performed. No environment variable, deployment setting, or production configuration was modified. The `DATABASE_URL` value and query identity fields were not printed or recorded. No JWT, password, secret, key, or connection string was printed, copied, or committed. `.kilo/` was not inspected or modified. Nothing was committed, pushed, deployed, or branched.

**Production fix status:** **Not fixed and not claimed to be fixed.** Only Q0 identity checks were performed; the production schema was not inspected and no remediation was performed. The logging change described in Appendix B is behaviour-neutral diagnostics only.

## Latest operator report and authorization gates (2026-12-02)

### Verified facts and operator-supplied evidence

- **Operator-confirmed incident:** Production `GET /api/auth/me/` fails with `django.db.utils.ProgrammingError: column profiles.status does not exist`. The incident is confirmed as reported by the operator; this workspace did not contact Render or the production database to independently verify it.
- **Current disposition:** Q0 returned a **STOP** condition; production remains unfixed. The production schema state remains uninspected, and no repair has been applied.
- **Resolution plan digest:** `docs/PRODUCTION_AUTH_500_RESOLUTION_PLAN.md` currently has SHA-256 `BB6C0AF042E716D5B764561AE232090E6201588DDE3C0D03F05DCF6C50630933`. The previously reported digest beginning `3E5C4CD7` is stale and must not be used as the current digest.
- **Read-only SQL digest:** `docs/PRODUCTION_READ_ONLY_SCHEMA_CHECK.sql` has independently verified SHA-256 `48F3252E4DB2E76F470FD95ED93151BC463A60E62DF9F37EC1A93824FC17C3BD`. It contains 23 statements, all `SELECT` or `WITH ... SELECT`.
- The working tree has pre-existing modified and untracked files. They are preserved; `.kilo/` was not inspected or modified.

### Required gates before any database access

| Gate | Status | Evidence / requirement |
|---|---|---|
| Exposed Bearer token revoked | **CONFIRMED BY OPERATOR** | The operator replied “confirmed” to the request confirming all four conditions. Revocation was not independently verified. |
| Written authorization for read-only production database access | **CONFIRMED BY OPERATOR** | The operator replied “confirmed” to the request confirming all four conditions. |
| Render/Supabase target mapping confirmed | **CONFIRMED BY OPERATOR** | The operator confirmed that Render service `blood-donor-registry-pkel` maps to Supabase project `qfqfyadsgmmyfcfoaozq`. |
| Q0 transaction read-only and non-superuser | **CONFIRMED BY Q0** | Read-only transaction was on; login role was not a superuser; primary database. |
| Q0 login identity matches configured connection identity | **STOP / MISMATCH** | The comparison failed. Actual role values are intentionally not recorded here. |

Separate later approvals also remain outstanding and are not implied by satisfying these pre-access gates: authorization for a staging rehearsal; separate authorization for each production migration in order; authorization for any application deployment or hosted configuration change; and approval/evidence of backup, restore, and rollback readiness.

### Exact next authorized action

Do **not** run Q1–Q22 until the Q0 identity discrepancy is resolved. The operator must confirm through independent Render/Supabase connection configuration what session login role is expected for this target, without sharing a password or connection string. Then repeat Q0 using an approved read-only session and continue only if all Q0 identity checks pass. The operator confirmations authorize read-only investigation only; they do not authorize migrations, staging changes, deployment, or production repair.

---

## Q0 connection-identity verification (private operator procedure)

This section defines only the private check needed to clear the current Q0 STOP. It is documentation, not authorization to connect. Producing it did not contact Render, Supabase, staging, or production and executed no SQL.

### What Q0 expects to match

Q0 is the identity gate in `docs/PRODUCTION_READ_ONLY_SCHEMA_CHECK.sql`. Its fields are:

| Q0 field | Meaning | Compared against |
|---|---|---|
| `database_name` (`current_database()`) | Database the session is attached to | Configured production database name |
| `session_login_role` (`session_user`) | Login role the connection authenticated as | Login username in the configured Render `DATABASE_URL` |
| `current_role` (`current_user`) | Effective role for permission checks | **Not** the configured login identity |
| `server_address` / `server_port` | Host endpoint as seen by the server | Expected production endpoint / connection method |
| `server_version_num` | Server major/minor version | Expected Supabase PostgreSQL version |
| `in_recovery` (`pg_is_in_recovery()`) | Whether the server is a standby | Expected `false` (primary) |

The match Q0 requires is: **configured Render `DATABASE_URL` login username = Q0 `session_user`**, together with the expected database name, primary status, and read-only transaction. A passing Q0 means the session is the same login identity the application uses, so later schema evidence can be attributed to the serving database.

### `session_user` vs `current_user`

- **`session_user`** is the role the connection authenticated as. It is fixed for the life of the session and is the correct field to compare with the configured `DATABASE_URL` username.
- **`current_user`** is the role in effect for the statement. It can change during the session, for example under `SET LOCAL ROLE authenticated` in the application middleware or inside `SECURITY DEFINER` functions. It is the right field for privilege checks but the wrong field for identifying the configured login.

Comparing `current_user` to the configured username can therefore produce a false `MISMATCH`. Do not substitute it for `session_user`, and do not conclude anything about the configured login from `current_user` alone.

### How to compare privately

An authorized operator should, without printing, copying, or recording any identity value:

1. Open the Render service environment settings and locate the `DATABASE_URL` entry privately. Read only its login username component.
2. Use a Supabase connection method that matches the configured method (direct connection, session pooler, or transaction pooler). The same project can present different login roles depending on connection method.
3. Run Q0 inside a read-only transaction and read `session_user` privately.
4. Compare privately and record only the outcome word (`MATCH` or `MISMATCH`) in the evidence record. Never record the username, host, connection string, password, or token.
5. Do not rotate credentials, change roles, or alter the connection configuration based on a mismatch alone. A mismatch may indicate the wrong connection method, the wrong project, a stale environment value, or an intended pooler identity; determining which requires evidence, not assumption.

### Project, endpoint, and connection-method reminder

Before repeating Q0, the operator must also confirm privately:

- The Supabase project reference is exactly `qfqfyadsgmmyfcfoaozq`.
- The project URL is `https://qfqfyadsgmmyfcfoaozq.supabase.co`.
- The database endpoint used by Q0 belongs to that project and is not a staging, preview-branch, or restored-snapshot host.
- The connection method (direct vs pooler) is the same one the Render service is configured to use.
- The Render service is `blood-donor-registry-pkel` and maps to that project.

SQL cannot prove the project reference; it must be confirmed from the Supabase dashboard and the Render configuration mapping.

### Recorded outcomes (values intentionally omitted)

| Check | Outcome |
|---|---|
| Configured database name vs Q0 `database_name` | `MATCH` |
| Configured `DATABASE_URL` login username vs Q0 `session_user` | `MISMATCH` |
| Supabase project reference `qfqfyadsgmmyfcfoaozq` (operator-confirmed) | `MATCH` |
| Endpoint and connection method | `UNKNOWN` — pending private operator check |
| Q0 `current_user` vs configured login | `NOT APPLICABLE` — not a valid identity comparison |
| Server primary, transaction read-only, login not superuser | `MATCH` |

### Next gate

1. Resolve the identity `MISMATCH` privately using the procedure above, without changing credentials or configuration.
2. Rerun Q0 only inside a read-only transaction, on the verified project and endpoint.
3. Continue to Q1–Q22 **only if** every Q0 identity check passes. If Q0 still returns any `MISMATCH` or `UNKNOWN`, stop again.

### Status preserved

Production schema state remains **UNKNOWN**. The missing `profiles.status` error remains **UNRESOLVED**. No migration is authorized. No Q1–Q22 query has run. This section does not change that status.

---

## 1. Executive summary

The observed production response body is produced by exactly one code path in this repository: `common.errors.api_exception_handler` (`backend/common/errors.py:22-44`). That handler receives an exception that Django REST Framework (DRF) did not classify as an `APIException`, logs it, and returns HTTP 500 with the generic envelope:

```json
{
  "error": {
    "code": "internal_error",
    "message": "An unexpected error occurred. Please try again later.",
    "details": null
  }
}
```

Consequences that follow directly from the code:

1. The exception was raised **inside DRF's view/authentication dispatch**, because that is the only place the custom DRF exception handler runs. A failure in `SupabaseClaimsMiddleware` before or after the view (for example `SET LOCAL ROLE` failing or the database connection being unusable) would bypass DRF; no custom Django `handler500` exists in this repository, so Django would return its default HTML error page (or a technical debug page if debug were enabled), not this JSON envelope.
2. Every JWT failure supported by the code maps to **401**, and every account/permission failure maps to **403** (verified by DB-free tests). A 500 therefore means authentication and application-authorization checks did **not** reject the request; the failure occurred afterwards.
3. The only routine database query after successful token verification is the profile lookup in `get_app_user` (`backend/authentication/services.py:101-139`). `MeView.get` itself performs no query and only reads fields already present on `AppUser` (`backend/authentication/views.py:9-19`).

**Operator-reported runtime cause (`CONFIRMED as reported; not independently verified here`):** `django.db.utils.ProgrammingError: column profiles.status does not exist`, raised during the profile lookup. This matches the unmanaged `Profile` query and migration `supabase/migrations/0011_registration_workflow.sql:48-52`. The operator report does not provide SQLSTATE, traceback, request correlation ID, or direct schema-query results; those remain unknown.

**What remains unknown:** independent verification of the reported exception, SQLSTATE, traceback, request correlation ID, deployed commit, and hosted schema/migration state. Render logs and authorized, read-only database inspection are required. They were not obtained from this workspace.

**Local reproduction:** `NOT REPRODUCED`. The failure depends on a hosted database/schema state that does not exist locally, the local PostgreSQL service is stopped and cannot be started without elevation, and production data/services are off-limits.

---

## 2. Observed production symptoms (as supplied by the project owner)

| Item | Value |
|---|---|
| Endpoint | `GET /api/auth/me/` |
| Production frontend | `https://blood-donor-registry-wheat.vercel.app` |
| Production backend | `https://blood-donor-registry-pkel.onrender.com` |
| Observed HTTP status | `500` |
| Observed response body | `{"error":{"code":"internal_error","message":"An unexpected error occurred. Please try again later.","details":null}}` |
| Backend error in latest operator report (operator-supplied; not independently re-fetched here) | `django.db.utils.ProgrammingError: column profiles.status does not exist` |

These symptoms are recorded as supplied by the operator. No request was made to either production URL during this investigation.

### 2.1 Likely user-visible effect

The frontend treats **any** failed profile fetch as an unauthenticated session:

- `frontend/components/AuthProvider.tsx:59-69` — `fetchProfile(token)` throwing clears `profile`, sets status to `unauthenticated`, and stores the error message.
- `frontend/lib/api.ts:108-122` — the 500 envelope's own generic message ("An unexpected error occurred. Please try again later.") is shown; the "session expired" text is reserved for 401. The `requestFailed` fallback at line 122 applies only when no recognised envelope is present.

Therefore the production 500 likely looks like "logged out / request failed" to the user even though the Supabase token may still be valid. This is source-code behaviour, not a verified production observation. It also means the 500 is **not** evidence that the user's session expired.

---

## 3. Endpoint execution flow (`GET /api/auth/me/`)

The path below is the local committed code path. Production is assumed, but not verified, to run this same code.

1. **URL routing**
   - `backend/config/urls.py:18` includes `authentication.urls` under `api/auth/`.
   - `backend/authentication/urls.py:10` maps `me/` to `MeView.as_view()` (name `auth-me`).

2. **Middleware entry**
   - `SupabaseClaimsMiddleware` is the innermost middleware (`backend/config/settings.py:165-176`, entry at line 175).
   - It assigns a request correlation ID: `request.auth_debug_request_id` (`backend/authentication/middleware.py:22`).
   - If the `Authorization` header starts with `Bearer `, it calls `verify_access_token` (`middleware.py:39-48`). On failure it stores the error on `request.supabase_auth_error` and lets DRF produce the 401 later.
   - It opens `transaction.atomic()` for the request (`middleware.py:50`). For a verified token it sets transaction-local GUCs and `SET LOCAL ROLE authenticated` (`middleware.py:54-65`).
   - It calls the view (`middleware.py:67`), marks rollback for 5xx responses (`middleware.py:69-71`), rolls back on raised exceptions (`middleware.py:72-74`), and resets claims/role in `finally` (`middleware.py:79-88`).

3. **DRF dispatch and authentication**
   - DRF applies `DEFAULT_AUTHENTICATION_CLASSES` and `DEFAULT_PERMISSION_CLASSES` from `backend/config/settings.py:192-208`.
   - `SupabaseJWTAuthentication.authenticate` (`backend/authentication/authentication.py:18-83`):
     - Missing header → returns `None`; the permission class then produces 401 (`authentication.py:40-41`, `backend/authentication/permissions.py:5-12`).
     - Malformed header/scheme → `AuthenticationFailed` → 401 (`authentication.py:43-53`).
     - Undecodable token → `AuthenticationFailed` → 401 (`authentication.py:55-64`).
     - Uses the middleware-verified token when present; otherwise verifies again (`authentication.py:66-75`).
     - Calls `get_app_user(verified.subject, request_id=request_id)` (`authentication.py:77`).
     - `None` profile → `PermissionDenied` → 403 (`authentication.py:78-81`).

4. **JWT/JWKS verification** (`backend/authentication/jwt.py:163-303`)
   - Rejects missing/malformed tokens, unsupported/`none` algorithms (`jwt.py:167-202`).
   - Requires `exp`, `sub`, `iat`; verifies signature, expiry, audience, and issuer when configured (`jwt.py:204-217`).
   - Maps `ExpiredSignatureError`, `InvalidAudienceError`, `InvalidIssuerError`, `InvalidSignatureError`, other `PyJWTError`, type errors, and JWKS/network failures to `SupabaseTokenError` (`jwt.py:232-289`).
   - Rejects non-UUID subjects (`jwt.py:291-303`).
   - The caller converts `SupabaseTokenError` to `AuthenticationFailed` → 401.

5. **Identity resolution / database access**
   - `get_app_user` (`backend/authentication/services.py:101-139`) executes one query:
     ```python
     Profile.objects.select_related("hospital").filter(pk=subject).first()
     ```
   - Any `DatabaseError` is logged and **re-raised** (`services.py:114-116`); it is not converted to 401/403.
   - `ValidationError`/`ValueError` return `None` → 403 (`services.py:117-118`).
   - Account status and role rules raise `AccountStatusError` (403) for `pending`, `approved`, `rejected`, `suspended`, unknown status, invalid role, or hospital without `hospital_id` (`services.py:120-138`; codes in `backend/common/exceptions.py:13-32`).

6. **Serialization**
   - `MeView.get` returns `id`, `full_name`, `role`, `status`, `hospital_id` from `AppUser` (`backend/authentication/views.py:9-19`).
   - `MeView` performs no query of its own and has no custom exception handling.

7. **Exception handling**
   - `REST_FRAMEWORK["EXCEPTION_HANDLER"]` is `common.errors.api_exception_handler` (`backend/config/settings.py:202`).
   - For non-`APIException` errors, `drf_exception_handler` returns `None`, and the custom handler produces the 500 `internal_error` envelope (`backend/common/errors.py:25-44`).
   - `AccountStatusError` is mapped to 403 with its specific code (`errors.py:47-50`).
   - `NotAuthenticated`/`AuthenticationFailed` → 401 `authentication_failed` (`errors.py:59-62`).
   - `PermissionDenied` → 403 `permission_denied` (`errors.py:63-66`).

### 3.1 Compiled profile SELECT (no database connection used)

The query generated by `Profile.objects.select_related("hospital").filter(pk=...)` is:

```sql
SELECT "profiles"."id", "profiles"."full_name", "profiles"."role",
       "profiles"."status", "profiles"."email", "profiles"."phone",
       "profiles"."hospital_id", "profiles"."created_at", "profiles"."updated_at",
       "hospitals"."id", "hospitals"."name", "hospitals"."location",
       "hospitals"."phone", "hospitals"."created_at"
FROM "profiles"
LEFT OUTER JOIN "hospitals" ON ("profiles"."hospital_id" = "hospitals"."id")
WHERE "profiles"."id" = <subject>
```

This was produced by compiling the queryset locally (`str(queryset.query)`); it did not execute against a database. The first column that is absent from the base schema (`supabase/migrations/0002_tables.sql:38-50`) is `profiles.status`.

---

## 4. Source files and relevant line numbers

| File | Lines | Relevance |
|---|---|---|
| `backend/config/urls.py` | 18 | `/api/auth/` inclusion |
| `backend/authentication/urls.py` | 9-11 | `me/`, `register/`, `logout/` routes |
| `backend/config/settings.py` | 165-176 | Middleware order; `SupabaseClaimsMiddleware` last |
| `backend/config/settings.py` | 192-208 | DRF authentication, permission, renderer, exception handler |
| `backend/config/settings.py` | 262-275 | Supabase JWT/JWKS config and allowed algorithms |
| `backend/authentication/middleware.py` | 17-88 | Request ID, token verification, transaction, GUCs, `SET LOCAL ROLE`, reset/rollback |
| `backend/authentication/authentication.py` | 18-83 | Bearer parsing, token verification, profile lookup, 401/403 decisions |
| `backend/authentication/authentication.py` | 85-86 | `authenticate_header` returns `Bearer` (ensures 401, not 403, for missing credentials) |
| `backend/authentication/jwt.py` | 163-303 | Full JWT/JWKS verification and failure classification |
| `backend/authentication/services.py` | 101-139 | Unmanaged profile SELECT, `DatabaseError` re-raise, status/role checks |
| `backend/authentication/models.py` | 4-31 | Unmanaged `Profile` model requiring `status`, `email`, `phone`, `updated_at` |
| `backend/authentication/views.py` | 6-19 | `MeView.get` serialization only |
| `backend/authentication/permissions.py` | 5-12 | `IsAuthenticatedUser` default permission |
| `backend/common/errors.py` | 22-107 | Global envelope mapping; unhandled → 500 `internal_error` |
| `backend/common/exceptions.py` | 13-32 | `AccountStatusError` codes, all 403 |
| `frontend/components/AuthProvider.tsx` | 59-69 | Any profile-fetch error clears the session locally |
| `frontend/lib/api.ts` | 108-122, 174 | Generic message for unrecognised statuses; 401/403 specific messages |
| `supabase/migrations/0002_tables.sql` | 38-50 | Base `profiles` table without `status`/`email`/`phone`/`updated_at` |
| `supabase/migrations/0005_rls.sql` | 7-14, 64-78 | Table grants and RLS policies for `profiles` |
| `supabase/migrations/0011_registration_workflow.sql` | 18-19, 48-52 | Schema usage/membership grant; adds lifecycle columns used by the model |
| `supabase/migrations/0012_active_rls_roles.sql` | 1-20 | Active-status RLS helpers; explicitly depends on `0011` |

---

## 5. Operator-reported exception and remaining evidence gaps

**Classification: `CONFIRMED` as operator-reported; not independently verified by this workspace.**

The operator reports `django.db.utils.ProgrammingError: column profiles.status does not exist`. The exception and message are therefore confirmed as reported, but not independently established from Render logs or database access. Remaining alternatives below describe what would apply if that report is incomplete or does not match the serving request:

| Candidate | Classification | Basis |
|---|---|---|
| `django.db.utils.ProgrammingError`, `column profiles.status does not exist`, raised by `get_app_user` | `CONFIRMED` as operator-reported; not independently verified | Latest operator report; model/migration dependency; only post-auth DB query |
| Other `DatabaseError` at the same lookup (`42501` insufficient privilege, `42P01` undefined table, connection/pooler `OperationalError`) | `UNKNOWN` | Same query path; cannot distinguish without exception text/SQLSTATE |
| Non-database exception inside DRF dispatch after verification (for example serialization defect) | `UNKNOWN` | `MeView` only reads `AppUser` fields that are always set; no candidate defect found |

Excluded by code and DB-free tests (not treated as classifications):

- **JWT verification failure surfaced as 500** — all supported JWT failures become `SupabaseTokenError` → `AuthenticationFailed` → 401; the tests confirm this.
- **Middleware/`SET LOCAL ROLE`/connection failure** — such failures bypass the DRF handler; no custom `handler500` exists, so Django would return HTML, not the observed JSON envelope.

Additional constraint from the code (conditional on production running this version):

- Because missing/malformed/expired/invalid tokens produce 401 and missing/inactive profiles produce 403, the observed 500 strongly implies a **Bearer token was present and verified**, and the failure happened at or after `get_app_user`.
- Because the 500 response is returned normally by DRF and the middleware rolls back on 5xx (`middleware.py:69-74`), the observed JSON also suggests the transaction rollback itself completed. A dead database connection would make that rollback raise and likely produce an HTML 500 instead. This is a reasoned inference (`LIKELY`), not a reproduced fact.
- Because the JSON response was produced, the middleware statements that run before the view (`set_config` and `SET LOCAL ROLE authenticated`, `middleware.py:54-65`) evidently did not raise. That suggests the `bdr_api` → `authenticated` membership (`0001_roles.sql:38-40`, `0011:19`) is at least minimally present. It does **not** establish which migration level the database is at.

To independently verify the operator-reported exception and establish SQLSTATE/traceback, one of these is required:

1. A Render log record `Unhandled API error` showing the traceback and, for database errors, the SQLSTATE (the correlation ID is available once the diagnostic change in Appendix B is deployed); or
2. A controlled, authorized staging reproduction against a database with the same schema state.

Neither is available under this task's rules.

---

## 6. Root-cause classification and supporting evidence

| ID | Finding | Classification | Evidence |
|---|---|---|---|
| R1 | The exact response envelope is generated by `api_exception_handler` | `CONFIRMED` | `backend/common/errors.py:25-44`; repository-wide search found no other producer of `internal_error` |
| R2 | The failing exception was raised inside DRF view/authentication dispatch, not in WSGI/middleware infrastructure | `CONFIRMED` for the envelope mechanism; `LIKELY` for this incident conditional on production code matching the repo | Custom DRF handler only runs inside DRF dispatch; no custom Django `handler500` exists; middleware DB faults would surface as HTML |
| R3 | JWT problems are mapped to 401 correctly | `CONFIRMED` | `jwt.py:232-289`, `authentication.py:66-75`, `errors.py:59-62`; 5 DB-free tests |
| R4 | Account/permission problems are mapped to 403 correctly | `CONFIRMED` | `services.py:120-138`, `exceptions.py:13-32`, `errors.py:47-50,63-66`; 2 DB-free tests |
| R5 | The 500 is not caused by token expiry/signature/audience/issuer | `CONFIRMED` (given code/tests) | Those paths terminate in 401 before the profile lookup |
| R6 | The failure occurs at the profile-lookup database access | `CONFIRMED` as operator-reported; not independently verified | Operator-reported missing-column ProgrammingError; only post-auth DB query on this path (`services.py:108-116`); `MeView` has no query |
| R7 | The reported database error is missing `profiles.status` | `CONFIRMED` as operator-reported; not independently verified | Latest operator report; model requires `status` (`models.py:15`); `0011` adds it (`0011:48-52`); compiled SELECT references it. SQLSTATE is not supplied. |
| R8 | The hosted production database is missing `0011` (or is partially migrated / a different target) | `UNKNOWN` | Q0 only; no schema or migration-ledger queries ran |
| R9 | Independent confirmation, SQLSTATE, traceback, and request ID | `UNKNOWN` | Requires Render logs; the current exception class/message are operator-reported only |
| R10 | The failure reproduces locally | `NOT REPRODUCED` | No hosted DB; local PostgreSQL stopped; DB-backed suite not run |
| R11 | Whether the production issue is fixed | `UNKNOWN` | No deployment, migration, or hosted change occurred; no post-change verification evidence exists |

**Important distinction:** R1–R5 are statements about the code and about isolated test behaviour. They do **not** prove what the hosted process executed. If production is running a different commit than this working tree, the mapping could differ; that is listed as missing evidence in section 10.

---

## 7. Why HTTP 500 is returned instead of 401 or 403

The 500 is the **designed catch-all for unexpected server faults**, not a misclassification of an authentication failure.

| Exception type | DRF handler result | Public status |
|---|---|---|
| `NotAuthenticated`, `AuthenticationFailed` | envelope rewritten | **401** `authentication_failed` |
| `PermissionDenied` (including missing profile) | envelope rewritten | **403** `permission_denied` |
| `AccountStatusError` | envelope rewritten with specific code | **403** (`account_pending_approval`, `account_not_activated`, `account_rejected`, `account_suspended`, `role_not_assigned`) |
| `ValidationError` | envelope rewritten | **400** `validation_error` |
| `Http404` | envelope rewritten | **404** `not_found` |
| **Anything else** (for example `django.db.DatabaseError` / `ProgrammingError`) | `drf_exception_handler` returns `None`, then the custom handler builds a new response | **500** `internal_error` |

Key mechanics:

- `drf_exception_handler` only returns a response for exceptions DRF recognises (`APIException`, `Http404`, `PermissionDenied`). A `DatabaseError` is not an `APIException`, so it reaches the `response is None` branch (`errors.py:25-44`).
- The handler deliberately does **not** convert database faults to 401/403. Doing so would disguise a server/schema outage as an authentication problem, which is why the correct fix is to remove the underlying fault, not to change the status mapping.
- A 401 here would specifically mean the token was missing, malformed, expired, badly signed, or had the wrong issuer/audience.
- A 403 here would specifically mean the token was valid but the application account was missing, pending, inactive, rejected, suspended, unassigned, or otherwise not permitted.
- A 500 here means the request got past those checks and the server failed unexpectedly. On this endpoint, that narrows the failure to the profile database lookup (or a genuinely unexpected non-DB defect after verification).

### 7.1 Why the 500 is not attributed to middleware or JWT verification

- `SupabaseClaimsMiddleware` (`middleware.py:17-88`) runs before DRF. If its `SET LOCAL ROLE`, `set_config`, or connection operations fail, the exception propagates out of the middleware chain. This repository defines no custom `handler500` and no JSON 500 renderer for those paths, so Django would produce its default HTML error response (or a technical debug page if debug were enabled). The observed body is the DRF-generated envelope; therefore the exception was handled by DRF.
- JWT verification failures are caught and re-expressed as `SupabaseTokenError` (`jwt.py:232-289`), then `AuthenticationFailed`, then 401. That contradicts the observed 500 unless production code differs from this repository (listed as unverified).

---

## 8. Expected HTTP status behaviour

For this endpoint, with the committed code:

| Request condition | Expected status | Expected `error.code` |
|---|---|---|
| No `Authorization` header | 401 | `authentication_failed` |
| Header without `Bearer` scheme, or malformed | 401 | `authentication_failed` |
| Expired token | 401 | `authentication_failed` |
| Invalid signature | 401 | `authentication_failed` |
| Wrong audience | 401 | `authentication_failed` |
| Wrong issuer | 401 | `authentication_failed` |
| Unsupported/`none` algorithm | 401 | `authentication_failed` |
| Malformed token / invalid subject | 401 | `authentication_failed` |
| JWKS unavailable or key not found | 401 | `authentication_failed` |
| Valid token, no `profiles` row | 403 | `permission_denied` |
| Valid token, `status='pending'` | 403 | `account_pending_approval` |
| Valid token, `status='approved'` | 403 | `account_not_activated` |
| Valid token, `status='rejected'` | 403 | `account_rejected` |
| Valid token, `status='suspended'` | 403 | `account_suspended` |
| Valid token, invalid/missing role, or hospital without `hospital_id` | 403 | `role_not_assigned` |
| Valid active admin/hospital profile | 200 | n/a (`id`, `full_name`, `role`, `status`, `hospital_id`) |
| Unexpected server fault (for example database error) | 500 | `internal_error` |
| Wrong HTTP method | 405 | DRF default mapping (not exercised here) |

Notes:

- Missing credentials yield 401 rather than 403 because `authenticate_header` returns `"Bearer"` (`authentication.py:85-86`).
- `UNAUTHENTICATED_USER` is `None` (`settings.py:203`), so an unauthenticated `request.user` cannot satisfy `IsAuthenticatedUser`.
- The public body never contains a traceback, SQL text, or schema details (`errors.py:35-44`).

---

## 9. Local tests performed and results

All tests below run in-process with `DJANGO_DEBUG=true`, no hosted services, and no real credentials. The new endpoint tests override JWT settings with local fake values and an empty JWKS URL, so they do not depend on `.env` or hosted configuration.

Command (from `backend/`):

```text
python C:\Users\user\AppData\Local\Temp\opencode\run_simple_tests.py <module> [<module> ...]
```

The runner sets `DJANGO_SETTINGS_MODULE=config.settings`, calls `django.setup()`, and runs `unittest` suites directly; it is a temporary local harness and is not part of the repository.

| Test module / suite | Tests | Result | What it covers |
|---|---:|---|---|
| `authentication.tests.test_auth_me_500.AuthMeErrorMappingTests` | 9 | **PASS** | Missing token, expired token, invalid signature, wrong audience, wrong issuer, valid token (200), unknown profile, `AccountStatusError`, database error → 500 envelope with request ID and traceback, no leakage |
| `authentication.tests.test_auth_me_500.ProfileLookupRequestIdTests` | 1 | **PASS** | `get_app_user` DB-error log carries the correlation ID and does not include the sentinel/raw message |
| `authentication.tests.test_db_error_diagnostics` | 6 | **PASS** | Database errors are not turned into authenticated users; 500 redaction; SQLSTATE allowlisting; undefined-column and insufficient-privilege (`42501`) diagnostics; raw message not logged |
| `authentication.tests.test_auth.JWKClientFactoryTests` + `config.tests.test_settings` | 42 | **PASS** | JWKS client caching; settings/JWT config safety; middleware order; health endpoint |
| `authentication.tests.test_schema_contract` | 2 | **PASS** | Static contract: model expects `status`; migration sources declare `status` and the active helper |
| **Total DB-free tests run** | **60** | **PASS** | |

Additional local checks:

| Check | Result |
|---|---|
| `python manage.py check` | PASS — `System check identified no issues (0 silenced).` |
| `git diff --check` | PASS — only Git CRLF conversion warnings, no whitespace errors |
| Compiled profile SELECT inspection | PASS — produced the SQL in section 3.1 without connecting to a database |

### 9.1 Tests not executed, and why

| Not run | Reason |
|---|---|
| Full `python manage.py test` / DB-backed suite | Local `postgresql-x64-18` service is stopped; starting it requires elevation that is unavailable in this environment. `TEST_DATABASE_URL` is loopback-only, and connecting to it without the service is impossible. |
| `authentication.tests.test_rls_active_status` (`TestCase`, real SQL/RLS) | Requires the stopped local PostgreSQL cluster; not executable safely here. |
| Any test against hosted Supabase/Render/Postgres | Forbidden by task safety rules. |
| Frontend Vitest suites | Not required to determine the backend exception; not run. |
| End-to-end browser/login test | Would require hosted services; forbidden. |

`NOT RUN` is not reported as success. The 60 passing tests establish in-process status mapping and log behaviour only; they do not prove hosted schema correctness or production runtime behaviour.

### 9.2 Regression tests added

`backend/authentication/tests/test_auth_me_500.py` (new, DB-free):

- missing token → 401,
- expired token → 401 (not 500),
- invalid signature → 401 (not 500),
- wrong audience → 401 (not 500),
- wrong issuer → 401 (not 500),
- valid token with a resolved profile → 200,
- unknown profile → 403 (not 500),
- account-status error → 403 with the specific code,
- unexpected database error → safe 500 envelope, no schema/SQL leakage, request ID and exception class in logs, traceback retained server-side,
- profile-lookup log includes the request correlation ID and excludes raw message text,
- insufficient-privilege (`42501`) log is allowlisted to `public.profiles` and excludes raw message text.

These tests use `SimpleTestCase` and mocks; they open no database connection.

### 9.3 Diagnostic logging assessment

| Requirement | Status | Evidence |
|---|---|---|
| Request/correlation identifier | **Implemented locally** for auth entry, authentication, unhandled errors, and profile-lookup errors (`middleware.py:22,32`; `authentication.py:31`; `errors.py:31`; `services.py:65`). Not yet deployed. | The ID is also logged at middleware entry, so a failing request can be correlated across the two failure logs. |
| Exception type and traceback in protected server logs | Present. `api_exception_handler` logs `Unhandled API error` with `exc_info` and the exception class; the public body stays generic (`errors.py:27-44`). | DB-free test asserts `record.exc_info is not None`. |
| Authorization headers/tokens not logged | Present. `authentication.py:26-52` logs only path, method, header presence, scheme, part count, and token presence; never the token. `jwt.py:75-102` redacts bearer values, JWTs, secret-shaped values, UUIDs, emails, and opaque token-like strings before logging. | Code inspection; existing JWT tests. |
| No passwords, secrets, or database URLs in logs or responses | Present for the reviewed paths. Database logs use a validated SQLSTATE plus allowlisted object names only, never the raw driver message or SQL (`services.py:32-56`); the 500 body has `details: null`. | DB-free diagnostic/redaction tests. |
| Generic error messages in public responses | Present. `internal_error` returns a fixed translated message with no internal detail (`errors.py:35-44`). | DB-free 500 test. |

Remaining diagnostic gap: the correlation ID is server-side only. The API does not return it in a response header, so a user reporting a failure cannot supply it directly. Adding a safe response header (for example `X-Auth-Request-Id`) is a possible future improvement, but it is **not** implemented here and is not required to diagnose the incident once server logs are available.

---

## 10. Unverified assumptions and missing evidence

| Missing item | Why it matters | How to obtain it (separately authorized) |
|---|---|---|
| Render runtime logs for the failing request | Only source of the exact exception class, traceback, and SQLSTATE (plus the correlation ID once the diagnostic change is deployed) | Authorized Render dashboard/log stream; look for `Unhandled API error` and `Authentication profile lookup failed` |
| Deployed backend commit SHA / deploy timestamp | The whole mapping analysis assumes production runs this repository's code | Authorized Render deploy metadata |
| Hosted production schema state | Confirms or refutes missing/partial `0011`, wrong target, or privilege problems | Authorized, read-only catalog queries from the existing investigation/checklist |
| Hosted staging schema state | Needed before any migration rehearsal | Authorized staging read-only checklist |
| Database identity actually used by Render (`current_database()`, `current_user`, `session_user`, server address) | Rules out connection to the wrong project/pooler | Read-only, authorized; never print credentials |
| Database role privileges (`bdr_api` membership in `authenticated`, `SELECT` on `profiles`) | `42501` is an alternative to `42703` | Read-only catalog inspection |
| Whether the 500 affects all accounts or specific ones | A single malformed profile would point away from schema and toward data/row handling | Authorized test accounts and logs; no production data in this workspace |
| Response headers and exact timestamp of the observed 500 | Correlates with deploy/log entries | Project owner or authorized browser/devtools capture |
| Whether `0011` and `0012` were ever applied to the production target | Determines remediation sequence | Authorized migration ledger/schema inspection |
| DB-backed local test results | Full confidence in RLS/transaction behaviour with a database | Start local PostgreSQL with elevation, then run the DB suite |
| Production code fidelity | Production may run a different commit than the working tree | Render deploy metadata + archive comparison |

Unverified assumptions used above:

- Production executes the code in this repository at the commit/worktree inspected (not verified).
- The owner's historical `column profiles.status does not exist` message came from the same backend/database as the current 500 (plausible, not re-verified).
- The 500 was caused by a single request path, not by platform-level request rejection (the JSON envelope strongly suggests an application-level DRF response, but platform edge behaviour was not inspected).

---

## 11. Relationship to migrations `0011` and `0012`

### 11.1 Schema dependency chain

1. `supabase/migrations/0002_tables.sql:38-50` creates `public.profiles` with `id`, `full_name`, `role`, `hospital_id`, `created_at` only. It has **no** `status`, `email`, `phone`, or `updated_at`.
2. The committed unmanaged model (`backend/authentication/models.py:12-27`) expects `status`, `email`, `phone`, and `updated_at`. `status` is non-null with a default, while `email`, `phone`, and `updated_at` are nullable in the model.
3. `supabase/migrations/0011_registration_workflow.sql:48-52` adds those four columns:
   - `status varchar(20) NOT NULL DEFAULT 'active'`
   - `email varchar(320)`
   - `phone varchar(40)`
   - `updated_at timestamptz NOT NULL DEFAULT now()`
   It also adds constraints and workflow functions (`0011:54-...`), and grants `authenticated` to `bdr_api` at line 19.
4. `supabase/migrations/0012_active_rls_roles.sql:1-20` states it must be applied **after** `0011`, because its helper functions filter on `profiles.status = 'active'`.

Therefore, if the production database has `0002` but not `0011`, the compiled SELECT in section 3.1 fails at `profiles.status` with SQLSTATE `42703`. This is exactly the historical error text.

### 11.2 What missing `0012` would and would not explain

- Missing `0012` would leave role-only RLS helpers in place (weaker active-account enforcement). That is a **security/authorization** gap.
- Missing `0012` is **not** a plausible cause of this 500: the endpoint's profile SELECT does not call `bdr_is_active()` or the other helper functions. A missing helper would affect other RLS-dependent operations, not the column list of this SELECT.
- Missing `0011` explains the suspected column error; missing both explains it as well, but the remediation order must still be `0011` then `0012`.

### 11.3 Deployment-order hypothesis (`LIKELY`, not verified)

A backend deploy containing the registration-workflow code (the HEAD commit `494e5ad feat(auth): add registration and admin approval workflow`) before the matching SQL migration is applied to the hosted database would produce this failure. The reverse order (migration applied, old code deployed) is harmless because `0011` is additive.

This is consistent with the evidence but remains a hypothesis: the actual hosted migration ledger and deploy timeline are `UNKNOWN` and require authorized inspection.

### 11.4 Constraints on remediation

- Do **not** run `0011` or `0012` blindly, do not reorder them, and do not hand-add a partial `profiles.status` column.
- Do **not** modify the migrations in this investigation; they were not changed by this task.
- `0011` uses `ADD COLUMN IF NOT EXISTS` and `NOT VALID` constraints to tolerate existing rows, but it still changes schema, grants, functions, and triggers. It requires a backup, an authorized operator, a positively identified target, and post-apply verification.
- Staging success is **not** production proof. Production verification requires a separate authorization and evidence trail.

---

## 12. Safest recommended remediation

Ordered, authorization-gated steps. None of these were performed in this task.

### Step 0 — Preserve and obtain runtime evidence (no mutation)

1. Capture the Render log entries around a failing request. The pre-existing handler already logs `Unhandled API error` with a traceback, so the exception class and SQLSTATE may already be retrievable from existing logs. After an authorized release deploys the diagnostic change in Appendix B, the same log also carries `auth_request_id` and `auth_error_class`, and `Authentication profile lookup failed` carries `auth_db_sqlstate` and `auth_db_schema_diagnostics`. The logging change is not deployed by this task.
2. Record the `auth_request_id` from the server logs once the diagnostic change is deployed; if multiple failures occur, correlate by the observed timestamp. Do not paste tokens, headers, or connection strings into tickets or chat.
3. Record the deployed commit SHA and deploy time from Render.

Stop if the log shows a different exception class or SQLSTATE: use the evidence, not this hypothesis.

### Step 1 — Read-only schema verification (staging first, production separately authorized)

1. Use `docs/STAGING_MIGRATION_VERIFICATION_RUNBOOK.md` and `docs/STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md` against an **authorized staging** target only.
2. Confirm: target identity, migration ledger, existence of `public.profiles`, presence of `status`/`email`/`phone`/`updated_at`, `bdr_api` membership in `authenticated`, `SELECT` grants, RLS policies, and whether `0012` helpers are present.
3. Do not treat `UNKNOWN` as `PASS`. Do not use production credentials or production identifiers for staging work.
4. Repeat an equivalent read-only check against production only with explicit separate authorization.

### Step 2 — Rehearse on staging (authorized, backed up)

1. Back up staging and record the restore point.
2. Apply `0011_registration_workflow.sql` first, verify columns/constraints/grants/functions, then apply `0012_active_rls_roles.sql` and verify the active-status helpers.
3. Exercise login and `GET /api/auth/me/` with staging accounts in each state (active admin, active hospital, pending, approved, rejected, suspended).
4. Run the DB-backed test suite against the staged schema.
5. Record all results; staging success is still not production proof.

### Step 3 — Production remediation (separate authorization)

1. Back up production and record the restore point; choose a change window and rollback owner.
2. If and only if evidence confirms the schema gap, apply `0011` then `0012` through the approved migration process. Do not edit or partially apply them.
3. Verify immediately: health endpoint, login, `GET /api/auth/me/` for an active user (expect 200), missing token (expect 401), and a known inactive account (expect 403). Monitor Render logs for `Unhandled API error`.
4. Define rollback triggers (rising 5xx, auth failures, migration error) and the restore procedure before starting.

### Step 4 — If the schema is already correct

Do not change the status mapping to mask the fault. Use the log evidence to pursue the actual class:

- `42501` → role/grant problem; compare `current_user`/`session_user` and grants.
- `42P01` → wrong table/search path or wrong database target.
- Connection/pooler errors → network/pooler configuration (Render → Supabase), without exposing credentials.
- Non-DB exception → fix the specific defect indicated by the traceback.

### Explicit non-remediations (do not do these)

- Do not convert `DatabaseError` to 401/403.
- Do not disable JWT verification, RLS, `SET LOCAL ROLE`, or authentication.
- Do not add development auth fallbacks or claim users from token claims.
- Do not add `profiles.status` by hand as a "quick fix".
- Do not rerun migrations blindly or out of order.
- Do not treat 401/403 messages or frontend logout behaviour as proof of the root cause.
- Do not deploy the logging change as a "fix"; it is diagnostics only.

---

## 13. Regression testing plan

### 13.1 Already added and passing (DB-free)

- `backend/authentication/tests/test_auth_me_500.py` — endpoint status matrix, 500 envelope safety, request-ID/exception-class logging.
- `backend/authentication/tests/test_db_error_diagnostics.py` — database-error diagnostics allowlisting and redaction.

Keep these in CI. They require no database and no hosted configuration.

### 13.2 To run with a local database (currently `NOT RUN`)

Once local PostgreSQL is available with elevation (or CI provides a service container), run the full backend suite, including:

- `authentication.tests.test_rls_active_status` — active-account enforcement in RLS helpers.
- Any tests covering `0005`/`0011`/`0012` schema, grants, and workflow functions.
- A DB-backed endpoint test that inserts/uses profiles in each status and asserts 200/403 outcomes.

### 13.3 Recommended additional cases

| Case | Expected |
|---|---|
| Valid token + missing `profiles.status` column in an isolated test schema | 500 `internal_error`; log includes `auth_request_id`, SQLSTATE, allowlisted diagnostics; no SQL text in response |
| Valid token + `SELECT` privilege revoked | 500 `internal_error`; log shows `42501` category without leaking the role/DSN |
| Valid token + connection failure | 500 (or platform HTML if the connection dies during middleware); verify the response path and ensure no secret leakage |
| Valid token + profile with `status` NULL/unknown | 403 `role_not_assigned` (code path `services.py:132-133`) |
| Hospital profile with `hospital_id` NULL | 403 `role_not_assigned` |
| Hospital profile whose `hospital_id` points to a missing hospital row | 200 or a documented error, but not an unhandled 500 from the LEFT JOIN; the join yields NULL hospital fields |
| `hospital_id` NULL on an admin profile | 200 with `hospital_id: null` |
| Logout and register endpoints | Unchanged envelopes; no regression from the logging change |

### 13.4 Frontend checks

- A 500 from `/api/auth/me/` should surface a server-error message, not "session expired" (`frontend/lib/api.ts:108-122`).
- The auth provider currently clears the session on any error (`AuthProvider.tsx:65-69`). Consider distinguishing transient server errors from invalid-token errors in a separate, authorized change; do not bundle it with the backend investigation.

---

## 14. Production verification plan (separately authorized operation)

This plan is **not** executed and must not be executed under the current task's rules.

### 14.1 Preconditions

- Written authorization for the specific production environment and change.
- Confirmed production commit SHA and environment identity.
- Fresh backup/restore point and named rollback owner.
- Read-only schema verification completed and reviewed.
- Change window and monitoring in place.

### 14.2 Evidence to capture

1. Render log line(s) for the failing request: `auth_request_id` (once the diagnostic change is deployed), `auth_error_class`, traceback, and for DB errors the SQLSTATE/diagnostics (never tokens or DSNs).
2. Deployed commit SHA, deploy timestamp, and instance restart time.
3. Read-only schema facts: `profiles` columns, grants, role membership, RLS policies, migration ledger.
4. Response status/body for: no token (expect 401), expired token (expect 401), active user (expect 200), inactive user (expect 403), and the originally failing account.
5. Health endpoint and a non-auth API read to confirm the service is otherwise healthy.

### 14.3 Success criteria

- `GET /api/auth/me/` returns 200 for an active profile and the documented 401/403 envelopes for the negative cases.
- No `Unhandled API error` for the endpoint during the observation window.
- No regression in RLS behaviour or other endpoints.
- The response body never contains SQL, schema names, stack traces, tokens, or connection details.

### 14.4 Rollback triggers

- New or persistent 5xx on auth endpoints.
- Migration error or partial application.
- Unexpected 401/403 for known-good accounts.
- Any evidence of privilege escalation or RLS bypass.

Rollback by restoring the recorded backup and redeploying the previously verified commit; do not attempt ad-hoc schema edits.

---

## Appendix A — Classification legend

Required root-cause classifications used in this document:

| Label | Meaning in this document |
|---|---|
| `CONFIRMED` | Directly supported by inspected source code or a reproducible local test. |
| `LIKELY` | Supported by converging evidence but not fully established. |
| `UNKNOWN` | Requires unavailable logs, staging evidence, or authorized hosted verification. |
| `NOT REPRODUCED` | The reported failure could not be reproduced locally. |

Execution status used for tests only (not a root-cause classification):

| Label | Meaning |
|---|---|
| `NOT RUN` | The test/operation was not executed; no success is implied. |

`UNKNOWN` is never treated as proof of absence or correctness.

---

## Appendix B — Diagnostic logging added locally (behaviour-neutral)

These changes improve correlation and traceback capture without altering status codes, authentication, authorization, RLS, or public responses.

| File | Change |
|---|---|
| `backend/common/errors.py:25-34` | `Unhandled API error` log now includes `auth_request_id` and `auth_error_class` in addition to the traceback (`exc_info=exc`). |
| `backend/authentication/services.py:59-70` | `_log_profile_lookup_error` accepts an optional `request_id` and logs it alongside the allowlisted SQLSTATE diagnostics. |
| `backend/authentication/services.py:101-116` | `get_app_user` accepts the optional `request_id` and passes it to the error log; the `DatabaseError` is still re-raised unchanged. |
| `backend/authentication/authentication.py:77` | Passes the middleware-generated `auth_debug_request_id` into `get_app_user`. |
| `backend/authentication/tests/test_auth_me_500.py` | New DB-free regression tests, including assertions that the request ID and exception class are logged and that sensitive text is not returned. |

The public 500 body is unchanged and still contains only the generic message. The middleware already assigned the request ID (`middleware.py:22`) and logged it on entry; the gap was that the two failure logs did not carry it.

---

## Appendix C — Preservation and safety confirmation

- **Preserved unchanged:** `docs/PRODUCTION_SCHEMA_MISMATCH_INVESTIGATION.md`, `docs/PRODUCTION_SCHEMA_MISMATCH_REMEDIATION.md`, `docs/STAGING_MIGRATION_VERIFICATION_RUNBOOK.md`, `docs/STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md`.
- **Migrations unchanged:** `supabase/migrations/0011_registration_workflow.sql` and `supabase/migrations/0012_active_rls_roles.sql` were not modified, executed, or reordered.
- **Pre-existing working-tree changes** to `docs/DEPLOYMENT.md`, `docs/REGISTRATION_WORKFLOW.md`, `docs/SUPABASE_SETUP.md`, and `supabase/README.md` were left as found and are unrelated to this task.
- **Limited hosted access:** only Q0 was run against the confirmed Supabase target, in a read-only transaction. No staging database, Render service, Vercel deployment, or hosted endpoint was contacted. Q0 stopped on the session login identity mismatch; Q1–Q22 were not run.
- **No mutations:** no migrations, SQL, DDL, DML, `GRANT`, `REVOKE`, role changes, environment changes, or deployment changes were performed.
- **No Git changes beyond local files:** nothing was committed, pushed, deployed, or branched.
- **No secrets exposed:** no tokens, passwords, keys, `.env` values, or database URLs were printed. `.kilo/` was not inspected.

---

## Appendix D — Commands used (reproducible, DB-free)

```text
cd backend
python manage.py check

python C:\Users\user\AppData\Local\Temp\opencode\run_simple_tests.py authentication.tests.test_auth_me_500 authentication.tests.test_db_error_diagnostics
python C:\Users\user\AppData\Local\Temp\opencode\run_simple_tests.py authentication.tests.test_auth.JWKClientFactoryTests config.tests.test_settings
python C:\Users\user\AppData\Local\Temp\opencode\run_simple_tests.py authentication.tests.test_schema_contract
```

Results: 16 + 42 + 2 = **60 tests passed**. `manage.py check` passed. No database connection was opened by these commands.

---

## Appendix E — What would change the conclusion

| New evidence | Effect |
|---|---|
| Render log with matching request ID/traceback and SQLSTATE for the reported missing column | Independently verifies the operator-reported R7 and refines the SQLSTATE; remediation still requires the authorization gates in the latest operator update |
| Render log: `42501` | Changes the cause to privilege/membership; remediation is grant review, not migration |
| Render log: `42P01` / wrong table | Points to wrong database target or search path |
| Render log: non-database exception | Invalidates the schema hypothesis; follow the traceback |
| Read-only schema check shows `0011` fully applied and columns present | Refutes R7/R8; investigate privileges, connection, or code/version mismatch |
| Production deploy SHA differs from inspected HEAD | Invalidates the code-mapping assumptions; repeat the trace against the deployed commit |
| Staging reproduces the 500 with the same schema state | Confirms the mechanism; still not production proof until verified there |
