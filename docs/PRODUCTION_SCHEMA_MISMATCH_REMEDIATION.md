# Production schema mismatch — remediation and deployment readiness runbook

## 1. Incident summary

Reported production failure:

```text
django.db.utils.ProgrammingError:
column profiles.status does not exist
```

Source-level root cause:

- `Profile` is an unmanaged Django model (`managed = False`, `db_table = "profiles"`) that expects `public.profiles.status`.
- The Supabase SQL migrations, not Django migrations, own `public.profiles`.
- `0011_registration_workflow.sql` introduces `profiles.status`; `0012_active_rls_roles.sql` depends on it.
- Therefore the failing database session could not see `profiles.status` at failure time. The repository cannot prove why: the hosted schema may have been pre-`0011`, partially migrated, restored from an older snapshot, or the failing process may have connected to a different target.

**Hosted state:** `UNKNOWN`. No hosted database was contacted from this workspace. This document does not authorize or perform any migration, deployment, restore, or configuration change.

Related documents:

- `docs/PRODUCTION_SCHEMA_MISMATCH_INVESTIGATION.md` — strictly read-only catalog script and result labels.
- `docs/STAGING_MIGRATION_VERIFICATION_RUNBOOK.md` — staging-only migration verification steps.
- `supabase/migrations/0011_registration_workflow.sql`
- `supabase/migrations/0012_active_rls_roles.sql`

## 2. Result and action labels

### Result labels

| Label | Meaning |
|---|---|
| `PASS` | Observed state matches the expected contract. |
| `FAIL` | Expected object/state is observed and is wrong or unsafe. |
| `UNKNOWN` | Visibility or evidence is insufficient. Never treat as proof of absence. |
| `NOT APPLICABLE` | Check is intentionally outside the classified state. |
| `STOP — HUMAN REVIEW REQUIRED` | A safety gate needs human review before any action beyond read-only checks. |

### Action labels

| Label | Meaning |
|---|---|
| `READ-ONLY` | SELECT-only observation or repository/local check. Safe to repeat. |
| `STAGING MUTATION` | Changes an explicitly backed-up staging database. Requires named human approval before execution. Never use production credentials, JWTs, data, or users. |
| `PRODUCTION MUTATION — REQUIRES EXPLICIT APPROVAL` | Any hosted production change: migration, restore, role/grant change, config change, restart, or deployment. Not authorized by this document. |

## 3. Non-negotiable safety gates

1. `READ-ONLY` — Positively identify the target using at least two independent facts from investigation query V0 and deployment evidence. Ambiguous or production-looking identity is `STOP — HUMAN REVIEW REQUIRED`.
2. `READ-ONLY` — Record a verified backup/snapshot identifier and retention state for the target before any mutation. Missing proof is `STOP — HUMAN REVIEW REQUIRED`.
3. `READ-ONLY` — Confirm the deployed code revision matches the repository revision whose migrations and tests are being reviewed.
4. `READ-ONLY` — Run the complete investigation script and label every result. Do not use ledger rows as schema proof.
5. `STAGING MUTATION` — Reproduce and remediate on staging first. Do not use production data or secrets.
6. `PRODUCTION MUTATION — REQUIRES EXPLICIT APPROVAL` — Obtain written human approval naming the case, target, approver, change window, and rollback plan.

**Never** do the following:

- add only `profiles.status` and declare the incident resolved;
- blindly rerun `0011` or `0012`;
- weaken RLS, JWT verification, trusted-session checks, or grants to make auth succeed;
- grant broad roles/`PUBLIC` access;
- convert the database error into a successful authentication or a 403 account-status response;
- treat local test success, ledger rows, or `UNKNOWN` catalog visibility as hosted proof;
- use production credentials, JWTs, or user data in staging;
- commit, push, deploy, or restore from this workspace.

## 4. Preflight — `READ-ONLY`

### 4.1 Identity

Run investigation query V0. Compare, without printing connection strings or secrets:

- database name;
- pooler host/project reference from independently recorded deployment evidence;
- `current_user` and `session_user`;
- recovery state.

Record `PASS` only when at least two facts match the intended target. Otherwise record `STOP — HUMAN REVIEW REQUIRED`.

### 4.2 Backup and restore proof

Record these operator-supplied facts; do not invent them:

| Item | Required value |
|---|---|
| Backup/snapshot identifier | `<OPERATOR_SUPPLIED>` |
| Backup timestamp | `<OPERATOR_SUPPLIED>` |
| Verified restore target | staging only |
| Restore drill result | `<OPERATOR_SUPPLIED: PASS / FAIL / NOT RUN>` |
| Retention window | `<OPERATOR_SUPPLIED>` |

A backup that has not been demonstrated restorable is `UNKNOWN`, not `PASS`.

### 4.3 Source revision

Record the approved repository revision and confirm that the deployed service uses the same revision. A mismatch is `STOP — HUMAN REVIEW REQUIRED` because the application may expect a different schema contract.

### 4.4 Safe diagnostics

After the application change in this branch, server logs may contain structured fields such as:

- `auth_db_error_class`
- `auth_db_sqlstate`
- `auth_db_schema_diagnostics`

These fields are allowlisted metadata. Clients still receive only the generic `internal_error` response. Do not paste raw exception text, tokens, connection strings, or environment values into tickets.

## 5. Staging inspection — `READ-ONLY`

1. Use an explicitly identified staging target and staging-only credentials.
2. Run the full read-only script in `docs/PRODUCTION_SCHEMA_MISMATCH_INVESTIGATION.md`.
3. Label each result with `PASS`, `FAIL`, `UNKNOWN`, `NOT APPLICABLE`, or `STOP — HUMAN REVIEW REQUIRED`.
4. Review gated queries V2, V3b, and V15 only after their prerequisites are reviewed.
5. Cross-check policies, grants, roles, and trusted-session behavior with `docs/STAGING_MIGRATION_VERIFICATION_RUNBOOK.md`.
6. Classify the state using the decision table below. Do not mutate staging until the case is classified and approved.

Staging PASS results are evidence about staging only. They are never production verification.

## 6. Cases A–F decision table

| Case | Observed state | Interpretation | Required action | Production gate |
|---|---|---|---|---|
| **A — fully aligned** | V4 `status` `PASS`; V5 all listed objects present; V9/V10 function and ACL checks `PASS`; V11/V12/V13/V14 `PASS`; V15 allowed statuses only; staging auth smoke `PASS`. Ledger rows, if visible, agree. | Schema and security contract are present. The reported error is not reproducible in this target; it may belong to an earlier deployment window or a different database. | `READ-ONLY`: capture evidence, confirm target identity, and review safe diagnostic fields from the incident. No migration. | `READ-ONLY` production verification only. No mutation unless a new failure is reproduced on the confirmed production target. |
| **B — `0011` present, `0012` missing/incorrect** | V4 `PASS`; V5 `0011` tables/functions present; V9 active predicate `FAIL` or helper definitions are role-only; V2 may lack `0012`. | Account status exists in the schema, but RLS helpers do not enforce `active`. This can allow inactive accounts through database-level policies. | `STAGING MUTATION`: after backup proof, apply only the reviewed `0012` forward-fix migration, then rerun V4–V15 and auth/RLS verification. Do not rerun `0011`. | `PRODUCTION MUTATION — REQUIRES EXPLICIT APPROVAL`: apply `0012` only, after staging `PASS` and named approval. |
| **C — `profiles.status` missing / pre-`0011`** | V4 `status` = `FAIL — COLUMN MISSING`; related `0011` objects may be `UNKNOWN`/`FAIL`; runtime reproduction yields the reported error. | This matches the reported root condition: the target does not have the `0011` schema contract. | `STAGING MUTATION`: restore staging to a verified checkpoint if needed, then apply `0011` followed by `0012` in order. Never add only the column. | `PRODUCTION MUTATION — REQUIRES EXPLICIT APPROVAL`: apply the reviewed ordered migrations or restore, with rollback plan. No blind rerun of `0011`. |
| **D — ledger/schema disagreement** | V2 records `0011`/`0012`, but V4/V5/V6/V9 show missing or mismatched objects; or ledger visibility is `UNKNOWN`. | Ledger is not schema proof. Possible causes include partial application, tooling-specific version labels, restore from an older snapshot, or wrong target. | `STOP — HUMAN REVIEW REQUIRED`: gather migration history, backup lineage, deployment logs, and operator evidence. No staging mutation until classified. | `PRODUCTION MUTATION — REQUIRES EXPLICIT APPROVAL`: only after a separately reviewed forward-fix plan. |
| **E — identity or catalog visibility unresolved** | V0 not independently confirmed; V1/V3a ledger not visible; V13 roles `UNKNOWN`; V15 zero rows under RLS; or any gate is ambiguous. | Insufficient evidence to classify. `UNKNOWN` must not be converted into object-absence claims. | `STOP — HUMAN REVIEW REQUIRED`: obtain approved privileged read-only evidence and re-run the investigation. No mutation. | No production action. Any later mutation requires full approval. |
| **F — partial or unsafe security state** | Any of: V6 constraint missing, definition mismatch, or unknown catalog visibility (present-not-validated is a review state; present-validated is acceptable when the definition matches); V9/V10 default/implicit or explicit `PUBLIC` `EXECUTE`; V11 RLS disabled or policy missing; V12 unexpected explicit table/column grant or incomplete grant visibility; V13 wrong role attributes/membership; V14 owner mismatch. | Schema may exist, but the trusted access model is broken. A successful auth response would not make this safe. | `STOP — HUMAN REVIEW REQUIRED`: classify using catalog ACLs and owner evidence. `STAGING MUTATION` only via reviewed restore/forward fix that preserves RLS, JWT verification, and least privilege. | `PRODUCTION MUTATION — REQUIRES EXPLICIT APPROVAL`: security remediation first; do not weaken checks or grants. |

## 7. Migration order and transaction behavior

### 7.1 `0011_registration_workflow.sql`

- Introduces `profiles.status`, related lifecycle tables, constraints, indexes, triggers, functions, RLS policies, and grants.
- Contains no wrapping transaction. A failure can leave a partial state.
- Includes a `bdr_api` role bootstrap/repair. Rerunning it can alter role attributes and can reset intentionally validated `NOT VALID` constraints.
- **Do not blindly rerun.** Case C or D requires a reviewed restore or forward-fix plan.

### 7.2 `0012_active_rls_roles.sql`

- Requires `profiles.status`; it is not a standalone fix for a missing column.
- Wraps changes in `BEGIN`/`COMMIT`, so an unsuccessful application should roll back. Verify rather than assume.
- Replaces role helper bodies with active-status-enforcing definitions.
- Apply only after `0011` is confirmed complete.

### 7.3 Required order

```text
backup proof → staging identity → staging investigation → case classification →
staging mutation (if any) → staging verification → approval →
production mutation (if any) → production read-only verification → monitoring
```

## 8. Staging remediation procedure — `STAGING MUTATION`

Only after Case B or C is confirmed, backup proof is recorded, and a named operator approves the staging change:

1. Freeze unrelated writes to staging during the window.
2. Use staging-only credentials and a session whose identity was confirmed by V0.
3. If the staging state is partial or unsafe, restore staging from the verified checkpoint rather than hand-repairing objects.
4. Apply the reviewed migration set in the order above:
   - Case B: `0012` only.
   - Case C: `0011`, then `0012`.
5. If any migration fails, stop. Capture the operator-visible error safely and reclassify under Case D or F. Do not rerun blindly.
6. Rerun the entire read-only investigation script and require `PASS` for V4, V5, V6, V8, V9, V10, V11a/V11b, V12a/V12b, V13a/V13b/V13c, and V14. V2/V3 are evidence only; V15 must show allowed statuses under visible rows.
7. Run the local backend test suite and the staging-only smoke checks from `docs/STAGING_MIGRATION_VERIFICATION_RUNBOOK.md`. Local tests never touch staging or production.
8. Record staging result as `PASS`, `FAIL`, or `STOP — HUMAN REVIEW REQUIRED`. Never report it as production verification.

## 9. Recovery and rollback

- Preserve `public.profiles`, `account_events`, `notification_outbox`, `auth_reconciliation`, and audit data. Do not delete smoke-test records as a shortcut.
- Stop any outbox worker before recovery that changes outbox tables or privileges.
- If `0011` is partially applied, prefer a verified restore or reviewed forward fix over manual column/table patching.
- If `0012` fails, verify that its transaction rolled back and that helper definitions are either fully old or fully new; mixed state is Case F.
- If auth still returns `internal_error` after schema verification:
  1. confirm the application revision and database target;
  2. inspect safe diagnostic fields only;
  3. re-run V4 and V9 on the confirmed target;
  4. stop if SQLSTATE `42703` with `public.profiles.status` recurs;
  5. do not restart, redeploy, or change configuration without explicit approval.

## 10. Production deployment readiness

| Check | Status from this workspace |
|---|---|
| Root cause identified from source and reported error | `PASS` |
| Read-only investigation script audited | `PASS` |
| Hosted production catalog state verified | `UNKNOWN` |
| Staging remediation executed and verified | `NOT RUN` |
| Backup/restore proof supplied by operator | `UNKNOWN` |
| Owner/grant/RLS/security contract verified on hosted target | `UNKNOWN` |
| Local backend checks and tests | See final report section E after execution |
| Frontend checks | `NOT APPLICABLE` unless frontend files change |
| Named human approval for any production mutation | `NOT OBTAINED` |
| Production migration/deployment/restore from this workspace | `NOT RUN` |

**Overall production readiness:** `NOT READY`. Readiness cannot be `PASS` until the hosted target is positively identified, staging verification is `PASS`, backup/restore proof is `PASS`, the classified case has an approved plan, and post-deployment monitoring is assigned.

## 11. Approval checklist — `PRODUCTION MUTATION — REQUIRES EXPLICIT APPROVAL`

Complete before any production action:

| Item | Value |
|---|---|
| Classified case | A / B / C / D / E / F: `<OPERATOR_SUPPLIED>` |
| Confirmed target identity evidence | `<OPERATOR_SUPPLIED>` |
| Approved repository revision | `<OPERATOR_SUPPLIED>` |
| Backup identifier and restore proof | `<OPERATOR_SUPPLIED>` |
| Exact migration/forward-fix set | `<OPERATOR_SUPPLIED>` |
| Staging verification result | `<OPERATOR_SUPPLIED>` |
| Rollback plan and owner | `<OPERATOR_SUPPLIED>` |
| Change window | `<OPERATOR_SUPPLIED>` |
| Named approver and timestamp | `<OPERATOR_SUPPLIED>` |
| Post-change monitoring owner | `<OPERATOR_SUPPLIED>` |

No placeholder may remain unresolved at the approval gate.

## 12. Post-change monitoring — `READ-ONLY`

After an explicitly approved production change:

- track `internal_error` rate and `/auth/me` 500 responses;
- look for server-side `auth_db_sqlstate = 42703` and `auth_db_schema_diagnostics = public.profiles.status`;
- confirm no database details appear in client responses;
- confirm 401/403 rates remain consistent with expected token and account-status behavior;
- re-run the read-only investigation script on the confirmed target and label results;
- stop and escalate if any RLS, grant, role, or owner check regresses.

Monitoring data must be handled as operational metadata. Do not copy tokens, JWTs, connection strings, passwords, keys, or raw environment values into tickets.
