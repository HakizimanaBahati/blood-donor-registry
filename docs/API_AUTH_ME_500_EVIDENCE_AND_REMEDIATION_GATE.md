# `GET /api/auth/me/` HTTP 500 — Evidence Collection and Remediation Decision Gate

**Status:** The immediate cause of the production 500 is **confirmed** from an operator-supplied production traceback: the profile lookup fails because `profiles.status` does not exist for the production session. The hosted migration state that explains the absence, the staging rehearsal, and the production remediation authorization are **not** confirmed or approved. **Production is not fixed.**

**Date:** 2026-12-02

**Scope:** Review of the completed source-code investigation, the logging-only diagnostics change, the DB-free regression tests, and the existing staging read-only checklist. This document defines what evidence must be captured and what conditions must be satisfied before any staging rehearsal or production remediation is authorized.

**Relationship to prior documents:**

| Document | Role |
|---|---|
| [`API_AUTH_ME_PRODUCTION_500_INVESTIGATION.md`](API_AUTH_ME_PRODUCTION_500_INVESTIGATION.md) | Source-code investigation and current classifications (R1–R11). |
| [`STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md`](STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md) | Read-only staging queries V0–V15, prerequisites P1–P10, gates, and STOP conditions. |
| [`STAGING_MIGRATION_VERIFICATION_RUNBOOK.md`](STAGING_MIGRATION_VERIFICATION_RUNBOOK.md) | Staging-only rehearsal procedure for `0011` and `0012`. |
| [`PRODUCTION_SCHEMA_MISMATCH_REMEDIATION.md`](PRODUCTION_SCHEMA_MISMATCH_REMEDIATION.md) | Case A–F decision model and production approval checklist. |

This document does not replace those documents, does not authorize hosted access, and does not modify migrations `0011` or `0012`.

**Safety statement:** No connection was made to production, staging, Supabase, Render, Vercel, or any hosted database or service. No HTTP request was sent to any hosted endpoint. No SQL, DDL, DML, `GRANT`, `REVOKE`, role change, migration, or database mutation was executed. No hosted configuration was changed. `.kilo/` was not inspected or modified. No commit, push, or deployment was performed, and no branch was created.

---

## 1. Decision summary

| Item | Current state | Classification |
|---|---|---|
| Public 500 envelope produced by `common.errors.api_exception_handler` | Supported by source and DB-free tests | `CONFIRMED` (mechanism) |
| Failing exception raised inside DRF view/authentication dispatch | Captured body matches the only in-repository producer of this envelope, and the production traceback confirms the exception originates in DRF authentication rather than a server/proxy layer | `CONFIRMED` for this incident's response mechanism |
| Exact production exception class, message, SQLSTATE, traceback | Operator-supplied Render traceback shows `django.db.utils.ProgrammingError: column profiles.status does not exist`, through `get_app_user` and `profiles` SELECT execution; request returned 500 at `2026-12-02 18:34:11 UTC` | `CONFIRMED` |
| Missing `profiles.status` / SQLSTATE `42703` | The production query cannot see `profiles.status`; PostgreSQL reports `undefined_column` (SQLSTATE `42703`) | `CONFIRMED` for the failing production session |
| Why the column is absent (migration state, wrong target, partial application) | Not inspected | `UNKNOWN` |
| Deployed commit SHA / deploy timestamp | Traceback path is Render production, but the deployed revision differs from the worktree and the exact SHA is not recorded | `UNKNOWN` |
| Logging-only diagnostics change deployed | Traceback shows the older call shape (`get_app_user(verified.subject)`, `services.py:53`), so the local diagnostic change is **not** deployed | `NOT DEPLOYED` |
| Staging read-only investigation run | No | `NOT STARTED` |
| Staging migration rehearsal run | No | `NOT RUN` |
| Production remediation authorized | No | `NOT AUTHORIZED` |
| Production fix applied | No | `NOT APPLIED` |

**Overall decision:** `DIAGNOSIS CONFIRMED — PRODUCTION UNFIXED — REMEDIATION HOLD`.

The root cause of the 500 is confirmed at the application/database boundary: the deployed query selects `profiles.status`, and the production database/session does not expose that column. The correct next action is **authorized read-only schema verification** to determine why, followed by the migration/restore decision; not a blind migration, hand-added column, status-code change, or authentication change.

**Important:** the same SELECT also references `email`, `phone`, and `updated_at` (added by the same `0011` migration). Adding only `profiles.status` would leave the next missing column to fail. The reviewed `0011` migration adds all four; `0012` must follow it.

---

## 2. Gate model

The gates are sequential. A later gate must not be used to justify skipping an earlier one. Passing a staging gate never authorizes production.

| Gate | Name | Question answered | Current status |
|---|---|---|---|
| **Gate 0** | Preservation and scope | Are the investigation inputs, migrations, and safety boundaries intact? | `PARTIAL — repository checks pass; hosted authorizations not obtained` |
| **Gate 1** | Production runtime evidence | What exception actually produced the 500? | `PASS — traceback and 500 request captured; exact deploy SHA not recorded` |
| **Gate 2** | Exception and SQLSTATE decision | Which failure class is supported? | `PASS — ProgrammingError / undefined_column (42703)` |
| **Gate 3** | Missing-column hypothesis decision | Is the `profiles.status` hypothesis confirmed or rejected? | `PASS — confirmed for the failing production session` |
| **Gate 4** | Staging read-only investigation | What is the staging schema/security state, measured without mutation? | `NOT STARTED — migration state/why the column is absent remains unknown` |
| **Gate 5** | Staging migration rehearsal authorization | May `0011`/`0012` be rehearsed on an authorized, backed-up staging target? | `NOT AUTHORIZED` |
| **Gate 6** | Production remediation authorization | May a specific production change be executed? | `NOT AUTHORIZED` |

**Rule:** `UNKNOWN` is never treated as `PASS`, and the confirmed runtime cause is not the same thing as a confirmed remediation plan.

**Gate 3 / Gate 4 link:** the runtime error confirms that the production session cannot see `profiles.status`. It does **not** establish whether `0011` is absent, partially applied, applied to a different target, or whether another schema/privilege issue is also present. Gate 4 (and the production read-only equivalent required by Gate 6) must still classify the hosted state before any mutation. Neither gate authorizes a mutation.

---

## Gate 0 — Preservation and scope

### 0.1 Required conditions

| # | Condition | Evidence |
|---|---|---|
| G0.1 | Prior investigation, remediation, runbook, and checklist documents are unmodified | SHA-256 hashes recorded in section 10 |
| G0.2 | `supabase/migrations/0011_registration_workflow.sql` and `0012_active_rls_roles.sql` are unmodified | SHA-256 hashes recorded in section 10 |
| G0.3 | The logging-only change is limited to diagnostics and is behaviour-neutral | Section 8 review |
| G0.4 | No hosted credential, endpoint, database, or configuration is used for evidence collection without separate written authorization | Operator attestation |
| G0.5 | `.kilo/` and secrets remain unread and unreported | Operator attestation |
| G0.6 | Evidence is stored in a restricted location and shared only after redaction | Evidence handling note |

### 0.2 Current result

Repository-side preservation is verified. Hosted evidence collection authorizations are **not obtained**. Gate 0 therefore remains `PARTIAL`.

---

## Gate 1 — Exact Render log evidence required to confirm the production exception

### 1.1 Purpose

The observed client response body identifies the **response production path** but not the **failing exception**. Gate 1 exists to replace inference with captured runtime evidence.

The public body:

```json
{"error":{"code":"internal_error","message":"An unexpected error occurred. Please try again later.","details":null}}
```

is produced by `backend/common/errors.py:25-44`. It proves only that DRF's custom exception handler received an exception it did not classify as an `APIException`. It does **not** prove the exception class, SQLSTATE, failing query, or schema state.

### 1.2 Required service and deployment metadata

Capture the following from the Render dashboard/API, without exposing secrets:

| Field | Why it is required |
|---|---|
| Render service name and service ID | Confirms the logs belong to the production backend |
| Environment (`production`) and region | Rules out staging or a preview service |
| Deploy ID | Correlates logs with one deployment |
| Deployed commit SHA | Confirms whether production runs the inspected repository revision |
| Deploy timestamp (UTC) | Separates pre/post-deploy behavior |
| Instance ID(s) serving the failing request | Correlates log lines across instances |
| Log window start/end (UTC) | Bounds the export and prevents sampling gaps |

If the deployed commit SHA differs from the revision containing the diagnostic fields, the log format may differ; record the mismatch and interpret only fields that actually exist.

### 1.3 Required log records

At least one complete failing request must be captured. Ideally capture several failures to distinguish a persistent condition from a transient one.

**A. The unhandled-error record (required)**

The existing handler emits:

```text
Unhandled API error
```

with `exc_info=exc` (`backend/common/errors.py:27-34`). Required content:

| Element | Required? | Notes |
|---|---|---|
| Log message `Unhandled API error` | Yes | Identifies the DRF catch-all path |
| UTC timestamp | Yes | Correlation |
| Exception class (for example `ProgrammingError`, `OperationalError`, `DataError`) | Yes | Primary triage input |
| Full traceback, not a truncated first line | Yes | Must show where the exception originated |
| `auth_request_id` | If the diagnostic revision is deployed | Correlation across records |
| `auth_error_class` | If the diagnostic revision is deployed | Duplicate of the exception class for structured search |
| Chained cause (`__cause__`) and its message | Yes, for database errors | Django wraps psycopg errors; the cause carries SQLSTATE |

**B. The profile-lookup diagnostic record (required when it exists)**

The diagnostic revision emits:

```text
Authentication profile lookup failed
```

with:

| Field | Expected form | Acceptable values |
|---|---|---|
| `auth_request_id` | Correlation ID or `None` | Must match the unhandled-error record where present |
| `auth_db_error_class` | Exception class name | Non-secret |
| `auth_db_sqlstate` | Exactly five characters `[0-9A-Z]{5}` or `UNKNOWN` | Validated before logging |
| `auth_db_schema_diagnostics` | Allowlisted object names or `NONE` | For example `public.profiles.status`, `public.profiles`, `NONE` |

This record is present only if the diagnostics revision is deployed. Its absence does not mean the database was healthy.

**C. Correlation and entry records (supporting)**

Where available and not suppressed by log level:

| Record | Purpose |
|---|---|
| `Auth.authenticate invoked` (`backend/authentication/authentication.py:26-38`) | Confirms the request reached DRF authentication and records the request ID |
| `Supabase JWT verification failed ...` (`backend/authentication/jwt.py:105-127`) | Excludes a JWT failure (those become 401) |
| `Authentication failed: ...` (`backend/authentication/authentication.py:44-64`) | Excludes malformed-header paths (those become 401) |
| Render request log for `GET /api/auth/me/` | Confirms the HTTP status, path, method, and timestamp |

**Log-level caveat:** in production, the `authentication` logger is configured at `WARNING` (`backend/config/settings.py:331-338`). The entry-level `INFO` record `Auth.authenticate invoked` is therefore **expected to be absent**. The `WARNING`/`ERROR` records (`Supabase JWT verification failed`, `Authentication profile lookup failed`, `Unhandled API error`) still emit through their own logger/root configuration. Do not interpret a missing INFO entry record as a broken request path.

### 1.4 Traceback expectations

For the missing-column hypothesis, the traceback should contain, in order:

1. `common/errors.py` — `api_exception_handler`
2. DRF's view dispatch/exception-handling frames
3. `backend/authentication/authentication.py:77` — `get_app_user(...)`
4. `backend/authentication/services.py:109-116` — the `Profile.objects.select_related("hospital").filter(pk=subject).first()` call and the `except DatabaseError` re-raise
5. `django/db/...` / `psycopg...` frames
6. The final exception message, for example `column profiles.status does not exist`

If the traceback does **not** pass through `get_app_user`, the leading hypothesis is not supported and Gate 2 must classify the actual frame.

### 1.5 Evidence quality rules

| Rule | Reason |
|---|---|
| Export the raw log text, not a screenshot of a single line | Tracebacks wrap and are often truncated in UI previews |
| Capture a window around the failure, before and after | Confirms whether failures are isolated or continuous |
| Record whether Render sampling, retention, or truncation affected the export | Prevents false absence claims |
| Never capture `Authorization`, cookies, JWTs, passwords, connection strings, or `.env` values | Secret hygiene |
| Redact UUIDs, emails, and profile identifiers before sharing outside the restricted evidence store | Operational privacy |
| Hash the raw export (SHA-256) and record the hash with the evidence | Integrity and reproducibility |
| Do not paste raw production tracebacks into public tickets or chat | They may contain schema names or query text |

### 1.6 Evidence capture template

```text
Evidence ID:                 <E1-...>
Captured by:                 <operator>
Captured at (UTC):           <...>
Render service / env:        <name / production>
Deploy ID:                   <...>
Commit SHA:                  <...>
Deploy timestamp (UTC):      <...>
Instance ID(s):              <...>
Log window (UTC):            <start> .. <end>
Failure timestamp (UTC):     <...>
HTTP status / path / method: 500 / /api/auth/me/ / GET
Request correlation ID:      <auth_request_id or "not present">
Unhandled record present:    yes / no
Exception class:             <...>
SQLSTATE (if present):       <5 chars or "not present">
Schema diagnostics:          <... or "not present">
Traceback passes get_app_user: yes / no / unknown
JWT failure record present:  yes / no
Raw export SHA-256:          <...>
Redaction performed:         yes / no
Secrets observed:            no
Notes:                       <...>
```

### 1.7 Gate 1 pass criteria

Gate 1 is `PASS` only when **all** of the following are true:

1. The log belongs to the confirmed production service and a recorded deploy.
2. A complete `Unhandled API error` record shows the exception class and a full traceback.
3. The record correlates to a `GET /api/auth/me/` 500 response by timestamp, request ID, or both.
4. The traceback identifies the originating frame with enough precision to classify the failure.
5. The evidence is stored in a redacted form; where a raw export exists, its SHA-256 and redaction confirmation are recorded with it.

A client response body, a screenshot of the generic message, or a log line without a traceback is **not** sufficient.

**Current status:** `PASS — exception identified`. The captured traceback shows the exception class, message, and failing frame, and correlates to the 500 request. The evidence is recorded redacted in section 1.8. The exact deployed commit SHA and a SHA-256 of the raw operator export remain unrecorded administrative follow-ups; neither blocks exception identification.

### 1.8 Evidence log (redacted)

| Evidence ID | Observation | Classification |
|---|---|---|
| `E1-001` | Operator-supplied `GET /api/auth/me/` response returned HTTP 500 with a body matching the `internal_error` envelope exactly: `code=internal_error`, generic message, `details=null`. A Bearer credential was present but is intentionally omitted from this record. | `CONFIRMED` — the DRF catch-all response path produced the observed body. |
| `E1-002` | Render production traceback at `2026-12-02 18:34:11 UTC`: `django.db.utils.ProgrammingError: column profiles.status does not exist`, raised while executing the `profiles` SELECT from `get_app_user`; the request `GET /api/auth/me/` returned 500. Path is `/opt/render/project/src`. The deployed call shape is older than the worktree (`get_app_user(verified.subject)` and `services.py:53`), so the diagnostic fields are not deployed. SQLSTATE is not printed; PostgreSQL `undefined_column` maps to `42703`. | `CONFIRMED` — exception class, failing frame, and 500 correlation. |

These entries must never include the Authorization header, token, email, subject UUID, project reference, or connection details. The token supplied with the capture must be treated as compromised and revoked separately.

---

## Gate 2 — SQLSTATE interpretation and hypothesis decision

### 2.1 How to read a SQLSTATE

A PostgreSQL SQLSTATE is a five-character code. The first two characters identify the class:

| Class | Meaning | Relevance to this incident |
|---|---|---|
| `08` | Connection exception | Would usually surface outside the DRF handler or as `OperationalError`; check the response path |
| `22` | Data exception | Data/typing problem, not a missing schema object |
| `23` | Integrity constraint violation | Data/constraint problem, not a missing column |
| `3F` | Invalid schema name | Search-path or schema-resolution problem |
| `40` | Transaction rollback | Serialization/deadlock; usually transient |
| `42` | Syntax error or access rule violation | **Most relevant class**; includes missing column, table, function, and privilege errors |
| `53` | Insufficient resources | Connections/memory/disk; usually infrastructure |
| `57` | Operator intervention | Cancellation/timeout |
| `XX` | Internal error | Driver/server defect or unclassified failure |

The code alone is not a root cause. It must be combined with the traceback frame and the allowlisted schema diagnostics.

### 2.2 Relevant SQLSTATE decision table

| SQLSTATE | Name | What it supports | What it does **not** prove | Next gate action |
|---|---|---|---|---|
| `42703` | `undefined_column` | A referenced column is absent or not visible to the session. With diagnostics `public.profiles.status`, strongly supports the missing-`profiles.status` hypothesis. | Does not prove **which** target/schema the session used, or that `0011` is absent rather than applied to a different target. | Gate 4 V0, V4, V5, V13c |
| `42501` | `insufficient_privilege` | A role/grant/membership problem, for example `SELECT` denied or `SET ROLE` denied. | Does not prove the column is missing; a migration alone would not fix it. | Gate 4 V9, V10, V12a/V12b, V13a–V13c |
| `42P01` | `undefined_table` | Wrong database target, wrong `search_path`, or missing `public.profiles`. | Does not prove `0011` is missing; the table itself is absent from the session's view. | Gate 4 V0, V5, V13c |
| `3F000` | `invalid_schema_name` | `public` is not resolvable in the session's search path. | Not a column-specific defect. | Gate 4 V0, V13c; inspect connection settings |
| `42883` | `undefined_function` | A required helper/function or matching overload is absent. | Not the `/auth/me/` profile SELECT itself unless the traceback shows a function call. | Gate 4 V5, V9; check the failing frame |
| `23505` | `unique_violation` | Duplicate data or a conflicting insert/update. | Not a read-path schema failure. | Inspect the failing frame; likely a different endpoint or workflow |
| `22P02` / `22023` | Invalid text representation / invalid parameter value | Data or parameter typing problem. | Not a missing column. | Inspect the failing frame and data contract |
| `40001` / `40P01` | Serialization failure / deadlock | Transient concurrency. | Not a schema mismatch. | Check retry/transaction behavior and timing |
| `57014` | `query_canceled` | Statement timeout or cancellation. | Not a missing column. | Check pooler/statement timeouts and query duration |
| `53300` | `too_many_connections` | Pooler/connection exhaustion. | Not a schema mismatch. | Check Render/Supabase pooler limits |
| `08000`, `08001`, `08003`, `08004`, `08006` | Connection exception variants | Connectivity, authentication, or connection loss. | Does not prove the DRF envelope path; a dead connection may bypass DRF and produce HTML. | Confirm the response path and middleware behavior |
| `XX000` | `internal_error` | Server/driver internal failure. | Not a schema mismatch by itself. | Escalate with the full traceback |
| `UNKNOWN` | Sanitizer could not validate a code | The diagnostic could not extract a valid `diag.sqlstate`. | **Never** treat as `42703` or as healthy. | Use the raw traceback; do not guess |

### 2.3 Classification rules

| Observation | Classification of the specific exception |
|---|---|
| `42703` + `auth_db_schema_diagnostics = public.profiles.status` + traceback through `get_app_user` | `CONFIRMED` for the exception class/SQLSTATE; the schema cause still requires Gate 4 correlation |
| `42703` + diagnostics naming a different column | `CONFIRMED` for that column, not for `profiles.status` |
| `42501`, `42P01`, `3F000`, `42883`, connection code, or non-DB exception | The missing-column hypothesis is **rejected** for this incident; classify the actual class |
| `UNKNOWN` SQLSTATE with an intact traceback | Classify from the traceback; keep SQLSTATE `UNKNOWN` |
| No traceback, only the client body | `UNKNOWN`; Gate 1 not passed |
| Logs show only 401/403 and no `Unhandled API error` | The mechanism assumption is wrong for that window; re-scope the evidence |

**Important:** a `42703` log confirms the **runtime exception**. It does not, by itself, confirm that applying `0011` is the correct remediation. Gate 4 must still confirm the target identity and schema state, and Gate 5 must still rehearse the migration.

### 2.4 Gate 2 pass criteria

Gate 2 is `PASS` only when all of the following are recorded:

1. A specific exception class and SQLSTATE (or an explicit `UNKNOWN` with a classified traceback).
2. The originating code frame and the failing object/column, if applicable.
3. An explicit decision: `missing profiles.status CONFIRMED`, `REJECTED`, or `STILL UNKNOWN`.
4. The decision is tied to evidence IDs, not to the historical owner report alone.
5. Any conflicting evidence is listed and explained.

**Current status:** `PASS` — **decision: missing/undefined `profiles.status` CONFIRMED for the failing production session** (evidence `E1-002`). `E1-002` identifies `django.db.utils.ProgrammingError` with the PostgreSQL message `column profiles.status does not exist`, through the `get_app_user` profile SELECT. PostgreSQL classifies this as `undefined_column`; the five-character SQLSTATE `42703` is **inferred** from that message because the captured traceback does not print `diagnostic.sqlstate`. The SQLSTATE inference is recorded explicitly rather than presented as a printed value. Evidence IDs: `E1-001`, `E1-002`.

---

## Gate 3 — Missing `profiles.status` hypothesis: confirm or reject

### 3.1 What is already known

| Evidence | Weight | Limitation |
|---|---|---|
| The committed unmanaged model requires `profiles.status` (`backend/authentication/models.py`) | Supporting | The deployed code may differ |
| `0011_registration_workflow.sql:48-52` adds `profiles.status` | Supporting | The migration may not be applied to the production target |
| The compiled profile SELECT references `profiles.status` | Supporting | Compilation does not prove execution against the production target |
| The only post-auth query on `/api/auth/me/` is the profile lookup | Supporting | A non-DB defect remains possible |
| Historical `column profiles.status does not exist` message supplied by the owner | Supporting | Now corroborated by the production traceback; the original report's target and time were not independently established |
| Production schema/migration state and exact deploy SHA | Missing | Prevents explaining **why** the column is absent and confirming the deployed revision |

### 3.2 Evidence required to **confirm** the hypothesis

Two levels are distinguished:

- **Runtime confirmation (Gate 3):** the failing request fails because `profiles.status` is not visible to the deployed query. `E1-002` satisfies this.
- **Schema/hosted confirmation (Gate 4 and the Gate 6 production read-only check):** why the column is absent — missing migration, partial application, different target, or privilege/search-path problem. This is required before remediation but is not required to label the runtime failure.

**Path A — full confirmation on the failing target**

1. Runtime evidence: `42703` (or an equivalent undefined-column error) naming `public.profiles.status`, with a traceback through `get_app_user`; **and**
2. Authorized read-only schema evidence on the **same** target showing `profiles.status` absent (`V4 = FAIL — COLUMN MISSING`, collected under Gate 4 or the production read-only check); **and**
3. Target identity evidence (at least two independent facts) proving the runtime and schema checks used the same database.

**Path B — controlled reproduction on a target with the same schema state**

1. An authorized, non-production environment with a verified pre-`0011` schema; **and**
2. A controlled request to `/api/auth/me/` with a valid token for a profile row that exists; **and**
3. The response is the generic 500 envelope and the server log shows `42703` through `get_app_user`; **and**
4. Applying the schema contract in a separate rehearsal removes the failure, without changing authentication or status mapping.

Path B confirms the **mechanism** in a controlled environment. It is not production proof until Path A is satisfied on the production target.

**Current Path A progress:** step 1 is satisfied by `E1-002` (the traceback shows the undefined-column error on `profiles.status` through `get_app_user`). Steps 2 and 3 remain outstanding: no same-target read-only schema query has been run, so the hosted configuration that explains the absence is still `UNKNOWN`. Gate 3 is therefore `PASS` for **runtime confirmation** only; Gate 5/6 still require the full Path A evidence.

### 3.3 Evidence required to **reject** the hypothesis

The hypothesis is `REJECTED` for this incident when any of the following is established:

| Observation | Conclusion |
|---|---|
| Gate 1 traceback shows a different SQLSTATE (for example `42501`, `42P01`, `3F000`) or a non-database exception | Missing-column hypothesis rejected for this incident |
| Authorized read-only `V4` (Gate 4) on the confirmed failing target shows `profiles.status` present with the expected type/nullability/default, and no `42703` appears in the failure window | Runtime column absence rejected; investigate privileges, target, or code/version mismatch |
| The failing request is reproduced on the same target and does not produce `42703` | The historical message does not describe this incident |
| Production deploy SHA differs from the inspected revision and the deployed code does not reference `profiles.status` | The code-mapping assumption is invalid; re-trace against the deployed revision |

Rejection of the missing-column hypothesis does **not** mean the system is healthy. Gate 2 must classify the actual failure and Gate 4 must still verify the schema/security baseline before any change.

### 3.4 Decision matrix

| Runtime evidence | Schema evidence (same target) | Decision |
|---|---|---|
| `ProgrammingError` naming `profiles.status`, traceback through `get_app_user` (`E1-002`) | No same-target schema query yet | `CONFIRMED` for column absence on the failing production session; **why** the column is absent remains `UNKNOWN`; Gate 4 and the Gate 6 production read-only check are still required before remediation |
| `42703` + `public.profiles.status` | `V4 = FAIL — COLUMN MISSING` | `CONFIRMED` for the runtime exception and the schema cause |
| `42703` + `public.profiles.status` | `V4 = PASS` | `CONFLICT — STOP`; likely different target/session or stale evidence |
| `42703` + another column | Any | `CONFIRMED` for that column only; not the leading hypothesis |
| `42501` / `42P01` / other | Any | Leading hypothesis `REJECTED`; classify the new case |
| No runtime evidence | `V4 = FAIL — COLUMN MISSING` | `LIKELY` only; schema absence is confirmed, causation is not |
| No runtime evidence | `V4 = PASS` | `REJECTED` for this target; causation `UNKNOWN` |
| `UNKNOWN` / insufficient visibility | `UNKNOWN` | `STILL UNKNOWN`; no remediation authorization |

**Reading the first row:** the operator-supplied traceback is runtime evidence from the failing production service. It confirms that the deployed query cannot see `profiles.status` for that session. It does **not** distinguish an absent `0011`, a partial application, a different target, or a schema/privilege problem, so it is not a remediation plan and does not authorize `0011`/`0012` by itself.

### 3.5 Gate 3 pass criteria

Gate 3 is `PASS` when the **runtime** hypothesis is explicitly labeled `CONFIRMED` or `REJECTED` using the matrix, with evidence IDs recorded. `STILL UNKNOWN` is a valid outcome but blocks Gate 5. Independent target-identity facts and same-target schema evidence remain required at Gate 4 and the Gate 6 production read-only check before any remediation.

**Current status:** `PASS — CONFIRMED for the failing production session` (`E1-002`). The runtime evidence establishes that `profiles.status` is not visible to the deployed `/api/auth/me/` query. The hypothesis is **not rejected**. The hosted schema/migration reason remains `UNKNOWN` and must be classified under Gate 4 and the Gate 6 production read-only check before any migration is authorized.

---

## Gate 4 — Staging read-only investigation prerequisites

This gate covers **read-only** staging inspection only. It does not authorize a mutation.

### 4.1 Inherited prerequisites

The standards in `STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md` apply unchanged:

- P1–P10 prerequisites (authorized target, staging-only session, ≥2 identity facts, approved revision, backup/restore proof, trusted migration owner, placeholder readiness, catalog capability, one-statement execution, stop ownership).
- V0 identity review before any gated query.
- V1 → V2 and V3a → V3b ledger gates.
- V5 → V15 status-distribution gate.
- V14a/V14b require the approved `<TRUSTED_MIGRATION_OWNER>` and must never use a guessed value.
- The `PASS` / `FAIL` / `UNKNOWN` / `NOT APPLICABLE` / `STOP — HUMAN REVIEW REQUIRED` label rules.
- All STOP conditions, especially production-looking identity, incomplete visibility, and ledger/schema disagreement.

### 4.2 Incident-specific prerequisites

Add these before opening the staging SQL session:

| # | Prerequisite | Evidence to record | Stop if |
|---|---|---|---|
| S1 | Written authorization naming the staging target, scope, operator, reviewer, and read-only limit | Approval record | Scope ambiguous or includes production |
| S2 | Target identity proven by at least two independent facts | V0 plus deployment records | Fewer than two facts or any conflict |
| S3 | Approved repository revision and confirmation that the staging deployment matches it | Commit SHA / deploy record | Mismatch or unknown |
| S4 | Staging-only read-only credentials with catalog visibility | Attestation; never the credential value | Any production credential is possible |
| S5 | Backup/restore proof for staging, even though inspection is read-only | Backup ID, timestamp, restore target | Missing or unrestorable |
| S6 | Evidence capture template ready and a restricted storage location | Template + storage reference | No redaction/storage plan |
| S7 | Approved `<TRUSTED_MIGRATION_OWNER>` for V14 | Named owner | Owner unknown |
| S8 | Named operator and reviewer, plus a stop/escalation path | Names and contact path | No stop owner |

### 4.3 Required execution set

Run the checklist's V0–V15 exactly as written, one statement at a time, unmodified. At minimum, the following must be resolved before Gate 4 can close:

| Evidence | Why it matters |
|---|---|
| V0 identity | Prevents measuring the wrong database |
| V1/V2 and V3a/V3b | Distinguishes ledger state from schema state; neither is used alone |
| V4 column contract | Directly tests the `profiles.status` hypothesis |
| V5 object set | Confirms `0011`/`0012` objects and helper presence |
| V6–V8 | Constraints, indexes, triggers |
| V9/V10 | Function definitions, definers, search paths, and explicit ACLs |
| V11a/V11b | RLS flags and policies |
| V12a/V12b | Expected and unexpected grants |
| V13a–V13c | Role attributes, membership, schema usage |
| V14a/V14b | Ownership |
| V15 | Status distribution (only if V5 confirms the table is visible) |

### 4.4 Classification

After V0–V15, assign a case from `PRODUCTION_SCHEMA_MISMATCH_REMEDIATION.md` section 6:

- **A** — fully aligned;
- **B** — `0011` present, `0012` missing/incorrect;
- **C** — `profiles.status` missing / pre-`0011`;
- **D** — ledger/schema disagreement;
- **E** — identity or catalog visibility unresolved;
- **F** — partial or unsafe security state.

Case E or D blocks rehearsal until resolved. Case F requires security review before any migration plan. Case A requires no schema mutation.

### 4.5 Gate 4 pass criteria

Gate 4 is `PASS` only when:

1. Every V0–V15 query is labeled, with reasons for every non-`PASS` row.
2. Identity is proven by at least two independent facts.
3. Every `UNKNOWN` has a visibility statement and, where required, privileged confirmation.
4. A single case (A–F) is assigned.
5. No STOP condition is active.
6. The evidence package is reviewed by the named reviewer.
7. The staging target remains explicitly separate from production.

**Current status:** `NOT STARTED`. No staging connection, query, or evidence exists.

### 4.6 Production read-only equivalent (not authorized here)

Gate 4 is **staging-only** and never proves the production schema. Gate 6 requires a separate, explicitly authorized **production read-only** check on the same production target that produced `E1-002`. That check is not authorized by this document and has not been run.

It must establish, without mutation:

1. Production target identity by at least two independent facts (not a connection string in the record).
2. The applied migration/ledger state for `0011` and `0012`, read separately from the catalog state.
3. Whether `public.profiles` exposes `status`, `email`, `phone`, and `updated_at`, and whether the required types/defaults/nullability match `0011`.
4. Whether the session role can see and `SELECT` those columns, and whether `public` is on the effective search path.
5. Whether the `0012` helpers, RLS flags, policies, grants, and role memberships match the reviewed contract.
6. A current backup exists and restoration has been demonstrated before any production change.

A staging result of Case A–F is an input to the rehearsal, not evidence about production. If production read-only evidence conflicts with the runtime traceback, **STOP** and reclassify rather than forcing Case C.

---

## Gate 5 — Conditions before rehearsing `0011` and `0012` on staging

Gate 5 authorizes a **staging mutation only**. It does not authorize production.

### 5.1 Mandatory preconditions

| # | Condition | Evidence |
|---|---|---|
| R1 | Gate 2 and Gate 3 are complete for the staging case | Case classification with evidence IDs |
| R2 | Gate 4 is `PASS` and the case is **B** or **C** | Labeled V0–V15 results |
| R3 | Staging identity is positively confirmed and the target is not production | ≥2 independent facts |
| R4 | A recent staging backup exists and restoration has been demonstrated | Backup ID, timestamp, restore target, drill result |
| R5 | The staging application revision is compatible with `0011`/`0012` | Commit SHA / deploy record |
| R6 | The approved migration owner is named; `session_user`/`current_user` will be checked before applying | Owner approval + pre-check |
| R7 | Pending-email duplicate diagnostics pass, and legacy consistency checks are clean or formally waived with an owner | Runbook section 4 output |
| R8 | The notification outbox worker can be paused and external side effects are understood | Operator confirmation |
| R9 | The exact migration order is fixed: `0011` first, then `0012` | Written plan |
| R10 | `0011` will be applied as one atomic unit (the source has no wrapper); `0012` will be applied exactly as written (it has its own `BEGIN`/`COMMIT`) | Written procedure |
| R11 | A named operator, reviewer, change window, and rollback owner are recorded | Approval record |
| R12 | Post-apply verification and failure handling are planned before execution | Runbook sections 5.4, 6, 12 |
| R13 | The environment is staging-only; no production credentials, data, tokens, or mailboxes are used | Attestation |
| R14 | No partial state is hand-patched, and no migration is rerun blindly | Written stop rule |

### 5.2 What the rehearsal may and may not do

**May:**

- Apply `0011` and `0012` as reviewed, in order, on the authorized staging target.
- Run the staging-only smoke tests in the runbook.
- Run the DB-backed backend suite against the staging/staged schema where explicitly approved.
- Capture schema, function, policy, grant, and role evidence before and after.
- Record all external side effects (SMTP, Auth Admin API, worker actions) because database rollback does not reverse them.

**May not:**

- Apply only `profiles.status` as a shortcut.
- Rerun `0011` or `0012` after an error without classification and review.
- Reorder `0012` before `0011`.
- Weaken RLS, JWT verification, `SET LOCAL ROLE`, trusted-session guards, or grants to make a test pass.
- Use production credentials, production JWTs, or production data.
- Treat staging success as production verification.

### 5.3 Rehearsal success criteria

| Check | Pass criterion |
|---|---|
| `0011` application | Completes as one unit; no partial state |
| `0012` application | Completes after `0011`; helpers enforce `status = 'active'` |
| Schema | V4/V5/V6/V7/V8 pass for the expected contract |
| Functions/ACLs | V9/V10 pass; no implicit/default or explicit PUBLIC/browser `EXECUTE` |
| RLS/policies | V11a/V11b pass |
| Grants | V12a/V12b pass; no unexpected explicit grants |
| Roles | V13a–V13c pass |
| Ownership | V14a/V14b pass |
| Status data | V15 shows allowed statuses under visible rows |
| API behavior | Active user → 200; pending/approved/rejected/suspended → the documented 403 codes; no token → 401; no 500 |
| Logs | No `Unhandled API error` for `/api/auth/me/` during the verification window |

### 5.4 Failure handling

- Stop immediately on any migration error, timeout, cancellation, or nested-transaction complaint.
- Capture the exact error and the schema/function/ledger state.
- If `0011` is partial, prefer a verified restore or a separately reviewed forward fix; do not rerun blindly.
- If `0012` is partial, verify whether its transaction rolled back fully; mixed helper state is a failure.
- Reclassify under Case D or F and return to the review gate.

**Current status:** `NOT AUTHORIZED`. No staging mutation has been planned, approved, or executed.

---

## Gate 6 — Conditions before any production remediation authorization

Gate 6 is intentionally strict and separate from Gate 5. **Staging success is not production authorization.**

### 6.1 Mandatory conditions

| # | Condition | Evidence |
|---|---|---|
| P1 | Gate 2 confirms the specific production failure class and SQLSTATE (or documents a traceback-based inference) | Redacted Gate 1 evidence |
| P2 | Gate 3 confirms the runtime hypothesis and the production read-only check confirms the same-target schema cause | `E1-002` plus read-only schema evidence from the same target |
| P3 | Production target identity is proven by at least two independent facts | V0-equivalent read-only check + deployment records |
| P4 | Production deploy SHA and environment are confirmed | Render metadata |
| P5 | Gate 5 staging rehearsal is `PASS` for the same case and migration set | Staging evidence package |
| P6 | A current production backup exists and restoration has been demonstrated | Backup ID, timestamp, restore drill, retention |
| P7 | The exact migration/forward-fix set is named, ordered, and checksum-verified against the reviewed files | SHA-256 of `0011`/`0012` |
| P8 | The production database is not in a partial or unsafe state that a blind migration would worsen | Pre-change read-only classification |
| P9 | A named approver, operator, reviewer, change window, and rollback owner are recorded | Written approval |
| P10 | Monitoring/alerting is in place for 5xx rate, auth failures, and database errors | Dashboard/alert reference |
| P11 | Communication and escalation paths are defined | On-call/owner record |
| P12 | No unresolved `UNKNOWN` or `STOP — HUMAN REVIEW REQUIRED` remains for a safety-critical check | Review sign-off |
| P13 | The post-change verification plan and rollback triggers are approved | Written plan |
| P14 | The change does not weaken authentication, authorization, RLS, grants, or JWT verification | Design review |

### 6.2 Authorization rule

Production remediation may be authorized only for the **case actually evidenced**:

| Confirmed case | Authorized action (if all other conditions pass) | Prohibited shortcut |
|---|---|---|
| C — `profiles.status` missing / pre-`0011` | Apply the reviewed `0011` then `0012`, or restore from a verified backup per the approved plan | Adding only the column; rerunning blindly |
| B — `0011` present, `0012` missing/incorrect | Apply only the reviewed `0012` | Rerunning `0011`; weakening RLS |
| A — fully aligned | Read-only verification only; investigate the runtime/version mismatch | Schema changes without a reproduced fault |
| D — ledger/schema disagreement | Stop; reconcile history and obtain a separately reviewed forward-fix plan | Treating the ledger as schema proof |
| E — identity/visibility unresolved | No production action | Guessing the target |
| F — partial/unsafe security state | Security remediation first, with explicit approval | Making auth succeed by broadening access |

If Gate 2/3 decisions conflict with the case classification, **stop**. Do not force the evidence into Case C.

### 6.3 Approval record template

```text
Incident:                    GET /api/auth/me/ production 500
Evidence IDs:                <E1..., E2..., E3...>
Confirmed exception class:   <...>
Confirmed SQLSTATE:          <... or UNKNOWN>
Hypothesis decision:         CONFIRMED / REJECTED / STILL UNKNOWN
Classified case:             A / B / C / D / E / F
Production target facts:     <>=2 independent facts; no connection string>
Deployed commit SHA:         <...>
Staging rehearsal result:    PASS / FAIL / NOT RUN
Backup ID / timestamp:       <...>
Restore drill result:        PASS / FAIL / NOT RUN
Exact migration set:         0011 then 0012 / 0012 only / none
Migration file SHA-256:      <0011 hash> / <0012 hash>
Change window (UTC):         <...>
Operator:                    <...>
Reviewer:                    <...>
Rollback owner:              <...>
Approver and timestamp:      <...>
Monitoring owner:            <...>
Post-change verification:   <...>
Rollback triggers:           <...>
Unresolved UNKNOWN/STOP:     none / <list — blocks approval>
```

No placeholder may remain unresolved at approval time.

### 6.4 Post-change verification (after an authorized change)

| Check | Expected |
|---|---|
| Health endpoint | 200 / `{"status":"ok"}` |
| Active admin/hospital `GET /api/auth/me/` | 200 with the correct role/status |
| No token | 401 `authentication_failed` |
| Pending/approved/rejected/suspended account | The documented 403 code |
| Previously failing account | 200, or a documented non-500 outcome |
| Render logs | No `Unhandled API error` for the endpoint during the observation window |
| Database diagnostics | No `auth_db_sqlstate = 42703` with `public.profiles.status` |
| Public responses | No SQL, schema, traceback, token, or connection detail |
| RLS/grants/roles | No regression |

### 6.5 Rollback triggers

- New or persistent 5xx on auth endpoints.
- Migration error or partial application.
- Unexpected 401/403 for known-good accounts.
- Any evidence of privilege escalation or RLS bypass.
- Logs showing a new SQLSTATE caused by the change.

Rollback by restoring the recorded backup and redeploying the previously verified revision; do not perform ad-hoc schema edits.

**Current status:** `NOT AUTHORIZED`. No production change has been approved or executed.

---

## 7. Gate-to-evidence traceability

Use this table to confirm that a claimed gate pass is backed by a concrete artifact. A gate cannot pass on a narrative summary alone.

| Gate | Required artifact(s) | Decision owner | Cannot pass if |
|---|---|---|---|
| 0 | Hash record; logging diff review; safety attestation | Reviewer | Any preserved file or migration hash differs; any hosted access occurred without authorization |
| 1 | Redacted traceback/response record; deployment metadata where available; correlation record; raw-export hash when available | Incident reviewer | No full traceback; no reliable correlation to a 500 request; export possibly truncated |
| 2 | Exception/SQLSTATE decision table; evidence IDs | Incident reviewer | SQLSTATE is guessed from a client body; `UNKNOWN` is treated as `42703` |
| 3 | Explicit **runtime** hypothesis label using Gate 2 evidence, plus the same-target schema evidence required before remediation | Incident reviewer | Schema absence is asserted without runtime evidence, or runtime evidence is from a different target |
| 4 | V0–V15 labeled evidence; case A–F; target identity proof | Staging reviewer | Any critical query is unlabeled; any STOP condition is active; identity is ambiguous |
| 5 | Staging rehearsal plan; backup/restore proof; named approvals; migration hashes | Staging approver | Gate 4 not passed; case is not B/C; no rollback owner; no verified backup |
| 6 | Production evidence package; staging PASS; backup drill; named approvals; rollback/monitoring plan | Production approver | Gate 2/3 unconfirmed; staging not PASS; any unresolved `UNKNOWN`; no named approver |

**Traceability rule:** every gate record must cite evidence IDs, not just “logs reviewed” or “staging checked.” If an artifact is missing, the gate is `NOT PASSED` regardless of how confident the reviewer is.

---

## 8. Logging-only change review

### 8.1 Change inventory

| File | Change | Behavioural effect |
|---|---|---|
| `backend/authentication/authentication.py:24,77` | Reads `auth_debug_request_id` and passes it to `get_app_user` | None; the request ID already exists on the request |
| `backend/authentication/services.py:59-70` | `_log_profile_lookup_error` logs request ID, error class, validated SQLSTATE, and allowlisted diagnostics | None; logging only |
| `backend/authentication/services.py:101-116` | `get_app_user(..., request_id=...)`; `except DatabaseError` logs then `raise` | None; the same exception is re-raised unchanged |
| `backend/common/errors.py:27-34` | `Unhandled API error` adds `auth_request_id` and `auth_error_class`; keeps `exc_info` | None; same response body and status |

### 8.2 Authentication and authorization neutrality

| Property | Verified behavior |
|---|---|
| Token parsing | Unchanged; the token is never passed to the logger |
| JWT verification | Unchanged; no bypass, no expiry/audience/issuer relaxation |
| Profile resolution | Unchanged; `get_app_user` still returns `AppUser | None` under the same rules |
| Status/role rules | Unchanged; pending/approved/rejected/suspended/invalid-role still raise the same `AccountStatusError` codes |
| Missing profile | Still `PermissionDenied` → 403 |
| Database error | Still re-raised → DRF unhandled → 500; **not** converted to 401/403 or a synthetic user |
| Permissions | No DRF permission class, middleware, or RLS logic changed |
| Request ID | Added to log `extra` only; not trusted for identity and not returned to the client |

### 8.3 Database permission neutrality

- No SQL, DDL, DML, `GRANT`, `REVOKE`, role, or policy change.
- The only database interaction added is reading `exc.__cause__.diag.sqlstate` from an exception already raised.
- The diagnostic helper does not query the database and does not broaden access.
- `DatabaseError` handling still propagates the original exception object.

### 8.4 Public HTTP behavior neutrality

| Scenario | Before | After |
|---|---|---|
| No token | 401 `authentication_failed` | Unchanged |
| Expired/invalid/wrong audience/issuer | 401 `authentication_failed` | Unchanged |
| Missing profile | 403 `permission_denied` | Unchanged |
| Inactive account | 403 specific code | Unchanged |
| Active account | 200 profile | Unchanged |
| Database error | 500 `internal_error`, `details: null` | Unchanged |
| Response headers | No request-ID header | Unchanged; no header added |
| Response body | Generic message only | Unchanged |

The DB-free tests assert the 500 envelope, `details: null`, absence of sentinel/schema text in the body, request ID in logs, exception class in logs, and retained traceback.

### 8.5 Sensitive-information redaction review

| Log source | What is logged | Sensitive data excluded |
|---|---|---|
| `authentication.py` entry log | Path, method, header presence, scheme, token presence, request ID, logger level | Token value, header value, credentials |
| `authentication.py` malformed-header log | Path, method, request ID, part count | Token value |
| `jwt.py` verification-failure log | Sanitized category, algorithm, `kid` presence, JWKS host, error class, sanitized message | Bearer values, JWTs, secret-shaped values, UUIDs, emails, opaque tokens, configured secrets |
| `services.py` profile-lookup log | Request ID, exception class, validated 5-char SQLSTATE, allowlisted `public.profiles.*` names | Raw driver message, SQL text, DSN, credentials, user data |
| `errors.py` unhandled-error log | Request ID, exception class, traceback server-side | Traceback is server-side only; public body is generic |

**Residual considerations:**

1. The `Unhandled API error` traceback is intentionally retained server-side. It may contain schema identifiers (`profiles.status`) and, depending on the driver/formatter, SQL fragments. It must not be pasted into public channels without review, and it must never include tokens or connection strings by design.
2. The `authentication` logger is `WARNING` in production, so the `INFO` entry log is suppressed. This reduces noise and does not affect the error diagnostics.
3. The request ID is server-side only. A user cannot currently supply it from the client; correlation must use the timestamp until a safe response header is separately approved and implemented.

**Redaction verdict:** `PASS` for the reviewed paths, with the operational handling rules above.

---

## 9. DB-free test coverage review

### 9.1 Tests executed

Command (from `backend/`):

```text
python C:\Users\user\AppData\Local\Temp\opencode\run_simple_tests.py authentication.tests.test_auth_me_500 authentication.tests.test_db_error_diagnostics authentication.tests.test_auth.JWKClientFactoryTests config.tests.test_settings authentication.tests.test_schema_contract
```

| Suite | Tests | Result | Coverage |
|---|---:|---|---|
| `test_auth_me_500` | 10 | `PASS` | Missing token, expired, invalid signature, wrong audience, wrong issuer, valid 200, unknown profile 403, account-status 403, safe 500 with request ID/traceback, profile-lookup request ID |
| `test_db_error_diagnostics` | 6 | `PASS` | `42703` allowlisting + re-raise, invalid SQLSTATE, unrelated `40001`, `42501` table diagnostic, DB error not converted to a user, 500 redaction |
| `JWKClientFactoryTests` + `config.tests.test_settings` | 42 | `PASS` | JWKS caching, JWT/settings safety, middleware order, health endpoint |
| `test_schema_contract` | 2 | `PASS` | Static contract: model expects `status`; migration sources declare `status` and the active helper |
| **Total** | **60** | **`PASS`** | |

`python manage.py check` also passed (`System check identified no issues (0 silenced).`).

### 9.2 What the 60 tests do **not** prove

- They do not open a database connection.
- They mock `get_app_user` or the `Profile` manager for database-error cases.
- They do not execute SQL, RLS, migrations, or `SET LOCAL ROLE`.
- They do not prove the production schema, deployed revision, or hosted runtime behavior.
- They do not prove that applying `0011`/`0012` fixes the incident.

### 9.3 Missing regression coverage

| Gap | Why it matters | Suggested coverage (future, separate authorization) |
|---|---|---|
| No DB-backed test that a real missing `profiles.status` column produces the 500 envelope | The current test injects a mocked `ProgrammingError`; it does not prove the ORM/SQLSTATE path end to end | Ephemeral PostgreSQL schema without `status`; valid token; assert 500 + log fields |
| No DB-backed status matrix | Only a mocked `AccountStatusError` is tested; real rows for pending/approved/rejected/suspended/active are not | Seed one profile per status; assert the documented 200/403 codes |
| No real `42501` test | The `42501` test mocks the exception; grants/membership behavior is untested | Revoke `SELECT` on `profiles` for a test role; assert safe log and 500 |
| No `42P01` / `3F000` / `42883` cases | Wrong target/search path/function cases are plausible alternatives | Unit tests for diagnostics and DB-backed target-mismatch tests |
| No connection-failure path test | A dead connection may bypass DRF and produce HTML; the response path is unverified | Controlled connection-failure test; assert no secret leakage and document the response shape |
| No transient SQLSTATE tests (`40001`, `40P01`, `57014`, `53300`) | These need different remediation than a schema change | Unit diagnostics tests plus retry/timeout behavior tests |
| No test that `auth_db_schema_diagnostics` deduplicates multiple columns or ignores misleading names | The allowlist regex is safety-critical | Message containing several allowlisted and non-allowlisted names |
| No test that a profile-lookup message containing an email/JWT/UUID is not echoed | Allowlisting should emit `NONE`, but this is not asserted | Sentinel variants in the exception text |
| No test for `request_id=None` / missing request attribute | The log must remain safe when middleware did not set an ID | Call `get_app_user` without `request_id` |
| No test for malformed `__cause__` / missing `diag` / non-string SQLSTATE | The sanitizer must degrade to `UNKNOWN`, not crash or leak | Shape-variant unit tests |
| No test that the entry log never includes the token | Redaction is currently verified by inspection | Assert log record fields for a synthetic bearer value |
| No test that the unhandled-error log excludes the Authorization header/body | Traceback/log `extra` could regress | Capture and assert absence of sentinels |
| No production log-level test | `INFO` is suppressed in production; `WARNING`/`ERROR` must still emit | `override_settings(DEBUG=False)` log-emission test |
| No response-header assertion | A future change could accidentally expose the request ID or internals | Assert the exact header set for 500 |
| No frontend test for 500 vs “session expired” | The frontend currently clears the session on any error | Component test for a 500 profile fetch |
| No migration replay/idempotency test | `0011` is not transaction-wrapped; partial application is a real risk | Ephemeral DB: apply `0011` then `0012`, verify; verify order dependency |
| `test_rls_active_status` not run | RLS active-status enforcement is unverified locally | Run with a local PostgreSQL service or CI service container |
| No hosted/staging verification | Production fidelity is unknown | Only under a separate authorized gate |

### 9.4 Coverage verdict

The 60 tests are appropriate as **fast, DB-free regression guards** for status mapping, log fields, redaction, and static schema intent. They are **not sufficient** to authorize remediation. The DB-backed and hosted gaps above must be closed or explicitly accepted at Gate 5/Gate 6.

---

## 10. Preservation and integrity

Hashes are SHA-256. Recompute after any authorized edit; an unexpected change is a STOP condition.

| File | SHA-256 | Status |
|---|---|---|
| `docs/STAGING_READ_ONLY_INVESTIGATION_EXECUTION_CHECKLIST.md` | `a4925c347a924c820b53c247b7eb114a37e517cf38e476f3107496321d59ff6b` | Unchanged |
| `supabase/migrations/0011_registration_workflow.sql` | `d7d280f367c4dd363d4d4061f87c3ae41139dc8d6cd91e37542d729a98aed011` | Unchanged |
| `supabase/migrations/0012_active_rls_roles.sql` | `84d1664035efecb54f48790217e8e3ee1d730f82ce506d591ee23a3ba90af148` | Unchanged |
| `docs/API_AUTH_ME_PRODUCTION_500_INVESTIGATION.md` | `195a7a40736530bba4e5a17d68e182181df7bb066738e1e3f386b4ca81770529` | Unchanged |

Preservation rules:

- Do not edit `0011` or `0012` to make a rehearsal or production run succeed.
- Do not edit the prior investigation, remediation, runbook, or checklist documents from this gate.
- If a hash differs, stop and identify the change before relying on the document.

---

## 11. Current gate status and next action

| Gate | Status | Blocking item |
|---|---|---|
| Gate 0 | `PARTIAL` | Repository preservation verified; production read-only authorization not obtained |
| Gate 1 | `PASS` | `E1-001`/`E1-002` captured; exact deploy SHA still unrecorded as an administrative follow-up |
| Gate 2 | `PASS` | `ProgrammingError` / `undefined_column`; `42703` inferred from the message because the traceback does not print `diag.sqlstate` |
| Gate 3 | `PASS` | `CONFIRMED` for the failing production session; why the column is absent remains `UNKNOWN` |
| Gate 4 | `NOT STARTED` | No authorized staging read-only inspection; production read-only check also not authorized |
| Gate 5 | `NOT AUTHORIZED` | Gate 4 not passed; no rehearsal approval |
| Gate 6 | `NOT AUTHORIZED` | Production read-only evidence, staging PASS, backup drill, and approvals still missing |

**Next action (in order; each step separately authorized):**

1. **Revoke the exposed credential.** The Bearer token supplied with the capture is live/compromised and must be revoked independently of this investigation. Do not reuse it.
2. Obtain written authorization for a **production read-only** check and record at least two identity facts, the `0011`/`0012` ledger state, the `profiles` column contract, role/search-path visibility, and the `0012` security objects. No mutation.
3. Obtain current production backup/restore proof and identify the trusted migration owner before considering any schema change.
4. Complete Gate 4 staging read-only inspection and, if approved, the Gate 5 rehearsal of `0011` then `0012`; do not use production credentials or data.
5. Return to Gate 6 with the production read-only evidence, staging `PASS`, backup drill, named approvals, monitoring, rollback plan, and the verified `0011`/`0012` hashes. Only then may the reviewed `0011` followed by `0012` be authorized.

**Do not:**

- run `0011` or `0012` in production without Gate 4 plus production read-only evidence and Gate 6 approval;
- add `profiles.status` (or the other `0011` columns) by hand;
- change the 500 to 401/403;
- relax JWT verification, RLS, `SET LOCAL ROLE`, grants, or permissions;
- treat staging results as production proof;
- describe the production issue as fixed: the runtime cause is confirmed, but no remediation has been applied.

---

## Appendix A — Render evidence request checklist

Use this when requesting logs from an authorized operator. Do not include secrets in the request.

```text
Please export, for the production backend service only:
1. Service name/ID, environment, region, deploy ID, commit SHA, deploy time (UTC).
2. A raw log window covering at least one failing GET /api/auth/me/ request,
   plus 5 minutes before and after.
3. All records with message "Unhandled API error" in that window, including
   full tracebacks (not UI-truncated previews).
4. All records with message "Authentication profile lookup failed" in that window.
5. Any "Supabase JWT verification failed" or "Authentication failed" records.
6. The matching HTTP request log for GET /api/auth/me/ with status and timestamp.
7. Confirmation of whether Render sampling/retention could have removed records.
8. A SHA-256 hash of the raw export.
Do not include Authorization headers, cookies, tokens, connection strings,
passwords, or environment values.
```

## Appendix B — SQLSTATE quick reference

| Code | Short name | Typical remediation direction |
|---|---|---|
| `42703` | undefined_column | Confirm missing column; schema migration/restore per case |
| `42501` | insufficient_privilege | Grant/role/membership review; not a column fix |
| `42P01` | undefined_table | Confirm target/search path; do not assume migration |
| `3F000` | invalid_schema_name | Fix schema/search path or target |
| `42883` | undefined_function | Confirm function/overload; schema or code mismatch |
| `23505` | unique_violation | Data/constraint review |
| `22P02` / `22023` | invalid text/parameter | Data/typing review |
| `40001` / `40P01` | serialization/deadlock | Retry/transaction review |
| `57014` | query_canceled | Timeout/cancellation review |
| `53300` | too_many_connections | Pooler/capacity review |
| `08xxx` | connection exception | Connectivity/pooler review; confirm response path |
| `XX000` | internal_error | Escalate with traceback |
| `UNKNOWN` | unvalidated | Use the traceback; never guess |

## Appendix C — Safety confirmation

- No production, staging, Supabase, Render, Vercel, or other hosted service was contacted **by this workspace**.
- The production traceback and response body in `E1-001`/`E1-002` were **operator-supplied**; this workspace did not fetch them and did not make an HTTP request to the endpoint.
- No database connection was opened and no SQL was executed.
- No migration, DDL, DML, `GRANT`, `REVOKE`, role change, or database mutation was performed.
- No hosted configuration was changed.
- Migrations `0011` and `0012` were not modified.
- The prior investigation, remediation, runbook, and checklist documents were not modified.
- `.kilo/` was not inspected or modified.
- No secret, token, password, key, connection string, or `.env` value was printed in this document.
- No commit, push, deployment, or branch was created.
- The exposed Bearer token is treated as compromised and is **not** reproduced here; it still requires revocation by the operator.
- The **runtime cause** of the production 500 is confirmed from the operator-supplied evidence. **Production is not fixed**, and no remediation is authorized by this document.
