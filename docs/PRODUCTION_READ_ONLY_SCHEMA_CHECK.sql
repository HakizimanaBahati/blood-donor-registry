-- ============================================================================
-- Blood Donor Registry — production read-only schema check
-- ============================================================================
--
-- PURPOSE
--   Determine why the production authenticated profile lookup fails with
--   PostgreSQL undefined_column for profiles.status, and establish the actual
--   migration/schema/security state before any repair is authorized.
--
-- SAFETY CONTRACT
--   * Every statement in this file is SELECT or WITH ... SELECT only.
--   * No data change, schema change, privilege change, transaction control,
--     role switch, or session configuration statement is present.
--   * This file is review-only until the operator gives explicit written
--     authorization for a named production target.
--   * Results are evidence, not authorization. Do not repair from these results
--     without following docs/PRODUCTION_AUTH_500_RESOLUTION_PLAN.md.
--   * Never paste connection strings, passwords, tokens, or project secrets into
--     a result file. Q0 deliberately omits host names and connection strings.
--
-- RESULT LABELS (record one for every query)
--   PASS              observed value matches the expected contract
--   FAIL              object exists but is wrong, unsafe, or incomplete
--   UNKNOWN           not visible, zero rows, insufficient privilege, or
--                     ambiguous evidence. UNKNOWN is never proof of absence.
--   NOT APPLICABLE    query intentionally skipped by a gate
--
-- EVIDENCE STANDARD
--   For each query record: query id, UTC timestamp, database name from Q0,
--   session_user from Q0, full result set, row count, label, and one-line
--   interpretation. Zero rows and errors are evidence and must be recorded.
--
-- GATES
--   G1  Run Q0 first. If target identity is not confirmed against independent
--       deployment evidence, stop.
--   G2  Run Q2 before interpreting Q3. If more than one relation named profiles
--       is visible, classify search-path ambiguity before drawing conclusions.
--   G3  Run Q8 only if Q7 reports the Supabase ledger readable.
--   G4  Run Q9 only if Q7 reports the Django ledger readable.
--   G5  Run Q20-Q22 only if Q3 confirms status exists and the session can read
--       all profile rows (owner or BYPASSRLS). Otherwise label UNKNOWN.
--
-- ============================================================================


-- ============================================================================
-- Q0 — Identity and environment facts
-- ----------------------------------------------------------------------------
-- Purpose:      Establish which database/session this evidence came from.
-- Privileges:   CONNECT on the database; no table privileges required.
-- Expected:     One row. database_name and session_login_role match the
--               independently recorded production target. in_recovery = false.
-- Interpretation: Compare database_name + session_login_role at minimum against
--               Render/Supabase deployment records. session_login_role is
--               session_user (the login identity); compare it privately to the
--               configured DATABASE_URL username and record only MATCH or
--               MISMATCH. current_role is current_user (effective role); it can
--               change under SET ROLE or inside SECURITY DEFINER functions and
--               is not the configured login identity. Address and port are shown
--               to help distinguish pooler/direct connections; do not copy them
--               into tickets or chat.
-- STOP:         Any mismatch, ambiguous target, in_recovery = true, or an
--               unexpected superuser session used for routine diagnosis.
-- Empty:        Impossible for this query; an error means no usable session.
-- ============================================================================
SELECT
    current_database()                    AS database_name,
    current_user                          AS current_role,
    session_user                          AS session_login_role,
    inet_server_addr()                    AS server_address,
    inet_server_port()                    AS server_port,
    current_setting('server_version_num') AS server_version_num,
    pg_is_in_recovery()                   AS in_recovery;


-- ============================================================================
-- Q1 — Schema and search-path resolution of unqualified "profiles"
-- ----------------------------------------------------------------------------
-- Purpose:      Show how the application's unqualified "profiles" reference is
--               resolved in this session.
-- Privileges:   None beyond CONNECT.
-- Expected:     effective_schemas starts with public (or the configured app
--               schema), configured_search_path is known, resolved_profiles is
--               public.profiles.
-- Interpretation: If resolved_profiles is NULL, no relation named profiles is
--               on the search path. If it names another schema, the application
--               may be reading a different table than the one the migrations
--               target. That is decision-matrix case F.
-- STOP:         resolved_profiles differs from public.profiles, or the search
--               path is not the documented application search path.
-- Empty:        Not possible; current_schemas always returns an array.
-- ============================================================================
SELECT
    current_schemas(false)               AS effective_schemas,
    current_setting('search_path')       AS configured_search_path,
    to_regclass('profiles')              AS resolved_profiles,
    to_regclass('public.profiles')       AS public_profiles;


-- ============================================================================
-- Q2 — Every relation named profiles in every visible schema
-- ----------------------------------------------------------------------------
-- Purpose:      Detect duplicate/conflicting profiles relations and confirm the
--               relation kind and RLS flags of the public one.
-- Privileges:   Read access to pg_class/pg_namespace (normally PUBLIC).
-- Expected:     Exactly one row: public.profiles, relkind r (or p), owned by the
--               trusted migration owner, relrowsecurity = true.
-- Interpretation: More than one row, a non-public schema, relkind v/m/f, a
--               surprising owner, or relrowsecurity = false is a finding.
-- STOP:         More than one visible profiles relation; a view/foreign table;
--               RLS disabled on public.profiles; unexpected owner.
-- Empty:        Inconclusive only if pg_class is not readable (verify with Q19).
--               Otherwise it means no visible profiles relation exists.
-- ============================================================================
SELECT
    n.nspname                                      AS schema_name,
    c.relname                                      AS relation_name,
    c.relkind                                      AS relation_kind,
    c.relowner::regrole                            AS owner_role,
    c.relrowsecurity                               AS rls_enabled,
    c.relforcerowsecurity                          AS rls_forced,
    pg_table_is_visible(c.oid)                     AS visible_in_search_path
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relname = 'profiles'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
ORDER BY n.nspname, c.relname;


-- ============================================================================
-- Q3 — Exact public.profiles column contract
-- ----------------------------------------------------------------------------
-- Purpose:      Determine whether every column the application expects exists
--               with the expected type, nullability, and default.
-- Privileges:   Read access to pg_attribute/pg_attrdef/pg_type.
-- Expected:     One row per expected column, all column_result = PASS.
--               status: character varying(20), NOT NULL, default 'active'.
-- Interpretation: MISSING means the column is absent. FAIL means it exists but
--               differs from the migration contract. status = MISSING is the
--               direct explanation of the production 42703 error. Other missing
--               columns are latent failures in the same code path.
-- STOP:         status missing while earlier lifecycle columns exist (partial
--               0011, case C); any unexpected extra column named status-like;
--               public.profiles itself absent (see Q2).
-- Empty:        If public.profiles is absent, expected rows still appear as
--               MISSING because the query cross joins the expected list.
-- ============================================================================
WITH expected_columns(column_name, expected_type, expected_not_null, expected_default) AS (
    VALUES
        ('id',          'uuid',                     true,  NULL),
        ('full_name',   'character varying(200)',   true,  NULL),
        ('role',        'character varying(20)',    false, NULL),
        ('status',      'character varying(20)',    true,  '''active''::character varying'),
        ('email',       'character varying(320)',   false, NULL),
        ('phone',       'character varying(40)',    false, NULL),
        ('hospital_id', 'uuid',                     false, NULL),
        ('created_at',  'timestamp with time zone', true,  'now()'),
        ('updated_at',  'timestamp with time zone', true,  'now()')
),
target AS (
    SELECT to_regclass('public.profiles') AS profiles_oid
)
SELECT
    e.column_name,
    e.expected_type,
    e.expected_not_null,
    e.expected_default,
    format_type(a.atttypid, a.atttypmod)       AS observed_type,
    a.attnotnull                               AS observed_not_null,
    pg_get_expr(d.adbin, d.adrelid)            AS observed_default,
    a.attnum                                   AS observed_attribute_number,
    CASE
        WHEN a.attnum IS NULL THEN 'MISSING'
        WHEN format_type(a.atttypid, a.atttypmod) = e.expected_type
         AND a.attnotnull = e.expected_not_null
         AND lower(regexp_replace(coalesce(pg_get_expr(d.adbin, d.adrelid), ''), '\s+', '', 'g'))
             = lower(regexp_replace(coalesce(e.expected_default, ''), '\s+', '', 'g'))
        THEN 'PASS'
        ELSE 'FAIL'
    END                                        AS column_result
FROM expected_columns e
CROSS JOIN target t
LEFT JOIN pg_attribute a
       ON a.attrelid = t.profiles_oid
      AND a.attname = e.column_name
      AND a.attnum > 0
      AND NOT a.attisdropped
LEFT JOIN pg_attrdef d
       ON d.adrelid = a.attrelid
      AND d.adnum = a.attnum
ORDER BY a.attnum NULLS LAST, e.column_name;


-- ============================================================================
-- Q4 — Constraints on public.profiles
-- ----------------------------------------------------------------------------
-- Purpose:      Show status/default-related constraints and their validation
--               state, plus all legacy constraints.
-- Privileges:   Read access to pg_constraint.
-- Expected:     profiles_status_valid (c), convalidated = false, definition
--               listing pending/approved/active/rejected/suspended;
--               profiles_role_valid and profiles_role_hospital_consistent also
--               NOT VALID after 0011; profiles_email_format and
--               profiles_phone_format present and NOT VALID;
--               profiles_full_name_not_blank present.
-- Interpretation: Missing lifecycle constraints indicate incomplete 0011.
--               convalidated = true for the NOT VALID constraints is unexpected
--               but not automatically unsafe; record it. A different status
--               value list is a contract failure.
-- STOP:         profiles_status_valid missing while status exists; a constraint
--               permits values outside the documented set; unexpected NOT NULL
--               on role.
-- Empty:        No rows means no visible constraints or no public.profiles;
--               correlate with Q2/Q3 before concluding.
-- ============================================================================
SELECT
    con.conname                                AS constraint_name,
    con.contype                                AS constraint_type,
    con.convalidated                           AS is_validated,
    pg_get_constraintdef(con.oid, true)        AS constraint_definition
FROM pg_constraint con
WHERE con.conrelid = to_regclass('public.profiles')
ORDER BY con.conname;


-- ============================================================================
-- Q5 — Indexes on public.profiles
-- ----------------------------------------------------------------------------
-- Purpose:      Confirm the lifecycle indexes and unique pending-email guard.
-- Privileges:   Read access to pg_index/pg_indexes.
-- Expected:     profiles_email_lower_idx and profiles_pending_email_unique
--               present; the unique index predicate is
--               (email IS NOT NULL AND status = 'pending'); existing role index
--               still present.
-- Interpretation: Missing indexes indicate incomplete 0011. A unique index on a
--               broader predicate could block legitimate data; record it.
-- STOP:         profiles_pending_email_unique exists but has a different
--               predicate than the reviewed migration.
-- Empty:        Inconclusive if pg_catalog is unreadable; otherwise means no
--               visible indexes, which is a failure.
-- ============================================================================
SELECT
    i.schemaname                               AS schema_name,
    i.tablename                                AS table_name,
    i.indexname                                AS index_name,
    i.indexdef                                 AS index_definition
FROM pg_indexes i
WHERE i.schemaname = 'public'
  AND i.tablename = 'profiles'
ORDER BY i.indexname;


-- ============================================================================
-- Q6 — Triggers on public.profiles
-- ----------------------------------------------------------------------------
-- Purpose:      Confirm the updated_at trigger introduced by 0011.
-- Privileges:   Read access to pg_trigger/pg_proc.
-- Expected:     trg_profiles_updated_at, BEFORE UPDATE, FOR EACH ROW,
--               function public.set_updated_at(), enabled (tgenabled = O).
-- Interpretation: Missing trigger means updated_at will not advance on writes.
--               Disabled trigger or a different function is a finding.
-- STOP:         Trigger exists but calls an unexpected function or is disabled.
-- Empty:        No rows means the trigger is absent or the relation is not
--               visible; correlate with Q2.
-- ============================================================================
SELECT
    t.tgname                                   AS trigger_name,
    t.tgenabled                                AS enabled_mode,
    n.nspname                                  AS function_schema,
    p.proname                                  AS function_name,
    pg_get_triggerdef(t.oid, true)             AS trigger_definition
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace cn ON cn.oid = c.relnamespace
JOIN pg_proc p ON p.oid = t.tgfoid
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE c.oid = to_regclass('public.profiles')
  AND NOT t.tgisinternal
ORDER BY t.tgname;


-- ============================================================================
-- Q7 — Migration ledger presence and readability
-- ----------------------------------------------------------------------------
-- Purpose:      Establish whether each ledger can be trusted before reading it.
-- Privileges:   Read access to pg_class; SELECT on the ledger tables.
-- Expected:     Supabase ledger resolves to supabase_migrations.schema_migrations
--               and is readable. Django ledger presence is informational only:
--               Django does not own the Supabase domain schema.
-- Interpretation: NULL ledger_table or not-readable means any subsequent ledger
--               query is gated off. Ledger readability does not prove schema.
-- STOP:         A ledger is readable but its contents contradict Q3/Q10/Q11;
--               classify as case E, do not repair.
-- Empty:        A NULL oid is explicit absence from the search path; verify
--               with to_regclass before treating it as not installed.
-- ============================================================================
WITH ledgers AS (
    SELECT
        'supabase'::text AS ledger_name,
        to_regclass('supabase_migrations.schema_migrations') AS ledger_oid
    UNION ALL
    SELECT
        'django'::text,
        to_regclass('public.django_migrations')
)
SELECT
    l.ledger_name,
    l.ledger_oid,
    c.relkind                                  AS relation_kind,
    CASE
        WHEN l.ledger_oid IS NULL THEN 'UNKNOWN - LEDGER RELATION NOT VISIBLE'
        WHEN c.oid IS NULL THEN 'UNKNOWN - LEDGER RELATION NOT VISIBLE'
        WHEN has_table_privilege(c.oid, 'SELECT') THEN 'PASS - LEDGER READABLE'
        ELSE 'UNKNOWN - LEDGER NOT READABLE'
    END                                        AS ledger_visibility_result
FROM ledgers l
LEFT JOIN pg_class c ON c.oid = l.ledger_oid
ORDER BY l.ledger_name;


-- ============================================================================
-- Q8 — Supabase ledger rows for 0011 and 0012
-- ----------------------------------------------------------------------------
-- GATE: run only when Q7 reports supabase = PASS - LEDGER READABLE.
-- ----------------------------------------------------------------------------
-- Purpose:      Show whether 0011/0012 are recorded and when.
-- Privileges:   SELECT on supabase_migrations.schema_migrations.
-- Expected:     Two rows: versions beginning 0011 and 0012, with applied_at.
-- Interpretation: A missing row never proves the schema object is absent; a
--               present row never proves the schema change completed. Compare
--               with Q3/Q10/Q11. Version strings are tooling-specific.
-- STOP:         Ledger row present for 0011 but Q3 shows status missing (case C
--               or E); ledger row absent but status exists (drift/out-of-band).
-- Empty:        Zero rows means neither version is recorded as visible. That is
--               a ledger observation only, not proof of schema state.
-- ============================================================================
SELECT
    m.version                                  AS ledger_version,
    to_jsonb(m) ->> 'applied_at'               AS applied_at_text,
    to_jsonb(m) ->> 'name'                     AS migration_name,
    CASE
        WHEN m.version LIKE '0011%' THEN '0011_LEDGER_RECORDED'
        WHEN m.version LIKE '0012%' THEN '0012_LEDGER_RECORDED'
        ELSE 'OTHER_LEDGER_VERSION'
    END                                        AS ledger_result
FROM supabase_migrations.schema_migrations m
WHERE m.version LIKE '0011%'
   OR m.version LIKE '0012%'
ORDER BY m.version;


-- ============================================================================
-- Q9 — Django ledger rows
-- ----------------------------------------------------------------------------
-- GATE: run only when Q7 reports django = PASS - LEDGER READABLE.
-- ----------------------------------------------------------------------------
-- Purpose:      Rule out a Django-side migration assumption and document the
--               deployed application migration state.
-- Privileges:   SELECT on public.django_migrations.
-- Expected:     Informational. Django migrations must not alter the Supabase
--               profiles schema.
-- Interpretation: Do not use Django rows to justify or replace 0011/0012.
-- STOP:         Any proposal to repair profiles through Django migrations.
-- Empty:        No rows is possible on a fresh service; record it.
-- ============================================================================
SELECT
    dm.app                                     AS django_app,
    dm.name                                    AS django_migration,
    dm.applied                                 AS applied_at
FROM public.django_migrations dm
ORDER BY dm.id;


-- ============================================================================
-- Q10 — Expected lifecycle relations from 0011
-- ----------------------------------------------------------------------------
-- Purpose:      Check existence and RLS state of the tables added by 0011.
-- Privileges:   Read access to pg_class.
-- Expected:     account_events, notification_outbox, auth_reconciliation all
--               exist as ordinary tables with RLS enabled.
-- Interpretation: Missing tables while profiles.status exists indicates partial
--               0011 (case C). Missing all is consistent with pre-0011 (case A/B).
-- STOP:         Some but not all lifecycle relations exist, or RLS is disabled
--               on a lifecycle table.
-- Empty:        The expected list is fixed, so rows always appear; missing
--               relations have NULL oid.
-- ============================================================================
WITH expected_relations(relation_name) AS (
    VALUES
        ('account_events'),
        ('notification_outbox'),
        ('auth_reconciliation')
)
SELECT
    e.relation_name,
    to_regclass('public.' || e.relation_name)  AS relation_oid,
    c.relkind                                  AS relation_kind,
    c.relrowsecurity                           AS rls_enabled,
    c.relforcerowsecurity                      AS rls_forced
FROM expected_relations e
LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || e.relation_name)
ORDER BY e.relation_name;


-- ============================================================================
-- Q11 — Expected lifecycle functions from 0011 and 0012
-- ----------------------------------------------------------------------------
-- Purpose:      Check every reviewed helper/workflow function by exact
--               signature, and whether SECURITY DEFINER plus a pinned
--               search_path are present.
-- Privileges:   Read access to pg_proc.
-- Expected:     All signatures resolve. Workflow functions are SECURITY DEFINER;
--               every listed function has a pinned proconfig search_path.
-- Interpretation: Missing bdr_is_active/bdr_is_admin with status filter is
--               consistent with 0012 missing (case D) if 0011 objects exist.
--               Missing 0011 functions with status present indicates partial
--               0011 (case C).
-- STOP:         A SECURITY DEFINER function has proconfig = NULL; an unexpected
--               owner; a function signature exists with different arguments.
-- Empty:        Fixed expected list, so rows always appear.
-- ============================================================================
WITH expected_functions(signature, expected_security_definer) AS (
    VALUES
        ('public.bdr_uid()',                                                        false),
        ('public.set_updated_at()',                                                 false),
        ('public.bdr_trusted_backend_session()',                                    false),
        ('public.bdr_enqueue_notification(varchar,varchar,varchar,text,varchar,uuid)', true),
        ('public.bdr_create_registration(uuid,varchar,varchar,varchar)',            true),
        ('public.bdr_create_admin_user(uuid,varchar,varchar,varchar,varchar,uuid,varchar)', true),
        ('public.bdr_transition_account(uuid,varchar,varchar,uuid)',                true),
        ('public.bdr_record_reconciliation(uuid,varchar,varchar)',                  true),
        ('public.bdr_is_active()',                                                  true),
        ('public.bdr_is_admin()',                                                   true),
        ('public.bdr_is_hospital()',                                                true),
        ('public.bdr_hospital_id()',                                                true)
)
SELECT
    e.signature,
    to_regprocedure(e.signature)               AS function_oid,
    p.prosecdef                                AS is_security_definer,
    e.expected_security_definer,
    p.proconfig                                AS pinned_settings,
    p.proowner::regrole                        AS owner_role,
    p.provolatile                              AS volatility,
    CASE
        WHEN to_regprocedure(e.signature) IS NULL THEN 'MISSING'
        WHEN p.prosecdef = e.expected_security_definer
         AND p.proconfig IS NOT NULL
        THEN 'PASS'
        ELSE 'FAIL'
    END                                        AS function_result
FROM expected_functions e
LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.signature)
ORDER BY e.signature;


-- ============================================================================
-- Q12 — Effective function ACLs for the reviewed functions
-- ----------------------------------------------------------------------------
-- Purpose:      Show who may call the RLS helpers and privileged workflows.
-- Privileges:   Read access to pg_proc/pg_roles; aclexplode is read-only.
-- Expected:     bdr_api has EXECUTE on the privileged workflow functions and
--               bdr_trusted_backend_session; authenticated/service_role have
--               EXECUTE on the RLS helpers; PUBLIC and anon do not.
-- Interpretation: PUBLIC EXECUTE on a privileged workflow is a security finding.
--               Exact ACL output may include the owner's implicit default.
-- STOP:         PUBLIC or anon can execute a privileged workflow or the
--               trusted-session guard; unexpected grantee on a SECURITY DEFINER
--               function.
-- Empty:        No rows means either the functions are absent or their ACLs are
--               not visible; correlate with Q11.
-- ============================================================================
SELECT
    p.oid::regprocedure                        AS function_signature,
    coalesce(r.rolname, 'PUBLIC')              AS grantee,
    a.privilege_type,
    a.is_grantable
FROM pg_proc p
CROSS JOIN LATERAL aclexplode(
    coalesce(p.proacl, acldefault('f', p.proowner))
) a
LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN (
      'bdr_uid',
      'set_updated_at',
      'bdr_trusted_backend_session',
      'bdr_enqueue_notification',
      'bdr_create_registration',
      'bdr_create_admin_user',
      'bdr_transition_account',
      'bdr_record_reconciliation',
      'bdr_is_active',
      'bdr_is_admin',
      'bdr_is_hospital',
      'bdr_hospital_id'
  )
ORDER BY p.oid::regprocedure::text, grantee, a.privilege_type;


-- ============================================================================
-- Q13 — Required database roles
-- ----------------------------------------------------------------------------
-- Purpose:      Confirm the Supabase and application login roles exist with the
--               expected login/bypass/RLS attributes.
-- Privileges:   Read access to pg_roles (public columns).
-- Expected:     anon NOLOGIN NOINHERIT; authenticated NOLOGIN NOINHERIT;
--               service_role NOLOGIN NOINHERIT BYPASSRLS (Supabase default);
--               bdr_api LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS.
-- Interpretation: A missing bdr_api means the application cannot be using the
--               documented least-privilege login. A superuser/BYPASSRLS bdr_api
--               is a security finding.
-- STOP:         bdr_api missing, superuser, or BYPASSRLS.
-- Empty:        Missing rows mean the roles are absent; record each.
-- ============================================================================
SELECT
    r.rolname,
    r.rolsuper                                AS is_superuser,
    r.rolcanlogin                             AS can_login,
    r.rolbypassrls                            AS bypasses_rls,
    r.rolinherit                              AS inherits_privileges,
    r.rolcreaterole                           AS can_create_roles,
    r.rolcreatedb                             AS can_create_databases
FROM pg_roles r
WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'bdr_api')
ORDER BY r.rolname;


-- ============================================================================
-- Q14 — Role memberships relevant to the trusted session model
-- ----------------------------------------------------------------------------
-- Purpose:      Verify bdr_api is a member of authenticated, which the request
--               middleware depends on for its role switch.
-- Privileges:   Read access to pg_auth_members/pg_roles.
-- Expected:     bdr_api member of authenticated (granted by the trusted owner),
--               no unexpected membership in service_role or superuser roles.
-- Interpretation: Missing bdr_api -> authenticated contradicts the documented
--               execution model and would normally fail earlier than the
--               observed column error. Unexpected memberships are findings.
-- STOP:         bdr_api is a member of service_role, a superuser role, or an
--               unexpected role that can bypass RLS.
-- Empty:        No rows means no relevant membership is visible; correlate with
--               Q13 before concluding the membership is absent.
-- ============================================================================
SELECT
    granted.rolname                            AS granted_role,
    member.rolname                             AS member_role,
    grantor.rolname                            AS grantor_role,
    m.admin_option                             AS with_admin_option
FROM pg_auth_members m
JOIN pg_roles granted ON granted.oid = m.roleid
JOIN pg_roles member ON member.oid = m.member
LEFT JOIN pg_roles grantor ON grantor.oid = m.grantor
WHERE granted.rolname IN ('anon', 'authenticated', 'service_role', 'bdr_api')
   OR member.rolname IN ('anon', 'authenticated', 'service_role', 'bdr_api')
ORDER BY member.rolname, granted.rolname;


-- ============================================================================
-- Q15 — Effective table ACLs for profiles and lifecycle tables
-- ----------------------------------------------------------------------------
-- Purpose:      Show table-level privileges, including implicit owner defaults.
-- Privileges:   Read access to pg_class/pg_roles.
-- Expected:     profiles: authenticated SELECT; no anon; UPDATE limited by
--               column grant (see Q16). Lifecycle tables: account_events SELECT
--               to authenticated; notification_outbox/auth_reconciliation only
--               bdr_api SELECT (plus UPDATE on outbox per 0011).
-- Interpretation: Any anon table privilege, or authenticated write on profiles
--               beyond the reviewed column grant, is a security finding.
-- STOP:         anon has any privilege; authenticated has INSERT/DELETE on
--               profiles; bdr_api unexpectedly has broad DDL-adjacent rights.
-- Empty:        No rows means relations/ACLs are not visible; correlate with Q2.
-- ============================================================================
SELECT
    c.oid::regclass                            AS relation_name,
    coalesce(r.rolname, 'PUBLIC')              AS grantee,
    a.privilege_type,
    a.is_grantable
FROM pg_class c
CROSS JOIN LATERAL aclexplode(
    coalesce(c.relacl, acldefault('r', c.relowner))
) a
LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE c.oid IN (
    to_regclass('public.profiles'),
    to_regclass('public.account_events'),
    to_regclass('public.notification_outbox'),
    to_regclass('public.auth_reconciliation')
)
ORDER BY c.oid::regclass::text, grantee, a.privilege_type;


-- ============================================================================
-- Q16 — Column privileges on public.profiles
-- ----------------------------------------------------------------------------
-- Purpose:      Confirm that authenticated can read the profile columns the
--               application selects, and can write only full_name.
-- Privileges:   Read access to information_schema.column_privileges.
-- Expected:     authenticated has SELECT on all expected columns and UPDATE on
--               full_name only. No anon privilege.
-- Interpretation: Missing SELECT on status would produce a privilege error
--               (42501), not the observed undefined_column (42703). Record any
--               missing privilege separately from the schema finding.
-- STOP:         authenticated has UPDATE on role, status, hospital_id, or email;
--               anon has any column privilege.
-- Empty:        No rows means no column grant is visible; check Q15 and Q19
--               before concluding. Zero rows is not proof of no privilege.
-- ============================================================================
SELECT
    cp.grantee,
    cp.table_schema,
    cp.table_name,
    cp.column_name,
    cp.privilege_type,
    cp.is_grantable
FROM information_schema.column_privileges cp
WHERE cp.table_schema = 'public'
  AND cp.table_name = 'profiles'
  AND cp.grantee IN ('anon', 'authenticated', 'service_role', 'bdr_api')
ORDER BY cp.grantee, cp.privilege_type, cp.column_name;


-- ============================================================================
-- Q17 — RLS flags for profiles and lifecycle tables
-- ----------------------------------------------------------------------------
-- Purpose:      Confirm row-level security is enabled where 0005/0011 require it.
-- Privileges:   Read access to pg_class.
-- Expected:     relrowsecurity = true for profiles, account_events,
--               notification_outbox, auth_reconciliation.
-- Interpretation: Disabled RLS on profiles is a security regression even if the
--               API works. Forced RLS is not required by these migrations.
-- STOP:         RLS disabled on any listed relation.
-- Empty:        Rows always appear for the fixed relation list; missing
--               relations show NULL flags.
-- ============================================================================
WITH expected_relations(relation_name) AS (
    VALUES
        ('profiles'),
        ('account_events'),
        ('notification_outbox'),
        ('auth_reconciliation')
)
SELECT
    e.relation_name,
    to_regclass('public.' || e.relation_name)  AS relation_oid,
    c.relkind                                  AS relation_kind,
    c.relrowsecurity                           AS rls_enabled,
    c.relforcerowsecurity                      AS rls_forced
FROM expected_relations e
LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || e.relation_name)
ORDER BY e.relation_name;


-- ============================================================================
-- Q18 — RLS policies for profiles and lifecycle tables
-- ----------------------------------------------------------------------------
-- Purpose:      Show the actual policy expressions and roles.
-- Privileges:   Read access to pg_policies.
-- Expected:     profiles_select_policy (own row or admin) and
--               profiles_update_policy (own row) from 0005; account_events select
--               policy from 0011; backend policies for outbox/reconciliation.
-- Interpretation: Missing profile policies with RLS enabled means no client can
--               read profiles. Policy expressions still call bdr_is_admin/
--               bdr_hospital_id; 0012 changes those function bodies, not the
--               policy text.
-- STOP:         A policy grants broad access beyond the reviewed expressions;
--               policy calls an unexpected function; RLS enabled with no policy.
-- Empty:        No rows means policies are absent/not visible; correlate with
--               Q17 before concluding.
-- ============================================================================
SELECT
    p.schemaname                               AS schema_name,
    p.tablename                                AS table_name,
    p.policyname                               AS policy_name,
    p.permissive                               AS permissive_mode,
    p.roles                                    AS applies_to_roles,
    p.cmd                                      AS command,
    p.qual                                     AS using_expression,
    p.with_check                               AS with_check_expression
FROM pg_policies p
WHERE p.schemaname = 'public'
  AND p.tablename IN (
      'profiles',
      'account_events',
      'notification_outbox',
      'auth_reconciliation'
  )
ORDER BY p.tablename, p.policyname;


-- ============================================================================
-- Q19 — Catalog visibility sufficiency
-- ----------------------------------------------------------------------------
-- Purpose:      Decide whether a negative or empty result elsewhere is
--               trustworthy, and whether RLS hides profile rows from this
--               session.
-- Privileges:   Read access to pg_catalog plus USAGE on public.
-- Expected:     public_usage = true; can_select_profiles = true;
--               public_profiles_visible = true; rls_active_for_session either
--               false (owner/BYPASSRLS) or true (RLS applies).
-- Interpretation: If can_select_profiles is false/NULL, Q3/Q10/Q17 negatives may
--               simply be invisible. If rls_active_for_session is true, Q20-Q22
--               counts are partial and must be labeled UNKNOWN. A small
--               public_relation_count can indicate a restricted catalog view.
-- STOP:         Critical catalog visibility is false and the operator cannot
--               obtain a suitably privileged read-only session. Classify case G.
-- Empty:        One row always; an error means the session is unusable.
-- ============================================================================
WITH t AS (
    SELECT to_regclass('public.profiles') AS profiles_oid
),
k AS (
    SELECT
        t.profiles_oid,
        c.oid          AS class_oid,
        c.relkind      AS relation_kind
    FROM t
    LEFT JOIN pg_class c ON c.oid = t.profiles_oid
)
SELECT
    current_database()                         AS database_name,
    current_user                               AS current_role,
    session_user                               AS session_login_role,
    current_schemas(false)                     AS effective_schemas,
    current_setting('search_path')             AS configured_search_path,
    has_schema_privilege('public', 'USAGE')    AS public_usage,
    k.profiles_oid,
    k.relation_kind,
    CASE
        WHEN k.class_oid IS NULL THEN NULL
        ELSE pg_table_is_visible(k.class_oid)
    END                                        AS public_profiles_visible,
    CASE
        WHEN k.class_oid IS NULL THEN NULL
        ELSE has_table_privilege(k.class_oid, 'SELECT')
    END                                        AS can_select_profiles,
    CASE
        WHEN k.class_oid IS NULL THEN NULL
        ELSE row_security_active(k.class_oid)
    END                                        AS rls_active_for_session,
    (
        SELECT count(*)
        FROM pg_class pc
        JOIN pg_namespace pn ON pn.oid = pc.relnamespace
        WHERE pn.nspname = 'public'
          AND pc.relkind IN ('r', 'p', 'v', 'm', 'f')
    )                                          AS public_relation_count
FROM k;


-- ============================================================================
-- Q20 — Profile status distribution
-- ----------------------------------------------------------------------------
-- GATE: run only if Q3 shows status = PASS and Q19 shows the session can read
--       all rows (rls_active_for_session = false, or the session is owner /
--       BYPASSRLS). Otherwise the counts are partial: label UNKNOWN.
-- ----------------------------------------------------------------------------
-- Purpose:      Confirm stored status values and whether any row violates the
--               reviewed status set before enabling lifecycle enforcement.
-- Privileges:   SELECT on public.profiles (full-row visibility).
-- Expected:     Only pending, approved, active, rejected, suspended, with counts.
-- Interpretation: Unexpected values are a data-contract finding. A large
--               pending/approved population is not itself an error but affects
--               user-visible behavior after repair.
-- STOP:         Values outside the documented set; NULL status despite NOT NULL.
-- Empty:        Zero rows means the table is empty or RLS hid everything. Not
--               proof that no rows exist.
-- ============================================================================
SELECT
    coalesce(status, '<NULL>')                 AS status_value,
    count(*)                                   AS row_count
FROM public.profiles
GROUP BY status
ORDER BY status NULLS LAST;


-- ============================================================================
-- Q21 — Pending-email duplicate risk
-- ----------------------------------------------------------------------------
-- GATE: run only if Q3 shows email and status = PASS and Q19 confirms full-row
--       visibility. Otherwise label UNKNOWN.
-- ----------------------------------------------------------------------------
-- Purpose:      Detect data that would block 0011's unique pending-email index
--               without printing any email address.
-- Privileges:   SELECT on public.profiles (full-row visibility).
-- Expected:     duplicate_group_count = 0 and rows_in_duplicate_groups = 0.
-- Interpretation: Non-zero means CREATE UNIQUE INDEX would fail during a 0011
--               rehearsal; resolve the data through an approved staging plan,
--               never by deleting production rows.
-- STOP:         Any duplicate group in production pending rows.
-- Empty:        The aggregate always returns one row; zero is conclusive only
--               with full visibility.
-- ============================================================================
WITH duplicate_groups AS (
    SELECT
        lower(email)                           AS normalized_email,
        count(*)                               AS rows_in_group
    FROM public.profiles
    WHERE email IS NOT NULL
      AND status = 'pending'
    GROUP BY lower(email)
    HAVING count(*) > 1
)
SELECT
    count(*)                                   AS duplicate_group_count,
    coalesce(sum(rows_in_group), 0)            AS rows_in_duplicate_groups
FROM duplicate_groups;


-- ============================================================================
-- Q22 — Legacy constraint-readiness aggregates
-- ----------------------------------------------------------------------------
-- GATE: run only if Q3 shows status/email/phone = PASS and Q19 confirms
--       full-row visibility. Otherwise label UNKNOWN.
-- ----------------------------------------------------------------------------
-- Purpose:      Measure legacy rows that would violate the NOT VALID constraints
--               when an operator later chooses to validate them. Counts only; no
--               personal data is returned.
-- Privileges:   SELECT on public.profiles (full-row visibility).
-- Expected:     All violation counts equal 0 for a clean validation path.
-- Interpretation: Non-zero counts are not migration blockers for 0011 itself
--               (constraints are NOT VALID) but are blockers for validation and
--               may indicate historical drift. Plan data remediation separately.
-- STOP:         Any count that cannot be explained and remediated under an
--               approved data-change procedure.
-- Empty:        The aggregate always returns one row; zero is conclusive only
--               with full visibility.
-- ============================================================================
SELECT
    count(*)                                                             AS total_profiles,
    count(*) FILTER (WHERE status IS NULL)                               AS status_null_count,
    count(*) FILTER (
        WHERE status IS NOT NULL
          AND status NOT IN ('pending', 'approved', 'active', 'rejected', 'suspended')
    )                                                                    AS status_invalid_count,
    count(*) FILTER (
        WHERE role IS NOT NULL AND role NOT IN ('admin', 'hospital')
    )                                                                    AS role_invalid_count,
    count(*) FILTER (
        WHERE role IS NULL AND hospital_id IS NOT NULL
    )                                                                    AS unassigned_role_with_hospital_count,
    count(*) FILTER (
        WHERE role = 'admin' AND hospital_id IS NOT NULL
    )                                                                    AS admin_with_hospital_count,
    count(*) FILTER (
        WHERE role = 'hospital' AND hospital_id IS NULL
    )                                                                    AS hospital_without_hospital_count,
    count(*) FILTER (
        WHERE email IS NOT NULL
          AND email !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
    )                                                                    AS invalid_email_count,
    count(*) FILTER (
        WHERE phone IS NOT NULL
          AND phone !~ '^[+]?[0-9][0-9() .-]{6,35}$'
    )                                                                    AS invalid_phone_count
FROM public.profiles;


-- ============================================================================
-- END OF READ-ONLY CHECK
-- ============================================================================
