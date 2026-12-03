# Staging Read-Only Investigation — Execution Checklist (V0–V15)

## Purpose

Operator-controlled checklist for running the hardened read-only verification script in
[`PRODUCTION_SCHEMA_MISMATCH_INVESTIGATION.md`](PRODUCTION_SCHEMA_MISMATCH_INVESTIGATION.md)
against an **authorized, backed-up staging database only**.

This checklist is documentation. Creating or following it does not authorize any database
change. It does not prove staging or production schema correctness, and staging results are
never production verification.

- **Investigation status:** NOT STARTED / NOT VERIFIED from the repository workspace.
- **Production status:** **NOT APPLIED / NOT VERIFIED** unless independently evidenced by an
  authorized operator.
- **Operation class:** `READ-ONLY` (`SELECT` / `WITH ... SELECT` only).

## Safety boundaries (read before opening any SQL session)

1. Do not connect to production, Render, or a production Supabase project. Do not use production
   credentials, JWTs, users, data, mailboxes, or project identifiers.
2. Do not execute SQL, migrations, DDL, DML, `GRANT`, `REVOKE`, `SET`, `RESET`, `DO`, `CALL`, or
   any transaction/write in this stage. The investigation script is `SELECT`/`WITH` only.
3. Do not modify database configuration, environment variables, or connection settings.
4. Do not blindly rerun `0011_registration_workflow.sql` or `0012_active_rls_roles.sql`.
5. Do not add an isolated `profiles.status` column or any partial schema fix.
6. Do not inspect, modify, or print `.kilo/` contents or secrets.
7. **Never treat `UNKNOWN` as `PASS`.** `UNKNOWN` is not proof of absence and not proof of safety.
8. Do not print connection strings, passwords, tokens, JWTs, service-role keys, or raw environment
   values in results, tickets, screenshots, or chat.

If any rule cannot be met, stop and escalate as `STOP — HUMAN REVIEW REQUIRED`.

## 1. Prerequisites to verify before opening the staging SQL session

Record these before running V0. Missing or ambiguous evidence is a stop, not an assumption.

| # | Prerequisite | Evidence to record | Stop if |
|---|---|---|---|
| P1 | Authorized staging target | Recorded `<STAGING_PROJECT_ID>`, environment owner, and explicit approval to run read-only checks | Target is ambiguous, production-looking, or approval is missing |
| P2 | Staging-only credentials/session | Confirmation the login belongs to staging and is approved for read-only catalog inspection | Any production credential or session is possible |
| P3 | Independent identity facts | At least two recorded facts (database name, pooler host/project ref, role) from deployment records, compared later with V0 | Fewer than two independent facts or they conflict |
| P4 | Approved source revision | Repository revision under review and confirmation the deployed staging service matches it | Revision mismatch or unknown |
| P5 | Backup/restore proof | Backup/snapshot identifier, timestamp, retention, verified restore target (staging only), restore drill result | Missing proof or restore path unknown (record `UNKNOWN`, not `PASS`) |
| P6 | Trusted migration owner name | Approved `<TRUSTED_MIGRATION_OWNER>` for V14 owner comparison | Owner unknown; do not invent one |
| P7 | Placeholder readiness | Confirmed replacements for `<TRUSTED_MIGRATION_OWNER>` only. V0–V13, V15 need no owner placeholder | Placeholder would be guessed or left literal in V14 |
| P8 | Read-only session capability | Confirmation the session can read `pg_catalog`, `information_schema`, and `supabase_migrations` if visible | Catalog visibility is expected to be insufficient and cannot be escalated safely |
| P9 | Query execution method | One statement at a time, unmodified text from the investigation document, output captured without secrets | Ad-hoc edits, combined writes, or “helpful” fixes are planned |
| P10 | Rollback/stop ownership | Named operator and reviewer; agreed stop/escalation path | No owner for stopping or escalating |

V2, V3b, and V15 additionally require their in-document gates (Section 3).

## 2. Evidence capture standard (use for every query)

Capture, per query:

- query ID and exact query revision/date;
- target identity confirmation reference (not a connection string);
- execution timestamp and session role (`current_user` / `session_user`);
- full result rows, including NULLs and label columns;
- the operator’s label: `PASS` / `FAIL` / `UNKNOWN` / `NOT APPLICABLE` / `STOP — HUMAN REVIEW REQUIRED`;
- the expected-vs-observed statement for any non-PASS row;
- whether catalog visibility was sufficient (`yes` / `no` / `partial`);
- redaction note confirming no secret or connection string was captured.

Recommended per-query record format:

```text
Query: V<n>
Run at (UTC):
Session role: current_user=<...>, session_user=<...>
Gate satisfied: <V1/V3a/V5 or N/A>
Observed summary: <one line>
Rows / labels: <attached or pasted result>
Classification: PASS | FAIL | UNKNOWN | NOT APPLICABLE | STOP
Why: <expected vs observed>
Visibility: sufficient | partial | insufficient
Secrets check: no secrets captured
```

## 3. Gates and dependencies (must be honored exactly)

| Query | Gate / dependency | Do not run until |
|---|---|---|
| V0 | None, but it must be reviewed first | Never run gated queries before V0 identity review is complete and PASS |
| V1 | None | — |
| V2 | **Gated on V1** | V1 shows non-null `ledger_table` and `ledger_visibility_result = PASS — LEDGER READABLE` |
| V3a | None | — |
| V3b | **Gated on V3a** | V3a shows non-null `django_migrations_table` and `django_ledger_visibility_result = PASS — DJANGO LEDGER READABLE` |
| V4–V14b | V0 identity PASS | — |
| V14a/V14b | Approved `<TRUSTED_MIGRATION_OWNER>` (P6) | Placeholder is replaced with the approved owner, never guessed |
| V15 | **Gated on V5** | V5 confirms `public.profiles` is present (not `UNKNOWN — OBJECT NOT VISIBLE`) |

Interpretation dependencies (not execution gates):

- Read **V9 + V10 + V12a/V12b together.** V9 reports effective/inherited privileges; V10 reports
  explicit function ACL entries; V12 reports table/column grants. Inherited membership is not a
  direct grant.
- Read **V6 definition results with V5 presence results.** A missing table invalidates V6 rows.
- Read **V4 with V5.** V4 can prove a missing `status` column only when `profiles` is visible.
- Read **V2 with V4–V15.** Ledger rows are never schema proof.

## 4. Execution checklist — every query V0–V15

Mark each as `PASS`, `FAIL`, `UNKNOWN`, `NOT APPLICABLE`, or `STOP — HUMAN REVIEW REQUIRED`.
Never infer PASS from fewer rows, empty output, or missing visibility.

### V0 — Identity and environment facts

- Run first.
- Capture: `database_name`, `current_role`, `session_login_role`, `server_address`,
  `server_port`, `server_version_num`, `in_recovery`.
- Compare at least two facts with independently recorded deployment evidence (P3).
- **STOP** if any identifier is production-looking, if facts conflict, or fewer than two facts
  match. Do not continue to any other query, including gated queries.
- Do not capture or print connection strings or secrets.

### V1 — Supabase ledger visibility

- Run after V0 PASS.
- Capture: `ledger_table`, `ledger_visibility_result`.
- `PASS` only when `ledger_visibility_result = PASS — LEDGER READABLE`.
- `UNKNOWN — LEDGER TABLE NOT VISIBLE` / `UNKNOWN — LEDGER NOT READABLE` is not proof the ledger
  is empty or absent. Record `UNKNOWN`; V2 stays closed unless the gate is met.

### V2 — Supabase ledger rows for `0011`/`0012` (gated)

- **Gate:** V1 PASS as above.
- If the gate is not met, record `NOT APPLICABLE` (gate not satisfied) and do not run V2.
- Capture: `version`, `applied_at`, `ledger_result` for each row; also record zero-row outcome.
- Ledger presence is not proof of applied objects; absence is not proof of absence.
- **STOP** if ledger and schema evidence disagree and cannot be reconciled after V4–V15.

### V3a — Django ledger visibility

- Run after V0 PASS.
- Capture: `django_migrations_table`, `django_ledger_visibility_result`.
- This ledger does not own Supabase domain migrations. `UNKNOWN` is not absence proof.

### V3b — Django ledger rows (gated)

- **Gate:** V3a `PASS — DJANGO LEDGER READABLE`.
- If the gate is not met, record `NOT APPLICABLE` and do not run V3b.
- Capture: `app`, `name`, `applied` rows; record zero rows if applicable.
- Do not use Django ledger rows as evidence that `0011`/`0012` are applied.

### V4 — Exact `profiles` column contract

- Run after V0 PASS.
- Capture every expected column: `column_name`, expected/observed type, nullability, expected/observed
  default, and `result`.
- `PASS` only when existence, exact type, nullability, and default all match.
- Missing `profiles` = every row `UNKNOWN — TABLE NOT VISIBLE`; missing `status` =
  `FAIL — COLUMN MISSING`.
- `FAIL — TYPE MISMATCH`, `FAIL — NULLABILITY MISMATCH`, `FAIL — DEFAULT MISSING`,
  `FAIL — UNEXPECTED DEFAULT`, `FAIL — DEFAULT MISMATCH` are schema mismatches. Do not explain
  them away.
- **STOP** before proposing any change; this is core evidence for the incident.

### V5 — Related object existence

- Run after V0 PASS.
- Capture: `kind`, `object_name`, `observed_object`, `result` for all tables/functions in the query.
- `PASS — OBJECT PRESENT` only when observed object is non-null.
- Any `UNKNOWN — OBJECT NOT VISIBLE` prevents a clean schema conclusion. Do not treat it as
  absence without privileged confirmation.
- **STOP** for incomplete `0011`/`0012` object sets once visibility is confirmed.

### V6 — Constraints and validation state

- Run after V0 PASS and after V5 confirms the relevant tables are visible.
- Capture per constraint: `observed_definition`, `is_validated`, `presence_result`,
  `definition_result`, `validation_state`, `result`.
- `PASS — CONSTRAINT PRESENT AND VALIDATED` and `PASS — CONSTRAINT PRESENT BUT NOT VALIDATED`
  are both acceptable when the definition matches. A validated `NOT VALID` constraint is a
  legitimate stronger state, not a failure.
- `FAIL — CONSTRAINT MISSING` or `FAIL — CONSTRAINT DEFINITION MISMATCH` is a schema failure.
  Do not silently accept a mismatched definition because validation is acceptable.
- `UNKNOWN — CATALOG VISIBILITY / TABLE NOT VISIBLE` / `UNKNOWN — CATALOG VISIBILITY` requires
  privileged confirmation; do not convert to PASS or FAIL by assumption.
- Compare observed definitions with `0011_registration_workflow.sql` without executing it.

### V7 — Indexes and predicates

- Run after V0 PASS.
- Capture: `table_name`, `index_name`, `predicate_hint`, `observed_schema`, `observed_table`,
  `indexdef`, `result`.
- `PASS` only when the named index is visible. `UNKNOWN — INDEX NOT VISIBLE` is not absence
  proof.
- Missing `profiles_pending_email_unique` may indicate partial `0011` or a duplicate-data
  blocker; record it, do not fix it in this stage.

### V8 — Triggers

- Run after V0 PASS.
- Capture: `table_name`, `trigger_name`, `observed_trigger`, `definition`, `result`.
- Confirm BEFORE UPDATE `set_updated_at()` semantics from `definition`.
- `UNKNOWN — TABLE NOT VISIBLE` / `FAIL — TRIGGER MISSING` require classification; do not infer
  trigger absence from an empty result.

### V9 — Function metadata, effective privileges, role existence

- Run after V0 PASS.
- Capture per function: `function_signature`, `identity_arguments`, `expected_group`, `owner`,
  `security_definer`, `settings`, `definition`, all `*_exists` flags, `definer_result`,
  `search_path_result`, `active_predicate_result`, `acl_state_result`, `public_execute_result`,
  and the role-specific effective privilege columns.
- `PASS` requires: expected definer/search path; active predicate present for helpers; expected
  effective grants; no effective PUBLIC EXECUTE.
- `proacl IS NULL` = `FAIL — DEFAULT ACL (IMPLICIT PUBLIC EXECUTE)`; this is not an explicit
  PUBLIC grant, but it is still unsafe for the expected contract.
- Missing roles (`*_exists = false`, NULL privilege columns) are `UNKNOWN`, not proof of absence.
- Do not confuse effective/inherited privileges with direct explicit grants; V10 supplies the
  explicit view.

### V10 — Explicit EXECUTE ACL entries

- Run after V0 PASS.
- Capture: `function_signature`, `expected_group`, `acl_state_result`,
  `explicit_execute_grantees`, `explicit_public_execute`.
- Expected: guard and five workflow functions have explicit grantee `bdr_api` only; four helpers
  have explicit `authenticated`, `service_role`, and no direct `bdr_api`.
- `<NONE>` with `PASS — EXPLICIT ACL` means no explicit EXECUTE ACL rows; compare with V9
  effective privileges rather than assuming no access.
- `FAIL — DEFAULT ACL` means implicit/default ACL, not an explicit PUBLIC entry.
- An explicit `PUBLIC`/browser grantee is a failure and a security finding.

### V11a — RLS flags

- Run after V0 PASS.
- Capture: `table_name`, `observed_table`, `rls_enabled`, `result`.
- `PASS` only when RLS is enabled. `UNKNOWN — TABLE NOT VISIBLE` requires follow-up.
- RLS disabled on a protected table is `FAIL — RLS DISABLED`; stop before any remediation
  proposal that would weaken protections.

### V11b — Policies

- Run after V0 PASS.
- Capture: `table_name`, `policy_name`, `observed_policy`, `policy_roles`, `command`,
  `using_expression`, `with_check_expression`, `result`.
- `PASS` only when the named policy is visible. `FAIL — POLICY MISSING` and UNKNOWN rows are
  security findings; do not assume a policy from a role-only check.

### V12a — Expected table/column grants

- Run after V0 PASS.
- Capture: `table_name`, `grantee`, `column_name`, `expected_privilege`, `observed_privilege`,
  `result` for every expected row.
- `PASS` only where the expected grant is observed.
- `UNKNOWN — TABLE NOT VISIBLE`, `UNKNOWN — ROLE NOT VISIBLE OR ABSENT`, and
  `UNKNOWN — GRANT NOT VISIBLE` are not PASS. They may reflect catalog visibility limits; record
  them and escalate for privileged confirmation before closing the grant review.
- Confirm `authenticated` has table `SELECT` on `profiles` and column `UPDATE` only on
  `full_name`; unexpected column grants are covered by V12b.

### V12b — Unexpected explicit table/column grants

- Run after V0 PASS.
- Capture the summary row and any `FAIL — UNEXPECTED EXPLICIT GRANT` rows, including `grant_scope`
  (`table`/`column`), `grant_source` (`explicit_acl`), `grantee`, `column_name`, `privileges`.
- Expected summary: `PASS — NO UNEXPECTED EXPLICIT GRANTS FOR VISIBLE TARGETS`.
- If summary is `UNKNOWN — TARGET VISIBILITY INCOMPLETE; NO-ROW PASS NOT ALLOWED`, the grant
  review is not closed. Do not record PASS.
- Treat explicit ACL entries only; inherited role membership is not an unexpected object grant.
- Any unexpected grant involving `PUBLIC`, `anon`, `service_role`, `bdr_api`, or `authenticated`
  is a security finding and a stop for remediation planning until confirmed.

### V13a — Role attributes

- Run after V0 PASS.
- Capture: `expected_role`, `result`, `rolcanlogin`, `rolinherit`, `rolsuper`, `rolbypassrls`,
  `rolreplication`.
- `bdr_api` expected: LOGIN, NOINHERIT, non-superuser, NOBYPASSRLS, NOREPLICATION.
- `UNKNOWN — ROLE NOT VISIBLE OR ABSENT` is diagnostic, not absence proof. Attribute mismatch is
  `FAIL — ROLE ATTRIBUTE MISMATCH`.

### V13b — `bdr_api` → `authenticated` membership

- Run after V0 PASS.
- Capture: `member_role`, `target_role`, `result`.
- `PASS` only when membership is visible.
- `UNKNOWN — ROLE NOT VISIBLE OR ABSENT` and `FAIL — MEMBERSHIP NOT VISIBLE OR ABSENT` require
  review; do not assume membership.

### V13c — `bdr_api` USAGE on `public`

- Run after V0 PASS.
- Capture: `bdr_api_role`, `public_schema`, `result`.
- `PASS` only when USAGE is effective.
- Missing role/schema is `UNKNOWN`; missing usage is `FAIL — USAGE NOT VISIBLE OR ABSENT`.

### V14a — Table ownership

- Run after V0 PASS and P6 (approved owner).
- Replace `<TRUSTED_MIGRATION_OWNER>` with the approved owner only.
- Capture: `table_name`, `owner`, `result`.
- `PASS` only when owner equals the approved owner. `UNKNOWN — TABLE NOT VISIBLE` and
  `FAIL — OWNER MISMATCH` require review.
- Owner-implicit rights are not enumerated here; do not use this result as a full privilege model.

### V14b — Function ownership

- Run after V0 PASS and P6.
- Replace `<TRUSTED_MIGRATION_OWNER>` with the approved owner only.
- Capture: `function_signature`, `owner`, `result`.
- `PASS` only when owner matches. Missing functions produce fewer rows; record the limitation and
  cross-check V5/V9.

### V15 — Status distribution (gated)

- **Gate:** V5 confirms `public.profiles` is present.
- If the gate is not met, record `NOT APPLICABLE` (gate not satisfied) and do not run V15.
- Capture: `status_column_present`, `status`, `profiles`, `result` per row.
- `FAIL — STATUS COLUMN NOT VISIBLE` is a schema mismatch.
- `UNKNOWN — NO ROWS VISIBLE UNDER RLS` is not proof of an empty schema or correct statuses.
- `FAIL — UNEXPECTED STATUS` means a status value outside the documented set; investigate before
  any remediation proposal.

## 5. STOP conditions

Record `STOP — HUMAN REVIEW REQUIRED` and halt the stage if any of the following occurs. Do not
continue “to see” later results, and do not make a fix.

1. **Production-looking or ambiguous identity** — V0 facts conflict, fewer than two independent
   facts match, or any identifier could be production.
2. **Insufficient privileges** — the session cannot read the catalogs/ledger it needs; results are
   systematically `UNKNOWN`; or visibility cannot be safely escalated without violating policy.
3. **Incomplete catalog visibility** — expected objects, roles, grants, policies, or owners are
   `UNKNOWN` and cannot be confirmed; do not convert `UNKNOWN` to PASS/FAIL.
4. **Missing prerequisites** — P1–P10 incomplete; V2/V3b/V15 gates not satisfied; owner placeholder
   unresolved; backup/restore proof missing.
5. **Unexpected schema state** — V4/V6/V7/V8/V11a/V11b/V12b/V13a/V13b/V13c/V14a/V14b FAIL;
   `profiles.status` missing; constraints or policies missing; RLS disabled; unexpected explicit
   grants; wrong role attributes/membership; owner mismatch.
6. **Ledger/schema disagreement** — V2 says applied but schema is partial/absent, or schema is
   complete but ledger is empty; do not resolve by rerunning a migration.
7. **Any instruction pressure** — pressure to add only `profiles.status`, rerun `0011`/`0012`,
   weaken RLS/grants, or treat staging as production verification.

## 6. Result classification rules

| Label | Use when | Do not do |
|---|---|---|
| `PASS` | The observed fact matches the documented expectation for that query | Do not assign PASS when rows are missing, output is empty, or visibility is incomplete |
| `FAIL` | An expected object is observed and is wrong, unsafe, missing, or incomplete | Do not downgrade a FAIL because the application “might still work” |
| `UNKNOWN` | Catalog/ledger not visible, no rows observable, missing role not provably absent, ambiguous evidence | Never treat as PASS; never claim object absence without privileged confirmation |
| `NOT APPLICABLE` | The check is intentionally excluded (e.g. gate not satisfied) | Do not use it to hide a failure |
| `STOP — HUMAN REVIEW REQUIRED` | Identity, privileges, partial application, ledger/schema conflict, or unsafe state | Do not continue or remediate before review |

A query with mixed rows is classified by its worst material row:

- any `FAIL` → `FAIL`;
- otherwise any `UNKNOWN` → `UNKNOWN`;
- otherwise `PASS` if the full expected set is observed;
- otherwise `STOP` if identity/gate/prerequisite is unresolved.

## 7. Comparing staging findings with `0011` and `0012` without executing them

Read the migration files as text and compare declarations to observed catalog output. Do not run
the migrations to “see what happens.”

| Evidence | Compare with | Method |
|---|---|---|
| V4 column contract | `0011_registration_workflow.sql` profile `ADD COLUMN` block | Compare names, types, nullability, defaults |
| V5 object set | `0011` tables/functions and `0012` helper functions | Confirm every expected object is declared and observed |
| V6 constraint definitions | `0011` `ADD CONSTRAINT` definitions | Compare observed normalized definition text to source intent; validated `NOT VALID` is acceptable |
| V7 indexes | `0011` `CREATE [UNIQUE] INDEX` statements | Compare index names and predicates |
| V8 triggers | `0011` trigger for profiles; earlier migrations for donors/requests | Compare trigger timing/function |
| V9/V10 function metadata and ACLs | `0011` guard/workflow function definitions/grants; `0012` helper definitions/grants | Compare owner/definer/search path/body and explicit grantees |
| V11a/V11b RLS and policies | `0005` policies plus `0011` new-table policies | Compare named policies, roles, commands, expressions |
| V12a/V12b grants | `0005` table/column grants and `0011` table grants | Compare expected grants and unexpected explicit ACL entries |
| V13a/V13b/V13c roles | `0011` `bdr_api` bootstrap; `0001`/setup role definitions | Compare attributes, membership, schema USAGE |
| V14a/V14b owners | Approved `<TRUSTED_MIGRATION_OWNER>` and deployment records | Compare observed owner names only |
| V15 statuses | `0011` status constraint values | Compare observed status set |

Migration-order facts to preserve:

- `0011` introduces `profiles.status` and the `0011` objects/functions.
- `0012` must be applied **after** `0011`; it depends on `profiles.status` and replaces helper
  bodies to require `status = 'active'`.
- A correct `0012` does not remove `0011` columns, constraints, policies, or grants.
- Do not compare migration source formatting byte-for-byte with `pg_get_functiondef`; compare
  semantics.

## 8. Evidence required before preparing any separate remediation proposal

Do not draft or request approval for a remediation proposal until all of the following are
captured and reviewed:

1. **Complete labeled V0–V15 results**, with every query either PASS, FAIL, UNKNOWN,
   NOT APPLICABLE, or STOP, and a reason for each non-PASS row.
2. **Identity proof** for the staging target: at least two independent facts plus the operator’s
   confirmation; production remains explicitly out of scope.
3. **Privilege/visibility statement** for every `UNKNOWN` row, including whether a privileged
   confirmation was obtained. Unresolved `UNKNOWN` means no remediation proposal.
4. **Backup/restore proof** (P5) and application revision compatibility (P4), even for a later
   staging change proposal.
5. **Exact schema/security deltas**: missing/wrong columns, constraints, indexes, triggers,
   functions, policies, grants, roles, memberships, or owners, each tied to observed evidence.
6. **Migration/history reconciliation**: V2/V3 ledger evidence and operator migration history,
   with ledger/schema disagreements classified rather than guessed.
7. **Failure classification** using the remediation document’s case model (A–F) or an explicit
   “unclassified — needs review,” with the staging-only scope and no production claim.
8. **Stop-condition review**: confirmation that no production-looking identity, unsafe privilege
   state, or unresolved visibility remains.

Only then may a separate, reviewed remediation proposal be prepared. This checklist does not
authorize applying `0011`/`0012`, adding a column, changing grants/RLS, or touching production.

## 9. Sign-off

```text
Operator:
Reviewer:
Staging project identifier:
Target identity evidence (>=2 facts):
Source revision:
Backup timestamp / restore target:
Investigation script revision/date:
V0 result:
V1 result:
V2 result / gate:
V3a result:
V3b result / gate:
V4 result:
V5 result:
V6 result:
V7 result:
V8 result:
V9 result:
V10 result:
V11a result:
V11b result:
V12a result:
V12b result:
V13a result:
V13b result:
V13c result:
V14a result:
V14b result:
V15 result / gate:
Overall classification: PASS | FAIL | UNKNOWN | STOP — HUMAN REVIEW REQUIRED
Production statement: NOT APPLIED / NOT VERIFIED (staging evidence only)
Notes / escalations:
```

## 10. No-execution confirmation

This checklist was prepared from repository documentation and migration sources only.

- No database, staging, production, Supabase, or Render environment was accessed.
- No SQL, migration, DDL, DML, grant, revoke, or configuration change was executed.
- No `.kilo/` content or secret was inspected.
- No commit, push, or deployment was performed.
