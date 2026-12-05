# Production authentication and registration failures — local source analysis

**Status:** Both production failures are reported by the operator. Neither is claimed fixed. This document is based on local repository inspection in `C:\Users\user\Downloads\Blood Donor Registry` only; it does not independently verify production deployment state, Supabase Admin response bodies, or the live database schema/migration ledger.

## Pre-investigation record

- **Repository root:** `C:/Users/user/Downloads/Blood Donor Registry`
- **Current branch:** `main`
- **`git status --short`:**
  - ` M docs/API_AUTH_ME_PRODUCTION_500_INVESTIGATION.md`
  - ` M docs/PRODUCTION_AUTH_500_RESOLUTION_PLAN.md`
  - ` M docs/PRODUCTION_READ_ONLY_SCHEMA_CHECK.sql`
- **Preservation:** All pre-existing changes were preserved. No existing file was reverted. `.kilo/` was not inspected or modified.
- **Boundaries:** Local source inspection only. No hosted connections, database access, SQL execution, migration, application code change, environment change, commit, push, or deployment.

## Evidence and confidence labels

| Label | Meaning |
|---|---|
| **CONFIRMED — operator evidence** | Reported by the operator/request; not independently re-fetched from production systems in this workspace. |
| **CONFIRMED — local source** | Directly supported by repository source in this checkout. |
| **HYPOTHESIS** | Plausible explanation consistent with some evidence, but not selected by available evidence. |
| **UNKNOWN** | Cannot be determined from local source and supplied evidence. |

### Operator-reported evidence

- **CONFIRMED — operator evidence:** Production `POST /api/auth/register/` returns HTTP 503.
- **CONFIRMED — operator evidence:** Render logs previously reported Supabase Admin API rejection HTTP 422. The supplied log detail includes `Supabase Admin API rejected request status=422 code=422`.
- **CONFIRMED — operator evidence:** Backend maps this registration failure to `registration_unavailable`.
- **CONFIRMED — operator evidence:** Production `GET /api/auth/me/` separately fails; Render logs show `profiles.status` does not exist (`django.db.utils.ProgrammingError` / `UndefinedColumn` as reported in prior investigation materials).
- **CONFIRMED — operator evidence:** Production Q0 investigation stopped due to a database connection identity mismatch.

## 1. Registration code flow (exact local trace)

### 1.1 Routing

| Step | File | Lines | Fact |
|---|---:|---:|---|
| Root URL config includes auth routes at `api/auth/` | `backend/config/urls.py` | 7, 18 | `authentication.urls` is included under `path("api/auth/", include(auth_urls))`. |
| Auth route maps registration endpoint | `backend/authentication/urls.py` | 4, 9 | `register/` maps to `RegisterView` as `auth-register`; full endpoint is `POST /api/auth/register/`. |

### 1.2 View

| Step | File | Lines | Fact |
|---|---:|---:|---|
| Public registration view | `backend/authentication/registration_views.py` | 25-31 | `RegisterView` uses `authentication_classes=[]`, `permission_classes=[AllowAny]`, `throttle_scope="registration"`. It does not perform JWT profile lookup. |
| Input validation | `backend/authentication/registration_views.py` | 33-35 | Request data is validated by `RegistrationSerializer`; invalid input raises DRF validation error before calling registration service. |
| Service call | `backend/authentication/registration_views.py` | 36-41 | Validated `full_name`, `email`, `phone`, `password` are passed to `register_user()`. |
| 503 mapping in view | `backend/authentication/registration_views.py` | 42-43 | If `register_user()` returns `REGISTRATION_UNAVAILABLE`, view raises `RegistrationUnavailable() from None`. |
| Generic 503 exception | `backend/authentication/registration_views.py` | 19-22 | `RegistrationUnavailable` is an `APIException` with `status_code=503`, default detail "Registration is temporarily unavailable. Please try again later.", and `default_code="registration_unavailable"`. |
| Success/duplicate response | `backend/authentication/registration_views.py` | 44-49 | Non-unavailable results return HTTP 202 with the same generic pending message; comment states duplicate email uses same response to avoid enumeration and failed profile creation is a 503, not false success. |

### 1.3 Serializer / input validation

| Rule | File | Lines | Fact |
|---|---:|---:|---|
| Fields | `backend/authentication/serializers.py` | 12-17 | Registration accepts `full_name`, `email`, `phone`, `password`, `password_confirm`; passwords are write-only. No `role` or `status` field is declared. |
| Full name | `backend/authentication/serializers.py` | 19-23 | Trimmed; must be more than 1 character after trim. |
| Email | `backend/authentication/serializers.py` | 25-31 | Trimmed/lowercased; validated with Django `validate_email`; invalid gives "Enter a valid email address." |
| Phone | `backend/authentication/serializers.py` | 33-37 | Trimmed; must match `PHONE_RE = r"^[+]?[0-9][0-9() .-]{6,35}$"` (`serializers.py:8`). |
| Password policy | `backend/authentication/serializers.py` | 39-43; `backend/authentication/password_policy.py` | 8-24 | Requires min 12 chars, lowercase, uppercase, digit, symbol. |
| Password confirmation | `backend/authentication/serializers.py` | 45-48 | `password_confirm` must exactly match `password`. |

**CONFIRMED — local source:** Serializer-detected invalid input returns a 400 validation error before Supabase Admin is called. This is not the observed 422->503 production path.

### 1.4 Registration service orchestration

| Step | File | Lines | Fact |
|---|---:|---:|---|
| Result constants | `backend/authentication/registration.py` | 16-18 | `REGISTRATION_CREATED="created"`, `REGISTRATION_DUPLICATE="duplicate"`, `REGISTRATION_UNAVAILABLE="unavailable"`. |
| Email normalization and ordering | `backend/authentication/registration.py` | 75-83 | Email is stripped/lowercased; Supabase Admin `create_user()` is called before local DB transaction. Comment says provider is called first to avoid local-only timing branch revealing email existence. |
| Duplicate provider result | `backend/authentication/registration.py` | 84-85 | `supabase_admin.DuplicateAuthUser` -> `REGISTRATION_DUPLICATE`. |
| Provider unavailable/rejected result | `backend/authentication/registration.py` | 86-87 | `supabase_admin.SupabaseAdminUnavailable` or `SupabaseAdminRejected` -> `REGISTRATION_UNAVAILABLE`. |
| Profile persistence only after Auth user exists | `backend/authentication/registration.py` | 89-97 | Enters `transaction.atomic()`, calls `_create_pending_profile()`. If not created, raises internal `_DuplicateProfile`, compensates Auth user, returns duplicate. On any other exception, compensates and returns unavailable. |
| Notification enqueue on success | `backend/authentication/registration.py` | 94, 36-65 | Queues registration/admin notifications in same DB transaction through outbox. |
| Success | `backend/authentication/registration.py` | 102 | Returns `REGISTRATION_CREATED`. |

### 1.5 Supabase Admin API client

| Step | File | Lines | Fact |
|---|---:|---:|---|
| Client scope/safety | `backend/authentication/supabase_admin.py` | 1-9, 35-53 | Server-only helper; service-role key read from Django settings; sent only to Supabase Auth Admin endpoint; never logged. Request headers include `apikey` and `Authorization: Bearer <service role key>`. |
| create_user request | `backend/authentication/supabase_admin.py` | 110-127 | `POST /auth/v1/admin/users` with JSON: `email` stripped/lowercased, `password`, `email_confirm: False`, `user_metadata` with `full_name` and `phone` stripped. Returns string user id; missing id raises `SupabaseAdminRejected`. |
| HTTP error handling | `backend/authentication/supabase_admin.py` | 58-84 | For `HTTPError`, optionally returns `{}` for allowed statuses. Otherwise reads/parses response body; extracts `code`/`error_code` into `safe_code` truncated to 80 chars and `msg`/`message` into `safe_message` truncated to 120 chars. Parse failures swallowed. Logs `Supabase Admin API rejected request status=%s code=%s` with `safe_code or "unknown"`. |
| Duplicate detector | `backend/authentication/supabase_admin.py` | 74-83 | Duplicate only if status in `{400,409,422}` and normalized code contains `duplicate`/`exists` or normalized message contains `already registered`/`already exists`. Matching case raises `DuplicateAuthUser("An account already exists for this email.") from None`. |
| Non-duplicate rejection | `backend/authentication/supabase_admin.py` | 84 | Any other HTTP error raises `SupabaseAdminRejected("The account provider rejected the request.") from None`. |
| Transport/parse failures | `backend/authentication/supabase_admin.py` | 85-90 | `URLError/TimeoutError/OSError` -> `SupabaseAdminUnavailable`; invalid JSON/value/type on success response parse -> `SupabaseAdminRejected`. |

### 1.6 Profile persistence

| Step | File | Lines | Fact |
|---|---:|---:|---|
| Local profile creation helper | `backend/authentication/registration.py` | 25-33 | `_create_pending_profile()` uses `trusted_backend_role()` and executes `SELECT public.bdr_create_registration(%s, %s, %s, %s)` with user id, full name, email, phone. Returns boolean from first row. |
| DB function contract | `supabase/migrations/0011_registration_workflow.sql` | 270-330 | `bdr_create_registration` is SECURITY DEFINER, `search_path=public,pg_catalog`, requires trusted backend session, validates inputs, verifies `auth.users` row exists, checks existing profile by id or lower(email), inserts profile with `role NULL, status 'pending'`, records `registration_submitted` account event, returns false for duplicates/races. Granted only to `bdr_api`. |
| Compensation | `backend/authentication/compensation.py` | 22-33 | On profile creation failure/race cleanup failure, attempts Auth user deletion; if cleanup fails logs exception and records reconciliation row. No provider error text surfaced to client. |

## 2. Exact HTTP 422-to-503 mapping

**CONFIRMED — local source:**

1. `backend/authentication/supabase_admin.py:58-70` catches `urllib.error.HTTPError` from the Admin API request.
2. `backend/authentication/supabase_admin.py:63-73` parses optional `code/error_code` and `msg/message`, truncates them, and logs `Supabase Admin API rejected request status=%s code=%s` (`:71-73`). For the operator-reported case, this matches `status=422 code=422`.
3. `backend/authentication/supabase_admin.py:74-83` classifies as duplicate only for status `{400,409,422}` **and** duplicate-like code/message. Otherwise it does **not** raise `DuplicateAuthUser`.
4. `backend/authentication/supabase_admin.py:84` raises `SupabaseAdminRejected("The account provider rejected the request.") from None` for the non-duplicate 422 path.
5. `backend/authentication/registration.py:80-87` catches `SupabaseAdminRejected` (and `SupabaseAdminUnavailable`) and returns `REGISTRATION_UNAVAILABLE`.
6. `backend/authentication/registration_views.py:42-43` converts `REGISTRATION_UNAVAILABLE` into `raise RegistrationUnavailable() from None`.
7. `backend/authentication/registration_views.py:19-22` defines `RegistrationUnavailable` as HTTP 503 with `default_code="registration_unavailable"`.
8. `backend/common/errors.py:71-74,100-107` maps exceptions with `default_code == "registration_unavailable"` to error envelope `code="registration_unavailable"`, message from exception detail, `details=None`.

**Observed-effect consistency:** The reported 503 with `registration_unavailable` is consistent with a 422 that did not match the local duplicate detector. A duplicate-detected 422 would take the 202 generic-success path (`supabase_admin.py:82-83`, `registration.py:84-85`, `registration_views.py:44-49`), not 503.

## 3. Upstream error category handling / discard assessment

**CONFIRMED — local source:**

- The Admin API response body is read and JSON-parsed only inside `supabase_admin._request()` (`supabase_admin.py:65-70`).
- `safe_message` is extracted (`:68`) and used only for duplicate substring detection (`:75,79-81`). It is **not logged**, **not attached to the raised exception**, and **not returned** to callers/clients.
- `safe_code` is extracted/truncated (`:67`) and logged (`:71-73`) but **not allowlisted/normalized to a safe category taxonomy** before logging. It is not returned to callers/clients.
- The raised exceptions use fixed generic messages (`:83,84,87,90,126,145`) and suppress chaining (`from None` where applicable), so upstream body/category details are discarded from the application error contract.
- `RegisterView` and `common/errors.py` expose only the generic 503 `registration_unavailable` envelope.

**Conclusion:** The upstream provider error category is effectively discarded for diagnosis at the API boundary and mostly discarded in logs. The only retained hint is a truncated raw-ish `code` field in a warning log, which is insufficient for safe root-cause classification and is not an allowlisted category.

## 4. Migrations 0011/0012 and `profiles.status` dependencies

### 4.1 Failure A (`/api/auth/me/`) dependency trace

| Component | File | Lines | Dependency / behavior |
|---|---:|---:|---|
| Route | `backend/authentication/urls.py` | 10 | `/api/auth/me/` -> `MeView`. |
| Auth boundary | `backend/authentication/authentication.py` | 66-83 | After JWT verification, resolves local user via `get_app_user(verified.subject, request_id=request_id)`. Missing profile -> 403; DB error propagates. |
| Profile lookup | `backend/authentication/services.py` | 101-118 | `Profile.objects.select_related("hospital").filter(pk=subject).first()`; `DatabaseError` is logged with allowlisted diagnostics and re-raised. |
| Profile model contract | `backend/authentication/models.py` | 4-31 | Unmanaged `db_table="profiles"`; declares `status = CharField(max_length=20, default="active")` plus `email`, `phone`, `updated_at` added by 0011-era workflow. |
| Response shape | `backend/authentication/views.py` | 9-19 | Returns `id`, `full_name`, `role`, `status`, `hospital_id`; assumes resolved app user. |
| Generic 500 envelope | `backend/common/errors.py` | 22-44 | Unhandled exceptions return generic `internal_error` 500; traceback logged server-side. |

**Migration dependency:**

- `supabase/migrations/0011_registration_workflow.sql:48-52` adds `profiles.status`, `email`, `phone`, `updated_at` with defaults/nullability as defined.
- `0011_registration_workflow.sql:65-67` adds `profiles_status_valid` CHECK (`pending/approved/active/rejected/suspended`) NOT VALID.
- `0011_registration_workflow.sql:97-98` adds partial unique index for pending email using `status='pending'`.
- `supabase/migrations/0012_active_rls_roles.sql:2-4,18-31,43-90` explicitly depends on `profiles.status` and redefines `bdr_is_active`/`bdr_is_admin`/`bdr_is_hospital`/`bdr_hospital_id` to require active status. It does **not** add the `status` column.

**CONFIRMED — local source:** The `Profile` model and `/api/auth/me/` profile lookup depend on columns introduced/expected by the 0011 profile contract, including `status`. A missing `profiles.status` in the selected relation is a direct, plausible cause of the reported `UndefinedColumn`.

**UNKNOWN:** Whether production lacks 0011 entirely, has partial 0011 application, has wrong search_path/target, or has code/schema deployment mismatch.

### 4.2 Registration dependency trace

| Component | File | Lines | Dependency / behavior |
|---|---:|---:|---|
| Registration DB function | `supabase/migrations/0011_registration_workflow.sql` | 270-330 | Creates `bdr_create_registration`; inserts pending profile with `status='pending'`; requires trusted backend session; granted to `bdr_api`. |
| Supporting workflow objects | `supabase/migrations/0011_registration_workflow.sql` | 105-199,200-269,332-602 | Adds account events, notification outbox, reconciliation, enqueue/admin transition/reconciliation helpers, RLS/grants. Registration flow uses these directly/indirectly. |
| Python profile persistence | `backend/authentication/registration.py` | 25-33,89-100 | Calls `bdr_create_registration` only after successful Admin API user creation. |
| 0012 ordering | `supabase/migrations/0012_active_rls_roles.sql` | 1-8 | "Apply AFTER 0011_registration_workflow.sql, which introduces profiles.status." |

**CONFIRMED — local source:** Registration's DB persistence phase depends on 0011 objects (`bdr_create_registration`, profile columns including `status`, outbox/reconciliation/event tables/functions as used). Migration 0012 depends on `profiles.status` but does not create registration objects or fix missing 0011 columns.

## 5. Relationship between the two production failures

**CONFIRMED — local source + operator evidence:**

- **Failure A (`GET /api/auth/me/`)** occurs after JWT verification, in local profile resolution (`authentication.py:77` -> `services.py:101-117`), where the selected `profiles` relation must contain `status`. This aligns with reported missing `profiles.status`.
- **Failure B (`POST /api/auth/register/`)** as reported occurs at Supabase Admin user creation (`registration.py:80-87`, `supabase_admin.py:110-127,58-84`) before `_create_pending_profile()`/`bdr_create_registration()` is called (`registration.py:89-91`). A 422 from the Admin API prevents local profile persistence for that attempt.

**Conclusion:** No demonstrated shared root cause. They touch adjacent identity/profile surfaces and both are sensitive to 0011-era schema expectations in different ways, but the observed causal stages differ.

- **Shared dependency surface (CONFIRMED):** 0011 introduces `profiles.status` and registration workflow objects; 0012 depends on `profiles.status`.
- **Not shared as observed cause (CONFIRMED by code flow):** Missing `profiles.status` cannot explain an upstream Supabase Admin 422 before local DB profile creation. Conversely, an Admin API 422 does not explain `UndefinedColumn profiles.status` on `/api/auth/me/`.
- **HYPOTHESIS:** A common deployment/config drift (wrong DB target, incomplete migration rollout, environment mismatch) could contribute to multiple incidents, but supplied evidence does not prove it.

## 6. Safe, allowlisted diagnostic categories (recommendation only; no code change made)

Recommended design for a future, separately approved instrumentation change. Do **not** log personal data, request bodies, credentials, tokens, secrets, raw provider messages, or raw provider response bodies.

| Field | Allowed value / rule | Purpose |
|---|---|---|
| `event` | Fixed string, e.g. `auth_registration_admin_create_user` | Identifies operation. |
| `auth_request_id` / correlation id | Existing request correlation id only | Correlate logs safely. |
| `provider_status` | Integer HTTP status | Basic upstream outcome. |
| `provider_category` | Allowlisted enum only: `duplicate`, `invalid_input`, `password_policy`, `email_policy`, `rate_limited`, `unauthorized`, `forbidden`, `hook_or_policy_rejected`, `provider_unavailable`, `invalid_provider_response`, `unknown` | Safe diagnosis category. |
| `category_source` | Allowlisted enum: `recognized_code`, `recognized_message_pattern`, `status_only`, `parse_failed`, `none` | Explains how category was derived without exposing raw content. |
| `provider_code_allowlisted` | Optional allowlisted code string or `none` | Only if code exactly matches a reviewed allowlist. |
| `payload_shape` | Optional allowlisted keys/shape flags, e.g. `has_code`, `has_error_code`, `has_msg`, `has_message` | Parsing diagnostics without content. |

**Rules:**

- Map categories only from recognized provider codes/statuses or exact/anchored safe patterns reviewed in tests. Never log arbitrary provider `code`, `msg`, `message`, or body.
- If no allowlisted mapping matches, emit `provider_category=unknown`.
- Keep client responses generic (`registration_unavailable` / existing duplicate-safe 202 behavior).
- Add/adjust tests with mocked provider responses before any deployment. Any code/logging change requires separate approval.

## 7. Confirmed facts, hypotheses, and unknowns

### Confirmed facts

- **CONFIRMED — operator evidence:** Production `POST /api/auth/register/` returns 503; Render logs reported Supabase Admin API rejection HTTP 422; backend maps to `registration_unavailable`.
- **CONFIRMED — operator evidence:** Production `GET /api/auth/me/` fails with missing `profiles.status`; Q0 investigation stopped due DB connection identity mismatch.
- **CONFIRMED — local source:** Registration route is `POST /api/auth/register/` (`backend/config/urls.py:18`, `backend/authentication/urls.py:9`).
- **CONFIRMED — local source:** `RegisterView` validates input, calls `register_user()`, maps unavailable to 503 `registration_unavailable`, and returns generic 202 for created/duplicate to avoid enumeration (`backend/authentication/registration_views.py:25-49`).
- **CONFIRMED — local source:** `register_user()` calls Supabase Admin before local DB profile creation; Admin duplicate -> duplicate result; Admin unavailable/rejected -> unavailable; DB/profile failure after Auth creation triggers compensation (`backend/authentication/registration.py:68-102`).
- **CONFIRMED — local source:** Supabase Admin client posts to `/auth/v1/admin/users` with service-role headers and `email`, `password`, `email_confirm:false`, `user_metadata.full_name`, `user_metadata.phone` (`backend/authentication/supabase_admin.py:110-123`).
- **CONFIRMED — local source:** Non-duplicate HTTP 422 from Admin API becomes `SupabaseAdminRejected`, then `REGISTRATION_UNAVAILABLE`, then HTTP 503 `registration_unavailable` (`backend/authentication/supabase_admin.py:74-84`, `backend/authentication/registration.py:86-87`, `backend/authentication/registration_views.py:19-22,42-43`, `backend/common/errors.py:71-74`).
- **CONFIRMED — local source:** Upstream message/body is not surfaced to client; message is not logged; code is logged but not allowlisted/categorized (`backend/authentication/supabase_admin.py:65-73,84`).
- **CONFIRMED — local source:** `Profile` model is unmanaged over `profiles` and includes `status`; `/api/auth/me/` resolves profile via `get_app_user()` after JWT verification (`backend/authentication/models.py:4-31`, `backend/authentication/authentication.py:66-83`, `backend/authentication/services.py:101-117`, `backend/authentication/views.py:9-19`).
- **CONFIRMED — local source:** Migration 0011 adds `profiles.status` and registration workflow objects; migration 0012 depends on `profiles.status` and updates active-status RLS helpers (`supabase/migrations/0011_registration_workflow.sql:48-52,65-67,270-330`, `supabase/migrations/0012_active_rls_roles.sql:1-8,18-90`).

### Hypotheses

- **HYPOTHESIS:** The Supabase Admin 422 is caused by duplicate email, password policy mismatch, email validation differences, metadata/hook validation, project Auth policy, or another provider-side validation rule. Current evidence does not select among these.
- **HYPOTHESIS:** Production `/api/auth/me/` fails because migration 0011 is missing or partially applied on the actual serving database target.
- **HYPOTHESIS:** Production may have deployment/schema target drift contributing to both incidents; no direct evidence confirms this.

### Unknowns

- **UNKNOWN:** The actual Supabase Admin 422 response category/code/message/body for the failing production request.
- **UNKNOWN:** Production migration ledger/state for 0011/0012 and actual `public.profiles` schema on the serving DB target.
- **UNKNOWN:** Whether production is connected to the intended database/schema/role/search_path.
- **UNKNOWN:** Deployed commit/runtime configuration in production relative to this checkout.
- **UNKNOWN:** Whether any registration attempts reached the DB profile-creation phase; the reported 422 path indicates they did not.

## 8. Safest next action

**Safest next action (no production mutation):** obtain separately authorized, read-only production diagnostics in two tracks, without guessing causes:

1. **Registration 422 track:** an authorized operator correlates the exact Render timestamp/request with Supabase Auth/Admin logs and records only an allowlisted rejection category/status (no payload/body/PII/secrets). If needed, approve a code change to emit allowlisted diagnostic categories as described above and validate with mocked tests before any deployment.
2. **Schema track:** perform the already-planned authorized read-only schema verification against the positively identified production DB target/session identity to determine whether `profiles.status` and 0011/0012 objects are present. Do not run migrations, SQL mutations, or ad hoc fixes until identity, schema state, backup/restore, and explicit migration authorization gates are satisfied.

**Do not claim production is fixed.** No runtime behavior was changed by this investigation.