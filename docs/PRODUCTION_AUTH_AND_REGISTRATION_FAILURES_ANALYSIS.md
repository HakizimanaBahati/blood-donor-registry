# Production authentication and registration failures — local source analysis

**Status:** Both production failures are reported as confirmed by the operator. Neither is claimed fixed. This document analyzes repository code only; it does not independently verify the production deployment, Supabase response body, or database schema.

**Scope:** Local repository inspection only. No database connection, SQL execution, production/staging access, migration, deployment, code modification, commit, or push was performed while preparing this analysis. `.kilo/` was not inspected or modified. No credentials, secrets, request bodies, tokens, or personal data are included.

## Executive summary

| Failure | Evidence-backed conclusion | What remains unknown |
|---|---|---|
| A: `GET /api/auth/me/` returns generic 500; Render reports `ProgrammingError` / `UndefinedColumn`, `column profiles.status does not exist` | The local `Profile` model maps to the unmanaged `profiles` table and declares `status`; `get_app_user()` queries that model while DRF authenticates. Migration `0011_registration_workflow.sql` adds `profiles.status`. A missing column on the relation selected by the deployed query is consistent with the reported failure. | Whether production is missing all or part of migration 0011, resolves `profiles` to another relation/schema, or runs code/schema different from this checkout. No production schema or ledger was queried here. |
| B: `POST /api/auth/register/` receives Supabase Admin API 422 and returns generic 503 `registration_unavailable` | The local code sends `POST /auth/v1/admin/users`. An HTTP 422 becomes `SupabaseAdminRejected` unless the parsed upstream code/message matches the local duplicate detector. `register_user()` maps that rejection to `unavailable`, and `RegisterView` raises a 503 `RegistrationUnavailable`. | The provider's exact error code/message/body is not present in supplied logs, so the rejection category and cause cannot be identified. |

**Relationship:** The two failures are not a demonstrated common cause. Failure A occurs during the profile SELECT in authentication. A registration Admin API rejection occurs before local profile creation is attempted. A missing 0011 schema could independently break the later registration database phase after Supabase accepts a new Auth user, but it cannot explain the observed upstream HTTP 422 itself.

## 1. Evidence and confidence labels

- **CONFIRMED — operator evidence:** Render reports `/api/auth/me/` failed with `django.db.utils.ProgrammingError`, underlying `psycopg.errors.UndefinedColumn`, and `column profiles.status does not exist`.
- **CONFIRMED — operator evidence:** The registration attempt received HTTP 422 from Supabase Admin; the backend log contains `Supabase Admin API rejected request status=422 code=422` and the endpoint returned HTTP 503 with `registration_unavailable`.
- **CONFIRMED — local source:** The source follows the paths and mappings described below.
- **UNKNOWN:** The 422 response's actual upstream reason, exact response fields, and whether it is reproducible with the same input/configuration.
- **UNKNOWN:** Production's current migration ledger, actual profile relation, deployed commit, and whether migration 0011 or 0012 is present or partial.
- **HYPOTHESIS only:** Duplicate email, project password policy, stricter email validation, metadata/custom-hook validation, or another Supabase Auth policy could explain a 422. None is selected as the cause by current evidence.

## 2. Failure A — profile lookup for `/api/auth/me/`

### Route and query path

`backend/config/urls.py` mounts `authentication.urls` at `api/auth/`. `backend/authentication/urls.py` maps `me/` to `MeView`; the endpoint is `/api/auth/me/`.

`SupabaseJWTAuthentication` resolves the verified subject through `get_app_user()` in `backend/authentication/services.py`. That service evaluates `Profile.objects.select_related("hospital").filter(pk=subject).first()`. The unmanaged Django model in `backend/authentication/models.py` has `db_table = "profiles"` and declares a non-null `status` field. Django's model SELECT therefore expects that column. The reported `UndefinedColumn` occurs at that lookup, before the endpoint can construct its authenticated user response.

The API's exception handler returns a generic `internal_error` envelope for an unhandled exception; that envelope does not reveal the database exception to the client. The Render log's `ProgrammingError`/`UndefinedColumn` is the evidence for the underlying issue.

### Schema dependency

`supabase/migrations/0011_registration_workflow.sql` adds `public.profiles.status varchar(20) NOT NULL DEFAULT 'active'` (and the related `email`, `phone`, and `updated_at` columns). The source evidence is consistent with the serving profile relation lacking `status`, but local inspection cannot determine why. Possibilities include 0011 not applied, partial application, a different relation/search path, or a deployed code/database target mismatch.

Migration `0012_active_rls_roles.sql` explicitly depends on `profiles.status` and updates the RLS helper functions to require active status. It is ordered after 0011. Migration 0012 does not add the missing column and is not a substitute for 0011.

## 3. Failure B — registration request and HTTP 422 mapping

### Endpoint and validation

The registration URL is `/api/auth/register/`: `backend/config/urls.py` includes `authentication.urls` under `api/auth/`, and `backend/authentication/urls.py` maps `register/` to `RegisterView`.

`RegisterView` is public (`AllowAny`) with authentication classes disabled for this view, and it applies the registration throttle scope. It validates input using `RegistrationSerializer` before calling `register_user()`.

Local serializer checks include:

- `full_name`: string, trimmed, max 200 characters, and more than one character after trimming.
- `email`: valid Django email syntax, max 320 characters, trimmed and lowercased.
- `phone`: max 40 characters and matched against the repository's phone regex.
- `password`: at least 12 characters, with lowercase, uppercase, digit, and symbol.
- `password_confirm`: must exactly match `password`.
- `role` and `status` are not declared registration fields. The registration workflow does not accept a client-assigned role or active status; the SQL helper creates an unassigned pending profile.

Serializer failures return HTTP 400 with `validation_error`; they do not call Supabase. Therefore basic invalid email/phone/full-name/password or mismatched confirmation caught by this serializer is not the observed Supabase 422 path.

### Admin API operation and request fields

`register_user()` in `backend/authentication/registration.py` calls `supabase_admin.create_user()` first. The client in `backend/authentication/supabase_admin.py` sends:

- **Method/path:** `POST {SUPABASE_URL}/auth/v1/admin/users`
- **Headers:** `apikey` and `Authorization: Bearer` use the server-side `SUPABASE_SERVICE_ROLE_KEY`; JSON content and accept headers are set.
- **JSON fields:** `email` (trimmed/lowercased), `password`, `email_confirm: false`, and `user_metadata` containing `full_name` and `phone` (trimmed).

The service-role key is intended for the backend only. This report does not print or inspect its value.

### Exact HTTP 422 handling path

In `supabase_admin._request()`:

1. `urllib` raises `HTTPError` for the 422 response.
2. The code reads and JSON-parses the response body. It extracts only `code` or `error_code` into `safe_code` (truncated to 80 characters), and `msg` or `message` into `safe_message` (truncated to 120 characters). Parsing failures are swallowed.
3. It logs `Supabase Admin API rejected request status=<status> code=<safe_code-or-unknown>`. The supplied production log shows `status=422 code=422`.
4. It lowercases the parsed code/message and calls the rejection a duplicate only if the HTTP status is 400, 409, or 422 **and** either the code contains `duplicate` or `exists`, or the message contains `already registered` or `already exists`.
5. A matching duplicate raises `DuplicateAuthUser`; `register_user()` converts it to `REGISTRATION_DUPLICATE`. The view intentionally returns the same HTTP 202 success response as a new registration to avoid email enumeration; it does not create a local profile for this duplicate path.
6. Any other HTTP 422 raises `SupabaseAdminRejected`. `register_user()` catches that exception and returns `REGISTRATION_UNAVAILABLE`.
7. `RegisterView` turns that result into `RegistrationUnavailable`, an `APIException` with status 503 and default code `registration_unavailable`. The common API exception handler wraps it in the generic error envelope. The upstream HTTP status is not passed through to the client.

Thus the observed 503 is consistent with an HTTP 422 whose parsed fields did not match the duplicate detector. If the duplicate detector had matched, the normal path would be HTTP 202, not 503. Because only `code=422` is in the supplied log and the message/body is absent, the actual category cannot be concluded.

### What could cause an upstream 422?

The available evidence does not distinguish among these possibilities:

| Candidate | What local code establishes | Current conclusion |
|---|---|---|
| Duplicate email | A recognized duplicate code/message is mapped to the generic 202 duplicate response. | The observed 503 means the detector did not recognize this response as duplicate. A duplicate remains possible if Supabase used an unrecognized response shape/code/message. Not proven. |
| Basic invalid input | Serializer validates email syntax, phone syntax, name length, and password policy before the Admin call. | Those serializer-detected errors return 400 and do not reach Supabase. A stricter provider rule or a different provider-level condition remains possible. |
| Password policy | Local rule is min 12 plus lowercase, uppercase, digit, and symbol. | Hosted Supabase settings or password checks could be stricter/different; no settings or response detail was supplied. Unknown. |
| Metadata validation | Request sends `user_metadata.full_name` and `.phone` as strings after local validation/trimming. | Provider-side hooks or metadata validation could reject fields; no evidence says they did. Unknown. |
| Auth hook or other project policy | Local code cannot inspect the hosted project's Auth hooks/policies. | Possible, unverified. |
| Other provider validation/rejection | All non-duplicate `HTTPError` responses, including 422, are normalized to `SupabaseAdminRejected`. | Possible; exact cause unknown. |
| Service key/project configuration | The request is made with configured server-side URL and service-role key. | A rejected credential/project commonly has its own HTTP status, but no assumption about the actual response is warranted from these logs. Unknown. |

No candidate above should be treated as the root cause until a safe provider error category or controlled staging reproduction identifies it.

## 4. Are upstream response details discarded? Is logging safe?

For an HTTP error, the response body is read and parsed, but its `msg`/`message` is used only for the duplicate substring check. It is not logged or returned to the caller. The exception raised to the registration service contains a fixed generic message, with exception chaining suppressed. The public 503 response contains no upstream details.

The current log records status and a truncated parsed `code`/`error_code`, not the response body, email, password, user metadata, token, or secret. However, `safe_code` is truncated but not validated against an allowlist before logging; a provider-controlled field should not automatically be assumed safe merely because it is named `code`. The observed `code=422` is non-sensitive, but this implementation does not provide enough category detail to diagnose the present rejection.

Recommended future diagnostic design, subject to separate code-change approval:

- Log a fixed operation label such as `auth_admin_create_user`, HTTP status, request/correlation ID, and a **normalized allowlisted category** (for example `duplicate`, `validation`, `policy`, `other`, `unknown`).
- Derive the category only from recognized structured provider fields; do not log raw `msg`, response body, arbitrary `code`, request payload, email, password, metadata values, API key, or Authorization header.
- For unknown/malformed provider error shapes, log `category=unknown` and a safe parsing-shape indicator, not arbitrary field content.
- Keep the client response generic. If detailed provider diagnostics are needed, inspect an access-controlled Supabase Auth log entry for the matching time/request only under the required operator approvals and redact identifiers before sharing.

## 5. Registration's database phase and migration dependencies

The ordering in `register_user()` is important:

1. It calls Supabase Admin `create_user()` before opening the local database transaction.
2. Only after the provider returns a user ID does it enter `transaction.atomic()` and call `_create_pending_profile()`.
3. `_create_pending_profile()` invokes `SELECT public.bdr_create_registration(...)` under `trusted_backend_role()`.
4. On successful profile creation, it queues registration/admin notifications through the notification outbox within the transaction.
5. If profile creation, a database helper, or notification enqueue fails, the database transaction rolls back and `compensate_auth_user()` tries to delete the newly created Supabase Auth user. If cleanup fails, it records reconciliation data.

Migration 0011 supplies the `profiles.status` column and the registration workflow objects, including `bdr_create_registration`, `account_events`, `notification_outbox`, and the reconciliation table/function. `bdr_create_registration` inserts the Auth user ID, name, email, phone, NULL role, and `pending` status; it verifies the corresponding `auth.users` row, checks duplicate profile ID/email, records an account event, and returns false for an existing profile/race. It is granted to the trusted backend role.

Consequences:

- If the Admin API returns 422, the code never receives a user ID and never attempts `bdr_create_registration`; no profile or notification is created by that attempt.
- If Admin API creation succeeds but 0011's function/columns/tables are missing or partial, the later database phase can fail, leading to compensation and a separate `registration_unavailable` response. That is a distinct possible downstream failure, not the observed upstream 422.
- Migration 0012 is explicitly ordered after 0011 and updates active-status RLS helpers. It depends on `profiles.status`, but it does not define the registration helper or create the status column. It is not a fix for an upstream Auth API rejection.

No migration status was checked as part of this local-only analysis.

## 6. Relationship between failures A and B

The failures share the broad identity/profile workflow, but logs locate them in separate stages:

- Failure A: after JWT verification, DRF resolves the local profile and the query references missing `profiles.status`.
- Failure B as reported: before local profile creation, Supabase Auth Admin rejects the `create_user` request with HTTP 422.

Therefore they have **no demonstrated shared root cause**. A stale/partial 0011 deployment could account for failure A and could cause a later profile-creation failure for registrations that get past Supabase. It cannot account for Supabase returning HTTP 422 before the local database function is called. A shared project/configuration issue is conceivable but is not supported by the supplied evidence.

## 7. Safe next diagnostics and approvals

1. **Preserve the supplied evidence:** capture the relevant Render log window, timestamp, request/correlation ID if available, service deploy SHA, and the single sanitized `status`/`code` line. Do not include request payloads or headers.
2. **Inspect provider-side diagnostics only with approval:** an authorized operator can correlate the timestamp with the Supabase Auth logs and identify the structured rejection category. Do not export raw requests, email addresses, passwords, user metadata, service keys, or bearer tokens.
3. **Use staging for controlled reproduction:** only after explicit staging authorization, use synthetic email/phone data and a test password, vary one condition at a time (valid/invalid email, known duplicate synthetic address, project password policy, metadata) and record sanitized categories and status. Do not make repeated production attempts to guess the cause.
4. **If instrumentation is needed:** request separate code-change approval for an allowlisted diagnostic category as described in section 4; test it locally with mocked upstream responses before any deployment approval.
5. **For the profile schema incident:** first obtain an authorized read-only schema/migration-ledger verification against the positively identified production database. Do not run 0011 or 0012 from this report. Any production migration requires separate review, backup/restore approval, staging rehearsal, and explicit migration authorization; 0011 must precede 0012.

### Required approvals

- Authorization to inspect the relevant Supabase Auth logs or project policy settings.
- Authorization for a staging reproduction with synthetic data.
- Separate approval for application code/logging changes and a later deployment.
- Separate production read-only database authorization and verified connection/session identity before any schema query.
- Backup/restore and rollback approval plus explicit authorization for each production migration, in order.

## 8. Files inspected

- `backend/config/urls.py`
- `backend/authentication/urls.py`
- `backend/authentication/registration_views.py`
- `backend/authentication/serializers.py`
- `backend/authentication/password_policy.py`
- `backend/authentication/registration.py`
- `backend/authentication/supabase_admin.py`
- `backend/authentication/compensation.py`
- `backend/authentication/models.py`
- `backend/authentication/services.py`
- `backend/common/errors.py`
- `backend/common/exceptions.py`
- `backend/common/db_roles.py`
- `backend/authentication/tests/test_registration.py`
- `supabase/migrations/0011_registration_workflow.sql`
- `supabase/migrations/0012_active_rls_roles.sql`

This is a local-source analysis only. Neither failure is declared fixed.
