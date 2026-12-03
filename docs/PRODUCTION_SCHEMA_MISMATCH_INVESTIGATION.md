# Production schema mismatch investigation — hardened read-only verification

This document contains the independently audited, hardened verification script for the reported production error:

```text
django.db.utils.ProgrammingError:
column profiles.status does not exist
```

No database was connected to, no SQL was executed, no migration was applied, and no production or hosted state was inspected from this workspace. The script is diagnostic evidence only; an authorized operator must run it against an explicitly identified target.

## Result labels

Every result must be recorded using one of these labels:

| Label | Meaning |
|---|---|
| `PASS` | The observed fact matches the expected schema/security contract. |
| `FAIL` | An expected object is observed and is wrong, unsafe, or incomplete. |
| `UNKNOWN` | The catalog or ledger was not visible, no rows were observable, or evidence is ambiguous. **Never** interpret `UNKNOWN` as proof that an object does not exist. |
| `NOT APPLICABLE` | The check is intentionally not part of the classified state. |
| `STOP — HUMAN REVIEW REQUIRED` | Identity, partial application, ledger/schema disagreement, or another safety condition requires operator review before proceeding. |

A `GATE` comment means the query must only be run after the named earlier query has been reviewed. Do not run gated queries against a target whose identity is not positively confirmed.

---

## Corrected complete verification script

```sql
-- ============================================================================
-- BDR schema reconciliation verification — HARDENED, STRICTLY READ ONLY
--
-- Rules:
--   * Every statement is SELECT/WITH only.
--   * No DDL, DML, DO, dynamic execution, SET, RESET, GRANT, REVOKE, role
--     change, ownership change, ledger change, or persistent write.
--   * Missing objects return NULL, zero rows, or an explicit diagnostic label.
--   * Queries marked GATE depend on a previous result being reviewed first.
--   * Replace placeholders such as <TRUSTED_MIGRATION_OWNER> before running.
-- ============================================================================

-- V0: identity and environment facts.
-- READ-ONLY. SQL facts alone are NOT sufficient to identify the intended target.
-- The operator must compare at least two facts (database name, pooler project
-- ref/host, current_user/session_user) with independently recorded deployment
-- evidence without printing connection strings or secrets.
SELECT
    current_database()             AS database_name,
    current_user                   AS current_role,
    session_user                   AS session_login_role,
    inet_server_addr()             AS server_address,
    inet_server_port()             AS server_port,
    current_setting('server_version_num') AS server_version_num,
    pg_is_in_recovery()            AS in_recovery;

-- V1: Supabase ledger table presence and visibility.
-- READ-ONLY. Safe when the ledger table is absent or unreadable.
SELECT
    t.ledger_table,
    CASE
        WHEN t.ledger_table IS NULL THEN 'UNKNOWN — LEDGER TABLE NOT VISIBLE'
        WHEN has_table_privilege(t.ledger_table, 'SELECT') THEN 'PASS — LEDGER READABLE'
        ELSE 'UNKNOWN — LEDGER NOT READABLE'
    END AS ledger_visibility_result
FROM (
    SELECT to_regclass('supabase_migrations.schema_migrations') AS ledger_table
) t;

-- V2: Supabase migration ledger rows for 0011/0012.
-- READ-ONLY. GATE: run ONLY after V1 shows a non-null ledger table and
-- ledger_visibility_result = PASS. Ledger rows are NOT proof of schema state.
SELECT
    version,
    applied_at,
    CASE
        WHEN version LIKE '0011%' THEN '0011_LEDGER_RECORDED'
        WHEN version LIKE '0012%' THEN '0012_LEDGER_RECORDED'
        ELSE 'OTHER_LEDGER_VERSION'
    END AS ledger_result
FROM supabase_migrations.schema_migrations
WHERE version LIKE '0011%' OR version LIKE '0012%'
ORDER BY version;

-- V3a: Django ledger presence and visibility.
-- READ-ONLY. This ledger does NOT own Supabase domain migrations.
SELECT
    t.django_migrations_table,
    CASE
        WHEN t.django_migrations_table IS NULL THEN 'UNKNOWN — DJANGO LEDGER NOT VISIBLE'
        WHEN has_table_privilege(t.django_migrations_table, 'SELECT') THEN 'PASS — DJANGO LEDGER READABLE'
        ELSE 'UNKNOWN — DJANGO LEDGER NOT READABLE'
    END AS django_ledger_visibility_result
FROM (
    SELECT to_regclass('public.django_migrations') AS django_migrations_table
) t;

-- V3b: Django ledger rows.
-- READ-ONLY. GATE: run ONLY after V3a shows a non-null table and
-- django_ledger_visibility_result = PASS.
SELECT app, name, applied
FROM public.django_migrations
ORDER BY id;

-- V4: exact profiles column contract.
-- READ-ONLY. Safe when public.profiles or any expected column is absent.
-- expected_default is NULL when no default is expected. The comparison normalizes
-- whitespace/case to tolerate common PostgreSQL expression formatting differences.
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
),
observed AS (
    SELECT
        e.column_name,
        e.expected_type,
        e.expected_not_null,
        e.expected_default,
        format_type(a.atttypid, a.atttypmod) AS observed_type,
        a.attnotnull                         AS observed_not_null,
        pg_get_expr(d.adbin, d.adrelid)      AS observed_default,
        t.profiles_oid,
        a.attnum
    FROM expected_columns e
    CROSS JOIN target t
    LEFT JOIN pg_attribute a
           ON a.attrelid = t.profiles_oid
          AND a.attname = e.column_name
          AND a.attnum > 0
          AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d
           ON d.adrelid = t.profiles_oid
          AND d.adnum = a.attnum
)
SELECT
    column_name,
    expected_type,
    expected_not_null,
    expected_default,
    observed_type,
    observed_not_null,
    observed_default,
    CASE
        WHEN profiles_oid IS NULL THEN 'UNKNOWN — TABLE NOT VISIBLE'
        WHEN attnum IS NULL THEN 'FAIL — COLUMN MISSING'
        WHEN observed_type <> expected_type THEN 'FAIL — TYPE MISMATCH'
        WHEN observed_not_null <> expected_not_null THEN 'FAIL — NULLABILITY MISMATCH'
        WHEN expected_default IS NULL AND observed_default IS NOT NULL THEN 'FAIL — UNEXPECTED DEFAULT'
        WHEN expected_default IS NOT NULL AND observed_default IS NULL THEN 'FAIL — DEFAULT MISSING'
        WHEN expected_default IS NOT NULL
         AND lower(regexp_replace(observed_default, '\s+', ' ', 'g'))
          <> lower(regexp_replace(expected_default, '\s+', ' ', 'g'))
            THEN 'FAIL — DEFAULT MISMATCH'
        ELSE 'PASS'
    END AS result
FROM observed
ORDER BY column_name;

-- V5: related object existence.
-- READ-ONLY. to_regclass/to_regprocedure return NULL for absent objects.
WITH objects(kind, object_name, object_reg) AS (
    VALUES
        ('table',    'auth.users',                                                          to_regclass('auth.users')::text),
        ('table',    'public.profiles',                                                     to_regclass('public.profiles')::text),
        ('table',    'public.hospitals',                                                    to_regclass('public.hospitals')::text),
        ('table',    'public.account_events',                                               to_regclass('public.account_events')::text),
        ('table',    'public.notification_outbox',                                          to_regclass('public.notification_outbox')::text),
        ('table',    'public.auth_reconciliation',                                          to_regclass('public.auth_reconciliation')::text),
        ('function', 'public.bdr_uid()',                                                    to_regprocedure('public.bdr_uid()')::text),
        ('function', 'public.set_updated_at()',                                             to_regprocedure('public.set_updated_at()')::text),
        ('function', 'public.bdr_trusted_backend_session()',                                to_regprocedure('public.bdr_trusted_backend_session()')::text),
        ('function', 'public.bdr_enqueue_notification(varchar,varchar,varchar,text,varchar,uuid)', to_regprocedure('public.bdr_enqueue_notification(varchar,varchar,varchar,text,varchar,uuid)')::text),
        ('function', 'public.bdr_create_registration(uuid,varchar,varchar,varchar)',        to_regprocedure('public.bdr_create_registration(uuid,varchar,varchar,varchar)')::text),
        ('function', 'public.bdr_create_admin_user(uuid,varchar,varchar,varchar,varchar,uuid,varchar)', to_regprocedure('public.bdr_create_admin_user(uuid,varchar,varchar,varchar,varchar,uuid,varchar)')::text),
        ('function', 'public.bdr_transition_account(uuid,varchar,varchar,uuid)',            to_regprocedure('public.bdr_transition_account(uuid,varchar,varchar,uuid)')::text),
        ('function', 'public.bdr_record_reconciliation(uuid,varchar,varchar)',              to_regprocedure('public.bdr_record_reconciliation(uuid,varchar,varchar)')::text),
        ('function', 'public.bdr_is_active()',                                              to_regprocedure('public.bdr_is_active()')::text),
        ('function', 'public.bdr_is_admin()',                                               to_regprocedure('public.bdr_is_admin()')::text),
        ('function', 'public.bdr_is_hospital()',                                            to_regprocedure('public.bdr_is_hospital()')::text),
        ('function', 'public.bdr_hospital_id()',                                            to_regprocedure('public.bdr_hospital_id()')::text)
)
SELECT
    kind,
    object_name,
    object_reg AS observed_object,
    CASE WHEN object_reg IS NULL THEN 'UNKNOWN — OBJECT NOT VISIBLE'
         ELSE 'PASS — OBJECT PRESENT'
    END AS result
FROM objects
ORDER BY kind, object_name;

-- V6: constraints and validation state.
-- READ-ONLY. No 'public.<table>'::regclass casts; missing tables return rows
-- with an UNKNOWN result instead of raising a catalog conversion error.
-- A constraint that 0011 initially added NOT VALID may later be VALIDATED after
-- legacy data cleanup; that is a legitimate stronger state and must not be FAIL.
-- Definition mismatches are FAIL even when validation state is acceptable.
WITH expected_constraints(table_name, constraint_name, expected_definition) AS (
    VALUES
        ('profiles', 'profiles_status_valid',
         'CHECK (((status)::text = ANY ((ARRAY[''pending''::character varying, ''approved''::character varying, ''active''::character varying, ''rejected''::character varying, ''suspended''::character varying])::text[])))'),
        ('profiles', 'profiles_role_valid',
         'CHECK (((role IS NULL) OR ((role)::text = ANY ((ARRAY[''admin''::character varying, ''hospital''::character varying])::text[]))))'),
        ('profiles', 'profiles_role_hospital_consistent',
         'CHECK ((((role IS NULL) AND (hospital_id IS NULL)) OR (((role)::text = ''admin''::text) AND (hospital_id IS NULL)) OR (((role)::text = ''hospital''::text) AND (hospital_id IS NOT NULL))))'),
        ('profiles', 'profiles_email_format',
         'CHECK (((email IS NULL) OR ((email)::text ~* ''^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$''::text)))'),
        ('profiles', 'profiles_phone_format',
         'CHECK (((phone IS NULL) OR ((phone)::text ~ ''^[+]?[0-9][0-9() .-]{6,35}$''::text)))'),
        ('account_events', 'account_events_action_valid',
         'CHECK (((action)::text = ANY ((ARRAY[''registration_submitted''::character varying, ''admin_account_created''::character varying, ''registration_approved''::character varying, ''role_assigned''::character varying, ''account_activated''::character varying, ''account_reactivated''::character varying, ''registration_rejected''::character varying, ''account_suspended''::character varying])::text[])))'),
        ('notification_outbox', 'notification_outbox_status_valid',
         'CHECK (((status)::text = ANY ((ARRAY[''queued''::character varying, ''processing''::character varying, ''sent''::character varying, ''failed''::character varying])::text[])))'),
        ('notification_outbox', 'notification_outbox_event_type_valid',
         'CHECK (((event_type)::text = ANY ((ARRAY[''registration_received''::character varying, ''admin_registration_required''::character varying, ''account_approve''::character varying, ''account_activate''::character varying, ''account_reactivate''::character varying, ''account_reject''::character varying, ''account_suspend''::character varying, ''admin_account_created''::character varying])::text[])))'),
        ('auth_reconciliation', 'auth_reconciliation_reason_valid',
         'CHECK (((reason)::text = ANY ((ARRAY[''duplicate_profile''::character varying, ''profile_creation_failed''::character varying, ''admin_profile_creation_failed''::character varying])::text[])))')
),
targets AS (
    SELECT e.*, to_regclass('public.' || e.table_name) AS table_oid
    FROM expected_constraints e
),
observed AS (
    SELECT
        t.table_name,
        t.constraint_name,
        t.expected_definition,
        t.table_oid,
        con.oid AS constraint_oid,
        con.convalidated,
        pg_get_constraintdef(con.oid) AS observed_definition
    FROM targets t
    LEFT JOIN pg_constraint con
           ON con.conrelid = t.table_oid
          AND con.conname = t.constraint_name
)
SELECT
    table_name,
    constraint_name,
    observed_definition,
    convalidated AS is_validated,
    CASE
        WHEN table_oid IS NULL THEN 'UNKNOWN — CATALOG VISIBILITY / TABLE NOT VISIBLE'
        WHEN constraint_oid IS NULL THEN 'FAIL — CONSTRAINT MISSING'
        ELSE 'PASS — CONSTRAINT PRESENT'
    END AS presence_result,
    CASE
        WHEN table_oid IS NULL OR constraint_oid IS NULL THEN 'NOT APPLICABLE'
        WHEN lower(regexp_replace(observed_definition, '\s+', ' ', 'g'))
          =  lower(regexp_replace(expected_definition, '\s+', ' ', 'g'))
            THEN 'PASS — DEFINITION MATCHES'
        ELSE 'FAIL — CONSTRAINT DEFINITION MISMATCH'
    END AS definition_result,
    CASE
        WHEN table_oid IS NULL OR constraint_oid IS NULL THEN 'UNKNOWN — CATALOG VISIBILITY'
        WHEN convalidated THEN 'PASS — CONSTRAINT PRESENT AND VALIDATED'
        ELSE 'PASS — CONSTRAINT PRESENT BUT NOT VALIDATED'
    END AS validation_state,
    CASE
        WHEN table_oid IS NULL THEN 'UNKNOWN — CATALOG VISIBILITY / TABLE NOT VISIBLE'
        WHEN constraint_oid IS NULL THEN 'FAIL — CONSTRAINT MISSING'
        WHEN lower(regexp_replace(observed_definition, '\s+', ' ', 'g'))
          <> lower(regexp_replace(expected_definition, '\s+', ' ', 'g'))
            THEN 'FAIL — CONSTRAINT DEFINITION MISMATCH'
        WHEN convalidated THEN 'PASS — CONSTRAINT PRESENT AND VALIDATED'
        ELSE 'PASS — CONSTRAINT PRESENT BUT NOT VALIDATED'
    END AS result
FROM observed
ORDER BY table_name, constraint_name;

-- V7: indexes and predicates.
-- READ-ONLY. Missing indexes/tables produce UNKNOWN rows, not errors.
WITH expected_indexes(table_name, index_name, predicate_hint) AS (
    VALUES
        ('profiles',             'ix_profiles_role',                 'n/a'),
        ('profiles',             'profiles_email_lower_idx',         'email IS NOT NULL'),
        ('profiles',             'profiles_pending_email_unique',    'email IS NOT NULL AND status = ''pending'''),
        ('notification_outbox',  'notification_outbox_due_idx',      'n/a'),
        ('notification_outbox',  'notification_outbox_lease_idx',    'n/a'),
        ('auth_reconciliation',  'auth_reconciliation_open_idx',     'resolved_at IS NULL')
)
SELECT
    e.table_name,
    e.index_name,
    e.predicate_hint,
    i.schemaname AS observed_schema,
    i.tablename  AS observed_table,
    i.indexdef,
    CASE WHEN i.indexname IS NULL THEN 'UNKNOWN — INDEX NOT VISIBLE'
         ELSE 'PASS'
    END AS result
FROM expected_indexes e
LEFT JOIN pg_indexes i
       ON i.schemaname = 'public'
      AND i.tablename = e.table_name
      AND i.indexname = e.index_name
ORDER BY e.table_name, e.index_name;

-- V8: triggers.
-- READ-ONLY. pg_trigger is used instead of information_schema so results do not
-- disappear merely because the session lacks table privileges.
WITH expected_triggers(table_name, trigger_name) AS (
    VALUES
        ('profiles', 'trg_profiles_updated_at'),
        ('donors',   'trg_donors_updated_at'),
        ('requests', 'trg_requests_updated_at')
),
targets AS (
    SELECT e.*, to_regclass('public.' || e.table_name) AS table_oid
    FROM expected_triggers e
)
SELECT
    t.table_name,
    t.trigger_name,
    tr.tgname AS observed_trigger,
    pg_get_triggerdef(tr.oid) AS definition,
    CASE
        WHEN t.table_oid IS NULL THEN 'UNKNOWN — TABLE NOT VISIBLE'
        WHEN tr.oid IS NULL THEN 'FAIL — TRIGGER MISSING'
        ELSE 'PASS'
    END AS result
FROM targets t
LEFT JOIN pg_trigger tr
       ON tr.tgrelid = t.table_oid
      AND tr.tgname = t.trigger_name
      AND NOT tr.tgisinternal
ORDER BY t.table_name, t.trigger_name;

-- V9: function metadata, effective privileges, and role existence.
-- READ-ONLY. Missing roles produce NULL privilege columns and explicit
-- *_exists flags; has_function_privilege is never called with a missing role.
-- PUBLIC is checked both effectively and through the ACL state because a NULL
-- proacl means implicit default PUBLIC EXECUTE, not "no PUBLIC grant".
WITH expected_functions(proname, expected_group, expected_definer, expected_proconfig) AS (
    VALUES
        ('bdr_trusted_backend_session', 'guard',    false, ARRAY['search_path=pg_catalog']::text[]),
        ('bdr_enqueue_notification',    'workflow', true,  ARRAY['search_path=public, pg_catalog']::text[]),
        ('bdr_create_registration',     'workflow', true,  ARRAY['search_path=public, pg_catalog']::text[]),
        ('bdr_create_admin_user',       'workflow', true,  ARRAY['search_path=public, pg_catalog']::text[]),
        ('bdr_transition_account',      'workflow', true,  ARRAY['search_path=public, pg_catalog']::text[]),
        ('bdr_record_reconciliation',   'workflow', true,  ARRAY['search_path=public, pg_catalog']::text[]),
        ('bdr_is_active',               'helper',   true,  ARRAY['search_path=pg_catalog, pg_temp']::text[]),
        ('bdr_is_admin',                'helper',   true,  ARRAY['search_path=pg_catalog, pg_temp']::text[]),
        ('bdr_is_hospital',             'helper',   true,  ARRAY['search_path=pg_catalog, pg_temp']::text[]),
        ('bdr_hospital_id',             'helper',   true,  ARRAY['search_path=pg_catalog, pg_temp']::text[])
),
role_ids AS (
    SELECT
        to_regrole('anon')::oid          AS anon_oid,
        to_regrole('authenticated')::oid AS authenticated_oid,
        to_regrole('service_role')::oid  AS service_role_oid,
        to_regrole('bdr_api')::oid       AS bdr_api_oid,
        to_regrole('anon') IS NOT NULL   AS anon_exists,
        to_regrole('authenticated') IS NOT NULL AS authenticated_exists,
        to_regrole('service_role') IS NOT NULL  AS service_role_exists,
        to_regrole('bdr_api') IS NOT NULL       AS bdr_api_exists
)
SELECT
    p.oid::regprocedure                       AS function_signature,
    pg_get_function_identity_arguments(p.oid) AS identity_arguments,
    ef.expected_group,
    pg_get_userbyid(p.proowner)               AS owner,
    p.prosecdef                               AS security_definer,
    p.proconfig                               AS settings,
    pg_get_functiondef(p.oid)                 AS definition,
    ri.anon_exists,
    ri.authenticated_exists,
    ri.service_role_exists,
    ri.bdr_api_exists,
    CASE WHEN p.prosecdef = ef.expected_definer THEN 'PASS'
         ELSE 'FAIL — DEFINER MISMATCH'
    END AS definer_result,
    CASE WHEN p.proconfig IS NOT DISTINCT FROM ef.expected_proconfig THEN 'PASS'
         ELSE 'FAIL — SEARCH PATH MISMATCH'
    END AS search_path_result,
    CASE
        WHEN ef.expected_group <> 'helper' THEN 'NOT APPLICABLE'
        WHEN pg_get_functiondef(p.oid) LIKE '%p.status = ''active''%' THEN 'PASS'
        ELSE 'FAIL — ACTIVE PREDICATE MISSING'
    END AS active_predicate_result,
    CASE WHEN p.proacl IS NULL THEN 'FAIL — DEFAULT ACL'
         ELSE 'PASS — EXPLICIT ACL'
    END AS acl_state_result,
    CASE WHEN has_function_privilege('PUBLIC', p.oid, 'EXECUTE') THEN 'FAIL — PUBLIC EXECUTE EFFECTIVE'
         ELSE 'PASS'
    END AS public_execute_result,
    CASE WHEN ri.anon_oid IS NULL THEN NULL
         ELSE has_function_privilege(ri.anon_oid, p.oid, 'EXECUTE')
    END AS anon_execute,
    CASE WHEN ri.authenticated_oid IS NULL THEN NULL
         ELSE has_function_privilege(ri.authenticated_oid, p.oid, 'EXECUTE')
    END AS authenticated_execute,
    CASE WHEN ri.service_role_oid IS NULL THEN NULL
         ELSE has_function_privilege(ri.service_role_oid, p.oid, 'EXECUTE')
    END AS service_execute,
    CASE WHEN ri.bdr_api_oid IS NULL THEN NULL
         ELSE has_function_privilege(ri.bdr_api_oid, p.oid, 'EXECUTE')
    END AS bdr_api_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN expected_functions ef ON ef.proname = p.proname
CROSS JOIN role_ids ri
WHERE n.nspname = 'public'
ORDER BY p.proname, p.oid::regprocedure::text;

-- V10: explicit EXECUTE ACL entries.
-- READ-ONLY. Unlike the earlier query, functions with no explicit ACL rows are
-- still returned. NULL proacl is labelled as implicit default PUBLIC EXECUTE;
-- explicit grants are separated from effective/inherited privileges in V9.
WITH expected_functions(proname, expected_group) AS (
    VALUES
        ('bdr_trusted_backend_session', 'guard'),
        ('bdr_enqueue_notification',    'workflow'),
        ('bdr_create_registration',     'workflow'),
        ('bdr_create_admin_user',       'workflow'),
        ('bdr_transition_account',      'workflow'),
        ('bdr_record_reconciliation',   'workflow'),
        ('bdr_is_active',               'helper'),
        ('bdr_is_admin',                'helper'),
        ('bdr_is_hospital',             'helper'),
        ('bdr_hospital_id',             'helper')
),
function_rows AS (
    SELECT
        p.oid,
        ef.expected_group,
        p.oid::regprocedure AS function_signature,
        p.proacl
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN expected_functions ef ON ef.proname = p.proname
    WHERE n.nspname = 'public'
)
SELECT
    fr.function_signature,
    fr.expected_group,
    CASE WHEN fr.proacl IS NULL THEN 'FAIL — DEFAULT ACL'
         ELSE 'PASS — EXPLICIT ACL'
    END AS acl_state_result,
    COALESCE(
        string_agg(
            CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,
            ', ' ORDER BY CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
        ) FILTER (WHERE a.privilege_type = 'EXECUTE'),
        '<NONE>'
    ) AS explicit_execute_grantees,
    COALESCE(bool_or(a.grantee = 0) FILTER (WHERE a.privilege_type = 'EXECUTE'), false) AS explicit_public_execute
FROM function_rows fr
LEFT JOIN LATERAL aclexplode(fr.proacl) a ON true
GROUP BY fr.oid, fr.function_signature, fr.expected_group, fr.proacl
ORDER BY fr.function_signature::text;

-- V11a: RLS flags.
-- READ-ONLY. Missing tables produce UNKNOWN rows, not errors.
WITH expected_tables(table_name) AS (
    VALUES
        ('donors'), ('hospitals'), ('profiles'), ('requests'),
        ('account_events'), ('notification_outbox'), ('auth_reconciliation')
),
targets AS (
    SELECT e.*, to_regclass('public.' || e.table_name) AS table_oid
    FROM expected_tables e
)
SELECT
    t.table_name,
    c.oid::regclass  AS observed_table,
    c.relrowsecurity AS rls_enabled,
    CASE
        WHEN t.table_oid IS NULL THEN 'UNKNOWN — TABLE NOT VISIBLE'
        WHEN c.relrowsecurity THEN 'PASS'
        ELSE 'FAIL — RLS DISABLED'
    END AS result
FROM targets t
LEFT JOIN pg_class c ON c.oid = t.table_oid
ORDER BY t.table_name;

-- V11b: policies.
-- READ-ONLY. pg_policy is queried directly so missing tables/policies return
-- UNKNOWN/FAIL rows rather than silently disappearing from a restricted view.
WITH expected_policies(table_name, policy_name) AS (
    VALUES
        ('donors',              'donors_select_policy'),
        ('donors',              'donors_insert_policy'),
        ('donors',              'donors_update_policy'),
        ('donors',              'donors_delete_policy'),
        ('hospitals',           'hospitals_select_policy'),
        ('hospitals',           'hospitals_insert_policy'),
        ('hospitals',           'hospitals_update_policy'),
        ('hospitals',           'hospitals_delete_policy'),
        ('profiles',            'profiles_select_policy'),
        ('profiles',            'profiles_update_policy'),
        ('requests',            'requests_select_policy'),
        ('requests',            'requests_insert_policy'),
        ('requests',            'requests_update_policy'),
        ('requests',            'requests_delete_policy'),
        ('account_events',      'account_events_select_policy'),
        ('notification_outbox', 'notification_outbox_backend_policy'),
        ('auth_reconciliation', 'auth_reconciliation_backend_select')
),
targets AS (
    SELECT e.*, to_regclass('public.' || e.table_name) AS table_oid
    FROM expected_policies e
)
SELECT
    t.table_name,
    t.policy_name,
    po.polname AS observed_policy,
    COALESCE(
        (
            SELECT string_agg(pg_get_userbyid(role_oid), ', ' ORDER BY pg_get_userbyid(role_oid))
            FROM unnest(po.polroles) AS role_oid
        ),
        'PUBLIC'
    ) AS policy_roles,
    po.polcmd::text AS command,
    pg_get_expr(po.polqual, po.polrelid)      AS using_expression,
    pg_get_expr(po.polwithcheck, po.polrelid) AS with_check_expression,
    CASE
        WHEN t.table_oid IS NULL THEN 'UNKNOWN — TABLE NOT VISIBLE'
        WHEN po.oid IS NULL THEN 'FAIL — POLICY MISSING'
        ELSE 'PASS'
    END AS result
FROM targets t
LEFT JOIN pg_policy po
       ON po.polrelid = t.table_oid
      AND po.polname = t.policy_name
ORDER BY t.table_name, t.policy_name;

-- V12a: expected table/column grants.
-- READ-ONLY. Missing grants/tables/roles produce UNKNOWN rows. Table-level grants
-- use information_schema.role_table_grants; column-level grants use
-- information_schema.role_column_grants (role_table_grants has no column_name).
-- Information-schema views may omit grants not visible to the current role.
WITH expected_grants(table_name, grantee, column_name, privilege_type) AS (
    VALUES
        ('donors',              'authenticated', NULL,        'SELECT'),
        ('donors',              'authenticated', NULL,        'INSERT'),
        ('donors',              'authenticated', NULL,        'UPDATE'),
        ('donors',              'authenticated', NULL,        'DELETE'),
        ('hospitals',           'authenticated', NULL,        'SELECT'),
        ('hospitals',           'authenticated', NULL,        'INSERT'),
        ('hospitals',           'authenticated', NULL,        'UPDATE'),
        ('hospitals',           'authenticated', NULL,        'DELETE'),
        ('profiles',            'authenticated', NULL,        'SELECT'),
        ('profiles',            'authenticated', 'full_name', 'UPDATE'),
        ('requests',            'authenticated', NULL,        'SELECT'),
        ('requests',            'authenticated', NULL,        'INSERT'),
        ('requests',            'authenticated', NULL,        'UPDATE'),
        ('requests',            'authenticated', NULL,        'DELETE'),
        ('account_events',      'authenticated', NULL,        'SELECT'),
        ('notification_outbox', 'bdr_api',       NULL,        'SELECT'),
        ('notification_outbox', 'bdr_api',       NULL,        'UPDATE'),
        ('auth_reconciliation', 'bdr_api',       NULL,        'SELECT')
),
targets AS (
    SELECT
        e.*,
        to_regclass('public.' || e.table_name) AS table_oid,
        to_regrole(e.grantee)                  AS grantee_oid
    FROM expected_grants e
)
SELECT
    t.table_name,
    t.grantee,
    t.column_name,
    t.privilege_type AS expected_privilege,
    COALESCE(tg.privilege_type, cg.privilege_type) AS observed_privilege,
    CASE
        WHEN t.table_oid IS NULL THEN 'UNKNOWN — TABLE NOT VISIBLE'
        WHEN t.grantee_oid IS NULL THEN 'UNKNOWN — ROLE NOT VISIBLE OR ABSENT'
        WHEN COALESCE(tg.privilege_type, cg.privilege_type) IS NOT NULL THEN 'PASS'
        ELSE 'UNKNOWN — GRANT NOT VISIBLE'
    END AS result
FROM targets t
LEFT JOIN information_schema.role_table_grants tg
       ON t.column_name IS NULL
      AND tg.table_schema = 'public'
      AND tg.table_name = t.table_name
      AND tg.grantee = t.grantee
      AND tg.privilege_type = t.privilege_type
LEFT JOIN information_schema.role_column_grants cg
       ON t.column_name IS NOT NULL
      AND cg.table_schema = 'public'
      AND cg.table_name = t.table_name
      AND cg.grantee = t.grantee
      AND cg.column_name = t.column_name
      AND cg.privilege_type = t.privilege_type
ORDER BY t.table_name, t.grantee, t.column_name NULLS FIRST, t.privilege_type;

-- V12b: unexpected explicit table/column grants.
-- READ-ONLY. Uses pg catalog ACLs so explicit grants are distinguished from
-- effective/inherited privileges. aclexplode() reports explicit ACL entries only;
-- role membership inheritance does not create object ACL rows. NULL relacl/attacl
-- means default catalog ACL (no explicit broad grant on tables/columns).
-- Emits a summary PASS row when no unexpected explicit grants are found and all
-- target tables/roles are visible; emits UNKNOWN when visibility is incomplete.
WITH target_tables(table_name) AS (
    VALUES
        ('profiles'), ('donors'), ('hospitals'), ('requests'),
        ('account_events'), ('notification_outbox'), ('auth_reconciliation')
),
target_roles(role_name) AS (
    VALUES ('PUBLIC'), ('anon'), ('service_role'), ('bdr_api'), ('authenticated')
),
expected_explicit(table_name, role_name, column_name, privilege_type) AS (
    VALUES
        ('donors',              'authenticated', NULL,        'SELECT'),
        ('donors',              'authenticated', NULL,        'INSERT'),
        ('donors',              'authenticated', NULL,        'UPDATE'),
        ('donors',              'authenticated', NULL,        'DELETE'),
        ('hospitals',           'authenticated', NULL,        'SELECT'),
        ('hospitals',           'authenticated', NULL,        'INSERT'),
        ('hospitals',           'authenticated', NULL,        'UPDATE'),
        ('hospitals',           'authenticated', NULL,        'DELETE'),
        ('profiles',            'authenticated', NULL,        'SELECT'),
        ('profiles',            'authenticated', 'full_name', 'UPDATE'),
        ('requests',            'authenticated', NULL,        'SELECT'),
        ('requests',            'authenticated', NULL,        'INSERT'),
        ('requests',            'authenticated', NULL,        'UPDATE'),
        ('requests',            'authenticated', NULL,        'DELETE'),
        ('account_events',      'authenticated', NULL,        'SELECT'),
        ('notification_outbox', 'bdr_api',       NULL,        'SELECT'),
        ('notification_outbox', 'bdr_api',       NULL,        'UPDATE'),
        ('auth_reconciliation', 'bdr_api',       NULL,        'SELECT')
),
table_targets AS (
    SELECT
        tt.table_name,
        c.oid AS table_oid,
        c.relacl
    FROM target_tables tt
    LEFT JOIN pg_class c
           ON c.oid = to_regclass('public.' || tt.table_name)
          AND c.relkind IN ('r', 'p')
),
role_targets AS (
    SELECT
        tr.role_name,
        CASE WHEN tr.role_name = 'PUBLIC' THEN 0::oid ELSE to_regrole(tr.role_name) END AS role_oid,
        CASE WHEN tr.role_name = 'PUBLIC' THEN true ELSE to_regrole(tr.role_name) IS NOT NULL END AS role_visible
    FROM target_roles tr
),
visibility AS (
    SELECT
        EXISTS (SELECT 1 FROM table_targets WHERE table_oid IS NULL) AS any_table_missing,
        EXISTS (SELECT 1 FROM role_targets WHERE NOT role_visible) AS any_role_missing
),
table_acl AS (
    SELECT
        tt.table_name,
        CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee,
        NULL::text AS column_name,
        a.privilege_type,
        'table'::text AS grant_scope,
        'explicit_acl'::text AS grant_source
    FROM table_targets tt
    JOIN LATERAL aclexplode(COALESCE(tt.relacl, acldefault('r', tt.table_oid))) AS a ON tt.table_oid IS NOT NULL
    WHERE a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')
),
column_acl AS (
    SELECT
        tt.table_name,
        CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee,
        att.attname AS column_name,
        a.privilege_type,
        'column'::text AS grant_scope,
        'explicit_acl'::text AS grant_source
    FROM table_targets tt
    JOIN pg_attribute att
           ON tt.table_oid IS NOT NULL
          AND att.attrelid = tt.table_oid
          AND att.attnum > 0
          AND NOT att.attisdropped
          AND att.attacl IS NOT NULL
    JOIN LATERAL aclexplode(att.attacl) AS a ON true
    WHERE a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
),
all_explicit AS (
    SELECT * FROM table_acl
    UNION ALL
    SELECT * FROM column_acl
),
unexpected AS (
    SELECT
        ae.table_name,
        ae.grantee,
        ae.column_name,
        ae.grant_scope,
        ae.grant_source,
        string_agg(DISTINCT ae.privilege_type, ',' ORDER BY ae.privilege_type) AS privileges
    FROM all_explicit ae
    JOIN role_targets rt ON rt.role_name = ae.grantee
    LEFT JOIN expected_explicit ee
           ON ee.table_name = ae.table_name
          AND ee.role_name = ae.grantee
          AND ee.privilege_type = ae.privilege_type
          AND ee.column_name IS NOT DISTINCT FROM ae.column_name
    WHERE ee.table_name IS NULL
    GROUP BY ae.table_name, ae.grantee, ae.column_name, ae.grant_scope, ae.grant_source
)
SELECT
    u.table_name,
    u.grantee,
    u.column_name,
    u.grant_scope,
    u.grant_source,
    u.privileges,
    'FAIL — UNEXPECTED EXPLICIT GRANT' AS result
FROM unexpected u
UNION ALL
SELECT
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    CASE
        WHEN v.any_table_missing OR v.any_role_missing
            THEN 'UNKNOWN — TARGET VISIBILITY INCOMPLETE; NO-ROW PASS NOT ALLOWED'
        ELSE 'PASS — NO UNEXPECTED EXPLICIT GRANTS FOR VISIBLE TARGETS'
    END
FROM visibility v
WHERE NOT EXISTS (SELECT 1 FROM unexpected)
ORDER BY result, table_name NULLS LAST, grantee, column_name NULLS FIRST;

-- V13a: role attributes.
-- READ-ONLY. A role that is absent or not visible is UNKNOWN, never proof of absence.
WITH expected_roles(
    rolname, expected_canlogin, expected_inherit,
    expected_super, expected_bypassrls, expected_replication
) AS (
    VALUES
        ('anon',          false, false, false, false, false),
        ('authenticated', false, false, false, false, false),
        ('service_role',  false, false, false, true,  false),
        ('bdr_api',       true,  false, false, false, false)
)
SELECT
    e.rolname AS expected_role,
    CASE WHEN r.oid IS NULL THEN 'UNKNOWN — ROLE NOT VISIBLE OR ABSENT'
         WHEN (
             r.rolcanlogin, r.rolinherit, r.rolsuper,
             r.rolbypassrls, r.rolreplication
         ) IS DISTINCT FROM (
             e.expected_canlogin, e.expected_inherit, e.expected_super,
             e.expected_bypassrls, e.expected_replication
         ) THEN 'FAIL — ROLE ATTRIBUTE MISMATCH'
         ELSE 'PASS'
    END AS result,
    r.rolcanlogin,
    r.rolinherit,
    r.rolsuper,
    r.rolbypassrls,
    r.rolreplication
FROM expected_roles e
LEFT JOIN pg_roles r ON r.oid = to_regrole(e.rolname)::oid
ORDER BY e.rolname;

-- V13b: bdr_api -> authenticated membership.
-- READ-ONLY. Missing roles are explicit diagnostic results, not query errors.
WITH expected_membership(member_role, target_role) AS (
    VALUES ('bdr_api', 'authenticated')
)
SELECT
    e.member_role,
    e.target_role,
    CASE
        WHEN to_regrole(e.member_role) IS NULL
          OR to_regrole(e.target_role) IS NULL
            THEN 'UNKNOWN — ROLE NOT VISIBLE OR ABSENT'
        WHEN EXISTS (
            SELECT 1
            FROM pg_auth_members m
            WHERE m.member = to_regrole(e.member_role)::oid
              AND m.roleid = to_regrole(e.target_role)::oid
        ) THEN 'PASS'
        ELSE 'FAIL — MEMBERSHIP NOT VISIBLE OR ABSENT'
    END AS result
FROM expected_membership e;

-- V13c: bdr_api USAGE on public.
-- READ-ONLY. Missing role/schema is a diagnostic result, not a function-call error.
WITH target AS (
    SELECT
        to_regrole('bdr_api')     AS bdr_api_role,
        to_regnamespace('public') AS public_schema
)
SELECT
    bdr_api_role::text  AS bdr_api_role,
    public_schema::text AS public_schema,
    CASE
        WHEN bdr_api_role IS NULL THEN 'UNKNOWN — ROLE NOT VISIBLE OR ABSENT'
        WHEN public_schema IS NULL THEN 'UNKNOWN — SCHEMA NOT VISIBLE'
        WHEN has_schema_privilege(bdr_api_role::oid, public_schema::oid, 'USAGE') THEN 'PASS'
        ELSE 'FAIL — USAGE NOT VISIBLE OR ABSENT'
    END AS result
FROM target;

-- V14a: table ownership.
-- READ-ONLY. Replace <TRUSTED_MIGRATION_OWNER> with the approved owner name.
WITH expected_owner(owner_name) AS (
    VALUES ('<TRUSTED_MIGRATION_OWNER>')
),
expected_tables(table_name) AS (
    VALUES
        ('profiles'), ('account_events'),
        ('notification_outbox'), ('auth_reconciliation')
),
targets AS (
    SELECT e.*, to_regclass('public.' || e.table_name) AS table_oid
    FROM expected_tables e
)
SELECT
    t.table_name,
    pg_get_userbyid(c.relowner) AS owner,
    CASE
        WHEN t.table_oid IS NULL THEN 'UNKNOWN — TABLE NOT VISIBLE'
        WHEN pg_get_userbyid(c.relowner) = (SELECT owner_name FROM expected_owner) THEN 'PASS'
        ELSE 'FAIL — OWNER MISMATCH'
    END AS result
FROM targets t
LEFT JOIN pg_class c ON c.oid = t.table_oid
ORDER BY t.table_name;

-- V14b: function ownership.
-- READ-ONLY. Replace <TRUSTED_MIGRATION_OWNER> with the approved owner name.
WITH expected_owner(owner_name) AS (
    VALUES ('<TRUSTED_MIGRATION_OWNER>')
),
expected_functions(proname) AS (
    VALUES
        ('bdr_trusted_backend_session'),
        ('bdr_enqueue_notification'),
        ('bdr_create_registration'),
        ('bdr_create_admin_user'),
        ('bdr_transition_account'),
        ('bdr_record_reconciliation'),
        ('bdr_is_active'),
        ('bdr_is_admin'),
        ('bdr_is_hospital'),
        ('bdr_hospital_id')
)
SELECT
    p.oid::regprocedure AS function_signature,
    pg_get_userbyid(p.proowner) AS owner,
    CASE
        WHEN pg_get_userbyid(p.proowner) = (SELECT owner_name FROM expected_owner) THEN 'PASS'
        ELSE 'FAIL — OWNER MISMATCH'
    END AS result
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN expected_functions ef ON ef.proname = p.proname
WHERE n.nspname = 'public'
ORDER BY function_signature::text;

-- V15: status distribution and missing-status detection.
-- READ-ONLY. GATE: run ONLY after V5 confirms public.profiles is present.
-- to_jsonb() prevents an undefined-column error when status is missing. RLS can
-- still hide rows; zero rows must be recorded as UNKNOWN, not as schema proof.
WITH target AS (
    SELECT to_regclass('public.profiles') AS profiles_oid
),
status_flag AS (
    SELECT EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = (SELECT profiles_oid FROM target)
          AND attname = 'status'
          AND attnum > 0
          AND NOT attisdropped
    ) AS status_column_present
)
SELECT
    sf.status_column_present,
    coalesce(to_jsonb(p) ->> 'status', '<MISSING_STATUS_COLUMN>') AS status,
    count(*) AS profiles,
    CASE
        WHEN NOT sf.status_column_present THEN 'FAIL — STATUS COLUMN NOT VISIBLE'
        WHEN count(*) = 0 THEN 'UNKNOWN — NO ROWS VISIBLE UNDER RLS'
        WHEN coalesce(to_jsonb(p) ->> 'status', '<MISSING_STATUS_COLUMN>') = '<MISSING_STATUS_COLUMN>'
             THEN 'FAIL — STATUS COLUMN NOT VISIBLE'
        WHEN coalesce(to_jsonb(p) ->> 'status', '<MISSING_STATUS_COLUMN>')
             IN ('pending', 'approved', 'active', 'rejected', 'suspended')
             THEN 'PASS'
        ELSE 'FAIL — UNEXPECTED STATUS'
    END AS result
FROM public.profiles p
CROSS JOIN status_flag sf
GROUP BY sf.status_column_present, coalesce(to_jsonb(p) ->> 'status', '<MISSING_STATUS_COLUMN>')
ORDER BY status;
```

---

## Expected results, including missing-object results

| Query | Fully migrated expectation | Missing-object / conflict result |
|---|---|---|
| **V0** | At least two facts independently match the intended target. Record `PASS` only after operator comparison. | Ambiguous or production-looking identity = `STOP — HUMAN REVIEW REQUIRED`. The query never fails because schema objects are absent. |
| **V1** | `ledger_table` non-null and `PASS — LEDGER READABLE` on Supabase tooling-managed projects. | `UNKNOWN — LEDGER TABLE NOT VISIBLE` / `UNKNOWN — LEDGER NOT READABLE`. Absence of visibility is not proof the ledger is empty. |
| **V2** *(gated)* | Rows for versions beginning `0011` and `0012`. | Zero, one, or two rows may disagree with schema. Ledger presence is not proof of applied objects; ledger absence is not proof of absence. |
| **V3a / V3b** *(V3b gated)* | Django table may exist; it is not evidence for Supabase SQL migrations. | `UNKNOWN — DJANGO LEDGER NOT VISIBLE` when absent/unreadable. |
| **V4** | `status` = `character varying(20)`, NOT NULL, default `'active'::character varying`; `role` nullable; `email` = `character varying(320)` nullable; `phone` = `character varying(40)` nullable; `updated_at` = `timestamp with time zone` NOT NULL default `now()`. Defaults are compared after normalizing whitespace/case to tolerate common PostgreSQL formatting; columns with no expected default must have no observed default. | Missing `profiles` = every row `UNKNOWN — TABLE NOT VISIBLE`. Missing `status` = `FAIL — COLUMN MISSING`. Type/nullability/default mismatches = `FAIL — TYPE MISMATCH` / `FAIL — NULLABILITY MISMATCH` / `FAIL — DEFAULT MISSING` / `FAIL — UNEXPECTED DEFAULT` / `FAIL — DEFAULT MISMATCH`. |
| **V5** | All listed objects present. | Any `UNKNOWN — OBJECT NOT VISIBLE`. `account_events`/`notification_outbox`/`auth_reconciliation` not visible indicates incomplete `0011` only after privileged confirmation; `bdr_is_active()` not visible indicates `0012` not applied or not visible. |
| **V6** | Nine named constraints present with definitions matching 0011. `convalidated=false` is reported as `PASS — CONSTRAINT PRESENT BUT NOT VALIDATED`; `convalidated=true` is reported as `PASS — CONSTRAINT PRESENT AND VALIDATED`. A validated constraint is a legitimate stronger state, not a failure. | Missing table = `UNKNOWN — CATALOG VISIBILITY / TABLE NOT VISIBLE`. Missing constraint = `FAIL — CONSTRAINT MISSING`. Definition mismatch = `FAIL — CONSTRAINT DEFINITION MISMATCH` even if validated. Catalog visibility uncertainty = `UNKNOWN — CATALOG VISIBILITY`. |
| **V7** | Six named indexes present with documented predicates. | Missing index = `UNKNOWN — INDEX NOT VISIBLE`. Missing `profiles_pending_email_unique` can indicate partial `0011` or a duplicate-data blocker. |
| **V8** | Three named triggers present, all BEFORE UPDATE calling `set_updated_at()`. | Missing table/trigger = `UNKNOWN`/`FAIL` rows, no error. |
| **V9** | Guard: not definer, `search_path=pg_catalog`. Workflow functions: definer, `search_path=public, pg_catalog`. Helpers: definer, `search_path=pg_catalog, pg_temp`, body contains `p.status = 'active'`. All `*_exists = true`; `public_execute_result = PASS`; `acl_state_result = PASS — EXPLICIT ACL`. | Missing functions = fewer rows. Missing roles produce `*_exists = false` and NULL privilege columns, no error. `proacl IS NULL` = `FAIL — DEFAULT ACL (IMPLICIT PUBLIC EXECUTE)` because PostgreSQL's default function ACL grants PUBLIC EXECUTE implicitly; this is distinct from an explicit PUBLIC ACL entry. |
| **V10** | Guard and five workflow functions: explicit grantee `bdr_api` only. Four helpers: explicit grantees `authenticated`, `service_role`; no direct `bdr_api` grant. | `<NONE>` for `explicit_execute_grantees` with `PASS — EXPLICIT ACL` means no explicit EXECUTE ACL rows; compare with V9 effective privileges. `FAIL — DEFAULT ACL` means implicit PUBLIC EXECUTE/default ACL, not an explicit PUBLIC grant. `FAIL — PUBLIC/BROWSER GRANTEE` means an explicit ACL entry exists. |
| **V11a / V11b** | RLS enabled on seven tables; all 17 named policies present. | Missing table/policy = `UNKNOWN`/`FAIL` rows, no error. |
| **V12a / V12b** | V12a: every expected table/column grant is `PASS`. V12b: one summary row `PASS — NO UNEXPECTED EXPLICIT GRANTS FOR VISIBLE TARGETS`. | V12a missing table/role/grant = `UNKNOWN — TABLE NOT VISIBLE` / `UNKNOWN — ROLE NOT VISIBLE OR ABSENT` / `UNKNOWN — GRANT NOT VISIBLE`; never PASS. V12b reports explicit ACL entries only (not inherited role membership): unexpected explicit grants = `FAIL — UNEXPECTED EXPLICIT GRANT`; incomplete target visibility = `UNKNOWN — TARGET VISIBILITY INCOMPLETE; NO-ROW PASS NOT ALLOWED`. |
| **V13a** | Four rows, all `PASS`; `bdr_api` is LOGIN, NOINHERIT, non-superuser, NOBYPASSRLS, NOREPLICATION. | `UNKNOWN — ROLE NOT VISIBLE OR ABSENT` is a diagnostic result, not proof of absence. Attribute mismatch = `FAIL`. |
| **V13b** | One row, `PASS`. | `UNKNOWN — ROLE NOT VISIBLE OR ABSENT` or `FAIL — MEMBERSHIP NOT VISIBLE OR ABSENT`; no query error. |
| **V13c** | One row, `PASS`. | `UNKNOWN — ROLE NOT VISIBLE OR ABSENT`, `UNKNOWN — SCHEMA NOT VISIBLE`, or `FAIL — USAGE NOT VISIBLE OR ABSENT`; no query error. |
| **V14a / V14b** | Owners equal `<TRUSTED_MIGRATION_OWNER>`. | Missing objects = `UNKNOWN`/fewer rows; owner mismatch = `FAIL`. Owner-implicit rights are not enumerated by this check. |
| **V15** *(gated)* | Status values limited to `pending`, `approved`, `active`, `rejected`, `suspended`; bootstrapped profiles expected `active`. | `<MISSING_STATUS_COLUMN>` or `status_column_present = false` = `FAIL — STATUS COLUMN NOT VISIBLE`. Zero rows under RLS = `UNKNOWN — NO ROWS VISIBLE UNDER RLS`. Do not run if V5 shows `public.profiles` not visible. |

---

## Corrections made during the independent audit

1. **V6 rewritten for missing-object safety, validation-state accuracy, and definition checking.** The query resolves names with `to_regclass('public.' || table_name)` and joins by OID, so missing tables/constraints return explicit labels instead of raising conversion errors. It no longer treats a validated `NOT VALID` constraint as failure: `convalidated=true` is `PASS — CONSTRAINT PRESENT AND VALIDATED`, a legitimate stronger state. It reports missing, present-not-validated, present-validated, definition-mismatch, and unknown-catalog-visibility states separately, and it fails definition mismatches even when validated.

2. **V9 rewritten so missing roles cannot cause `has_function_privilege` errors.** The earlier literal-role calls failed when `anon`, `authenticated`, `service_role`, or `bdr_api` was absent. The replacement uses `to_regrole()`, `*_exists` flags, and `CASE` guards around every role-specific privilege check.

3. **V13c rewritten to report a missing `bdr_api` role diagnostically.** It now resolves `bdr_api` with `to_regrole()` and returns an explicit result label instead of calling `has_schema_privilege()` with a missing role name.

4. **PUBLIC privilege checks corrected.** The earlier ACL-derived `public_execute` could report `false` for `proacl IS NULL`, even though PostgreSQL's default ACL grants PUBLIC EXECUTE. V9 now checks effective PUBLIC EXECUTE with `has_function_privilege('PUBLIC', ...)` and adds `acl_state_result`; V10 also reports `FAIL — DEFAULT ACL` for `proacl IS NULL`.

5. **Explicit ACL vs effective privilege separated.** V9 reports effective/inherited privileges and role existence; V10 reports only explicit ACL entries and now includes functions with no ACL rows. This prevents inherited `authenticated` access from being mistaken for a direct `bdr_api` grant.

6. **V4 made safe for missing objects and complete contract checks.** It emits one labelled row for each expected column when `public.profiles` is missing, and it compares column existence, exact PostgreSQL type, nullability, and default expression. Defaults are normalized for whitespace/case formatting; missing defaults, unexpected defaults, and mismatched defaults are `FAIL`, and columns with intentionally unspecified defaults (`expected_default IS NULL`) require no observed default.

7. **V7, V8, V11a, and V11b now emit missing-object rows.** They use expected-object lists and left joins so absent indexes, triggers, tables, or policies are visible as `UNKNOWN`/`FAIL` diagnostics.

8. **V12 rewritten for catalog-correct table/column grant checks.** V12a uses `information_schema.role_table_grants` for table-level grants and `information_schema.role_column_grants` for column-level grants, because `role_table_grants` has no `column_name`. It reports missing table/role/grant visibility as `UNKNOWN`, never PASS. V12b inspects explicit table and column ACL entries via `pg_class.relacl`/`pg_attribute.attacl` and `aclexplode()`, covers `PUBLIC`, `anon`, `service_role`, `bdr_api`, and `authenticated`, reports unexpected explicit grants, and emits an explicit UNKNOWN summary when target visibility is incomplete so no-row results cannot be misread as PASS. Inherited role membership is not treated as an unexpected object ACL entry.

9. **V13a/V13b now distinguish state from proof.** A role or membership that is absent or not visible is reported as `UNKNOWN`, never as definitive proof that the object does not exist.

10. **Ownership checks no longer imply owner-only access.** V14 reports owner names only. The limitations state that owner-implicit privileges and default privileges are not fully enumerated.

11. **V15 made safe for a missing `status` column.** `to_jsonb()` prevents an undefined-column error; `status_column_present` and explicit result labels prevent a missing column from being confused with an RLS-hidden row set.

12. **Result labels added throughout.** Every query now has an explicit `result`-style column or a documented operator label rule using `PASS`, `FAIL`, `UNKNOWN`, `NOT APPLICABLE`, and `STOP — HUMAN REVIEW REQUIRED`.

13. **Gates tightened.** V2, V3b, and V15 state exactly which earlier result must be reviewed. V1 and V3a now also report ledger visibility before gated queries are used.

14. **Identity limitations made explicit.** V0 records facts but does not claim those facts alone prove the intended database. Operator evidence from deployment configuration is mandatory.

---

## Confirmation: no writes or privilege changes

Every statement in the verification script is a `SELECT` or a `WITH ... SELECT`. The script contains:

- no DDL: no `CREATE`, `ALTER`, `DROP`, `COMMENT`, `TRUNCATE`, or `REINDEX`;
- no DML: no `INSERT`, `UPDATE`, `DELETE`, `MERGE`, or data-modifying CTE;
- no role/privilege changes: no `CREATE ROLE`, `ALTER ROLE`, `GRANT`, or `REVOKE`;
- no session or transaction writes: no `SET`, `RESET`, `BEGIN`, `COMMIT`, `ROLLBACK`, `DO`, `EXECUTE`, or `CALL`;
- no ledger writes;
- no dynamic execution or side-effecting procedure calls.

`to_regclass`, `to_regprocedure`, `to_regrole`, `to_regnamespace`, `has_table_privilege`, `has_function_privilege`, `has_schema_privilege`, `pg_get_*`, `aclexplode`, `unnest`, and `to_jsonb` are used only for read-only introspection.

---

## Remaining limitations

1. **Identity proof.** Database name, role, host, and port are facts, not proof of the intended project. The operator must compare them with independently recorded deployment evidence. Do not print connection strings or secrets while doing so.
2. **Catalog visibility.** Missing visibility produces `UNKNOWN`. Do not convert `UNKNOWN` into `FAIL` or an object-absence claim without privileged confirmation.
3. **Ledger semantics.** `supabase_migrations.schema_migrations` may be absent, unreadable, or populated with tooling-specific version strings. Ledger/schema disagreement is detected, not explained.
4. **Grant visibility.** V12a uses `information_schema` views and may omit grants not visible to the current role; missing visibility is `UNKNOWN`, not PASS. V12b uses `pg_class.relacl` / `pg_attribute.attacl` and `aclexplode()` for explicit ACL entries, but it still depends on catalog visibility and role resolution. Confirm unexpected or missing grants under an approved privileged session before final classification.
5. **Effective access model.** `has_function_privilege` reflects the named role's privileges; it does not fully model `SET LOCAL ROLE`, `NOINHERIT`, `SET ROLE`, or transaction-local request contexts. V9 explicit role flags and V10 explicit ACLs must be interpreted together.
6. **Owner implicit rights and default privileges.** `aclexplode` shows explicit ACL entries only. `proacl IS NULL` is flagged, but `ALTER DEFAULT PRIVILEGES` history and all owner-implicit rights are not fully reconstructed.
7. **Name-based detection.** Exact schema/object names are required. Renamed objects or objects outside `public` will be reported as not visible.
8. **Function text comparison.** `pg_get_functiondef()` formatting varies by PostgreSQL version; compare bodies semantically, not byte-for-byte.
9. **Constraint validation history.** `convalidated` shows current state, not why it changed. A `PASS — CONSTRAINT PRESENT AND VALIDATED` result for a constraint originally added `NOT VALID` may be an intentional explicit validation after cleanup or evidence of a rerun; it is not a schema failure, but it should be reviewed against migration/ops history.
10. **Runtime behavior.** These queries do not verify JWT signature validation, middleware behavior, real JWT/API authorization, notification delivery, or workflow function execution.
11. **V15 gate.** V15 requires `public.profiles` to be present. It is safe against a missing `status` column, not a missing table, and RLS may hide all rows.
12. **No hosted proof.** This script diagnoses catalog state only. It cannot prove which database the failing Render process queried, whether migrations were applied through tooling, or whether production is fixed.
