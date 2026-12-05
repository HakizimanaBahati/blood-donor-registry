-- 0011_registration_workflow.sql
-- Registration lifecycle, audit events and a durable notification outbox.
--
-- ── Idempotent bdr_api bootstrap/validation ──────────────────────────────────
-- Supabase SQL Editor cannot ALTER existing roles. Create bdr_api if absent;
-- otherwise verify its attributes without mutating the existing role.
DO $bootstrap$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bdr_api') THEN
        CREATE ROLE bdr_api LOGIN NOINHERIT NOSUPERUSER NOREPLICATION NOBYPASSRLS;
    ELSIF EXISTS (
        SELECT 1
        FROM pg_roles
        WHERE rolname = 'bdr_api'
          AND (rolsuper OR NOT rolcanlogin OR rolinherit OR rolreplication OR rolbypassrls)
    ) THEN
        RAISE EXCEPTION
            'bdr_api role attributes are unsafe; require LOGIN, NOINHERIT, NOSUPERUSER, NOREPLICATION, NOBYPASSRLS';
    END IF;
END
$bootstrap$;

GRANT USAGE ON SCHEMA public TO bdr_api;
GRANT authenticated TO bdr_api;

-- Trusted execution model
-- -----------------------
-- Django opens the production database session as bdr_api (the documented
-- least-privilege login role). Protected requests call SET LOCAL ROLE
-- authenticated so RLS can see the verified JWT subject. SECURITY DEFINER
-- workflow functions are therefore granted to bdr_api only and check
-- session_user. A PostgREST browser session has session_user = authenticator,
-- so it cannot pass this guard even if it calls the function through RPC.
-- Locally the isolated test cluster uses the postgres session role; that is
-- allowed only because it is the trusted test login, never a browser role.
-- Caller-controlled GUCs are used only for the audit actor after the trusted
-- session check has passed; they are never an authorization mechanism.

-- ── Trusted session guard ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.bdr_trusted_backend_session()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $fn$
    SELECT session_user IN ('bdr_api', 'postgres');
$fn$;

REVOKE ALL ON FUNCTION public.bdr_trusted_backend_session() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bdr_trusted_backend_session() TO bdr_api;

-- ── Profile lifecycle columns ────────────────────────────────────────────────
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS status varchar(20) NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS email varchar(320),
    ADD COLUMN IF NOT EXISTS phone varchar(40),
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Existing bootstrapped/active profiles keep working. Their email is copied from
-- auth.users where available; role/status are not rewritten.
UPDATE public.profiles p
SET email = u.email
FROM auth.users u
WHERE p.id = u.id AND p.email IS NULL;

-- Constraints are added NOT VALID so pre-existing rows are never deleted or
-- rewritten by this migration. They still apply to every new write. Operators
-- should run the pre-migration diagnostic in docs/REGISTRATION_WORKFLOW.md,
-- resolve any legacy violations, then VALIDATE each constraint explicitly.
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_status_valid;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_status_valid
    CHECK (status IN ('pending', 'approved', 'active', 'rejected', 'suspended')) NOT VALID;

-- Registration starts with no role; only the admin workflow may assign one.
ALTER TABLE public.profiles ALTER COLUMN role DROP NOT NULL;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_valid;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_valid
    CHECK (role IS NULL OR role IN ('admin', 'hospital')) NOT VALID;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_hospital_consistent;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_hospital_consistent CHECK (
    (role IS NULL AND hospital_id IS NULL)
    OR (role = 'admin' AND hospital_id IS NULL)
    OR (role = 'hospital' AND hospital_id IS NOT NULL)
) NOT VALID;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_email_format;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_email_format
    CHECK (email IS NULL OR email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') NOT VALID;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_phone_format;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_phone_format
    CHECK (phone IS NULL OR phone ~ '^[+]?[0-9][0-9() .-]{6,35}$') NOT VALID;

-- A non-unique lookup index is safe with legacy case-insensitive duplicates.
-- The unique index covers pending registrations only, so it prevents concurrent
-- duplicate submissions without blocking an operator from applying this
-- migration to an existing dataset that already contains duplicates.
CREATE INDEX IF NOT EXISTS profiles_email_lower_idx
    ON public.profiles (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_pending_email_unique
    ON public.profiles (lower(email)) WHERE email IS NOT NULL AND status = 'pending';

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── Audit events ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.account_events (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    actor_id        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    action          varchar(40) NOT NULL,
    previous_status varchar(20),
    new_status      varchar(20),
    previous_role   varchar(20),
    new_role        varchar(20),
    details         jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT account_events_action_valid CHECK (
        action IN (
            'registration_submitted',
            'admin_account_created',
            'registration_approved',
            'role_assigned',
            'account_activated',
            'registration_rejected',
            'account_suspended',
            'account_reactivated'
        )
    )
);

-- ── Notification outbox ──────────────────────────────────────────────────────
-- Rows are written in the same database transaction as the state change. Email
-- delivery is at-least-once: if a worker crashes after SMTP accepts a message
-- but before it records success, a later worker may send the same message again.
CREATE TABLE IF NOT EXISTS public.notification_outbox (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dedupe_key      varchar(200) UNIQUE,
    recipient       varchar(320) NOT NULL,
    subject         varchar(300) NOT NULL,
    body            text NOT NULL,
    event_type      varchar(60) NOT NULL,
    profile_id      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    status          varchar(20) NOT NULL DEFAULT 'queued',
    attempts        integer NOT NULL DEFAULT 0,
    claim_token     uuid,
    lease_expires_at timestamptz,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    last_error      text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    sent_at         timestamptz,
    CONSTRAINT notification_outbox_status_valid
        CHECK (status IN ('queued', 'processing', 'sent', 'failed'))
);

ALTER TABLE public.notification_outbox ADD COLUMN IF NOT EXISTS claim_token uuid;
ALTER TABLE public.notification_outbox ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;

ALTER TABLE public.notification_outbox DROP CONSTRAINT IF EXISTS notification_outbox_status_valid;
ALTER TABLE public.notification_outbox ADD CONSTRAINT notification_outbox_status_valid
    CHECK (status IN ('queued', 'processing', 'sent', 'failed'));

ALTER TABLE public.notification_outbox DROP CONSTRAINT IF EXISTS notification_outbox_event_type_valid;
ALTER TABLE public.notification_outbox ADD CONSTRAINT notification_outbox_event_type_valid
    CHECK (event_type IN (
        'registration_received',
        'admin_registration_required',
        'account_approve',
        'account_activate',
        'account_reactivate',
        'account_reject',
        'account_suspend',
        'admin_account_created'
    )) NOT VALID;

CREATE INDEX IF NOT EXISTS notification_outbox_due_idx
    ON public.notification_outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS notification_outbox_lease_idx
    ON public.notification_outbox (status, lease_expires_at);

-- ── Safe reconciliation for failed Auth cleanup ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.auth_reconciliation (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_user_id uuid NOT NULL,
    email        varchar(320),
    reason       varchar(60) NOT NULL,
    resolved_at  timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT auth_reconciliation_reason_valid CHECK (
        reason IN (
            'duplicate_profile',
            'profile_creation_failed',
            'admin_profile_creation_failed'
        )
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS auth_reconciliation_open_idx
    ON public.auth_reconciliation (auth_user_id, reason) WHERE resolved_at IS NULL;

-- ── Enqueue helper ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.bdr_enqueue_notification(
    p_dedupe_key varchar,
    p_recipient varchar,
    p_subject varchar,
    p_body text,
    p_event_type varchar,
    p_profile_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
DECLARE
    v_recipient varchar := lower(btrim(p_recipient));
    v_event     varchar := lower(btrim(p_event_type));
    v_key       varchar := nullif(btrim(p_dedupe_key), '');
BEGIN
    IF NOT public.bdr_trusted_backend_session() THEN
        RAISE EXCEPTION 'privileged_operation_forbidden' USING ERRCODE = '42501';
    END IF;

    IF v_recipient IS NULL
       OR char_length(v_recipient) > 320
       OR v_recipient !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
        RAISE EXCEPTION 'invalid_recipient';
    END IF;
    IF p_subject IS NULL OR char_length(btrim(p_subject)) NOT BETWEEN 1 AND 300 THEN
        RAISE EXCEPTION 'invalid_subject';
    END IF;
    IF p_body IS NULL OR char_length(p_body) NOT BETWEEN 1 AND 10000 THEN
        RAISE EXCEPTION 'invalid_body';
    END IF;
    IF v_event IS NULL OR v_event NOT IN (
        'registration_received',
        'admin_registration_required',
        'account_approve',
        'account_activate',
        'account_reactivate',
        'account_reject',
        'account_suspend',
        'admin_account_created'
    ) THEN
        RAISE EXCEPTION 'invalid_event_type';
    END IF;
    IF v_key IS NOT NULL
       AND (char_length(v_key) > 200 OR v_key !~ '^[A-Za-z0-9:._-]+$') THEN
        RAISE EXCEPTION 'invalid_dedupe_key';
    END IF;
    IF p_profile_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profile_id) THEN
        RAISE EXCEPTION 'invalid_profile';
    END IF;

    INSERT INTO public.notification_outbox (
        dedupe_key, recipient, subject, body, event_type, profile_id
    )
    VALUES (
        v_key, v_recipient, btrim(p_subject), p_body, v_event, p_profile_id
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_enqueue_notification(varchar, varchar, varchar, text, varchar, uuid)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bdr_enqueue_notification(varchar, varchar, varchar, text, varchar, uuid)
    TO bdr_api;

-- ── Public registration helper ───────────────────────────────────────────────
-- Called by Django after it creates the Supabase Auth user through the server-
-- side Admin REST API. It only creates a pending profile with no role.
CREATE OR REPLACE FUNCTION public.bdr_create_registration(
    p_user_id uuid,
    p_full_name varchar,
    p_email varchar,
    p_phone varchar
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
DECLARE
    v_email varchar := lower(btrim(p_email));
BEGIN
    IF NOT public.bdr_trusted_backend_session() THEN
        RAISE EXCEPTION 'privileged_operation_forbidden' USING ERRCODE = '42501';
    END IF;
    IF p_user_id IS NULL OR p_full_name IS NULL
       OR char_length(btrim(p_full_name)) NOT BETWEEN 2 AND 200 THEN
        RAISE EXCEPTION 'invalid_profile_input';
    END IF;
    IF v_email IS NULL OR char_length(v_email) > 320
       OR v_email !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
        RAISE EXCEPTION 'invalid_email';
    END IF;
    IF p_phone IS NULL OR btrim(p_phone) !~ '^[+]?[0-9][0-9() .-]{6,35}$' THEN
        RAISE EXCEPTION 'invalid_phone';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
        RAISE EXCEPTION 'auth_user_not_found';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = p_user_id OR lower(email) = v_email
    ) THEN
        RETURN false;
    END IF;

    BEGIN
        INSERT INTO public.profiles (id, full_name, email, phone, role, status)
        VALUES (p_user_id, btrim(p_full_name), v_email, btrim(p_phone), NULL, 'pending');
    EXCEPTION WHEN unique_violation THEN
        -- A concurrent registration or admin create won the race.
        RETURN false;
    END;

    INSERT INTO public.account_events (profile_id, actor_id, action, previous_status, new_status, details)
    VALUES (p_user_id, p_user_id, 'registration_submitted', NULL, 'pending', '{}'::jsonb);

    RETURN true;
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_create_registration(uuid, varchar, varchar, varchar)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bdr_create_registration(uuid, varchar, varchar, varchar)
    TO bdr_api;

-- ── Admin account creation helper ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.bdr_create_admin_user(
    p_user_id uuid,
    p_full_name varchar,
    p_email varchar,
    p_phone varchar,
    p_role varchar,
    p_hospital_id uuid,
    p_status varchar
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
DECLARE
    v_actor  uuid := public.bdr_uid();
    v_email  varchar := lower(btrim(p_email));
BEGIN
    IF NOT public.bdr_trusted_backend_session() THEN
        RAISE EXCEPTION 'privileged_operation_forbidden' USING ERRCODE = '42501';
    END IF;
    IF v_actor IS NULL OR NOT public.bdr_is_admin() THEN
        RAISE EXCEPTION 'admin_required';
    END IF;
    IF v_actor = p_user_id THEN
        RAISE EXCEPTION 'self_change_forbidden';
    END IF;
    IF p_role IS NULL OR p_role NOT IN ('admin', 'hospital') THEN
        RAISE EXCEPTION 'role_required';
    END IF;
    IF p_status IS NULL OR p_status NOT IN ('approved', 'active') THEN
        RAISE EXCEPTION 'invalid_status';
    END IF;
    IF (p_role = 'hospital' AND p_hospital_id IS NULL)
       OR (p_role = 'admin' AND p_hospital_id IS NOT NULL) THEN
        RAISE EXCEPTION 'hospital_mismatch';
    END IF;
    IF v_email IS NULL OR char_length(v_email) > 320
       OR v_email !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN
        RAISE EXCEPTION 'invalid_email';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
        RAISE EXCEPTION 'auth_user_not_found';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = p_user_id OR lower(email) = v_email
    ) THEN
        RAISE EXCEPTION 'duplicate_profile';
    END IF;

    BEGIN
        INSERT INTO public.profiles (
            id, full_name, email, phone, role, hospital_id, status
        )
        VALUES (
            p_user_id, btrim(p_full_name), v_email, btrim(p_phone),
            p_role, p_hospital_id, p_status
        );
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'duplicate_profile';
    END;

    INSERT INTO public.account_events (
        profile_id, actor_id, action, previous_status, new_status,
        previous_role, new_role, details
    )
    VALUES (
        p_user_id, v_actor, 'admin_account_created', NULL, p_status, NULL, p_role,
        jsonb_build_object('email', v_email)
    );
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_create_admin_user(uuid, varchar, varchar, varchar, varchar, uuid, varchar)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bdr_create_admin_user(uuid, varchar, varchar, varchar, varchar, uuid, varchar)
    TO bdr_api;

-- ── Admin lifecycle transitions ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.bdr_transition_account(
    p_user_id uuid,
    p_action varchar,
    p_role varchar DEFAULT NULL,
    p_hospital_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
DECLARE
    v_actor        uuid := public.bdr_uid();
    v_old_status   varchar(20);
    v_old_role     varchar(20);
    v_old_hospital uuid;
    v_new_status   varchar(20);
    v_new_role     varchar(20);
    v_new_hospital uuid;
    v_event        varchar(40);
BEGIN
    IF NOT public.bdr_trusted_backend_session() THEN
        RAISE EXCEPTION 'privileged_operation_forbidden' USING ERRCODE = '42501';
    END IF;
    IF v_actor IS NULL OR NOT public.bdr_is_admin() THEN
        RAISE EXCEPTION 'admin_required';
    END IF;
    IF v_actor = p_user_id THEN
        RAISE EXCEPTION 'self_change_forbidden';
    END IF;

    SELECT status, role, hospital_id
    INTO v_old_status, v_old_role, v_old_hospital
    FROM public.profiles
    WHERE id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'profile_not_found';
    END IF;

    v_new_status := v_old_status;
    v_new_role := v_old_role;
    v_new_hospital := v_old_hospital;

    CASE lower(btrim(p_action))
        WHEN 'approve' THEN
            IF v_old_status <> 'pending' THEN RAISE EXCEPTION 'invalid_transition'; END IF;
            IF p_role IS NULL OR p_role NOT IN ('admin', 'hospital') THEN
                RAISE EXCEPTION 'role_required';
            END IF;
            IF (p_role = 'hospital' AND p_hospital_id IS NULL)
               OR (p_role = 'admin' AND p_hospital_id IS NOT NULL) THEN
                RAISE EXCEPTION 'hospital_mismatch';
            END IF;
            v_new_status := 'approved';
            v_new_role := p_role;
            v_new_hospital := p_hospital_id;
            v_event := 'registration_approved';
        WHEN 'assign_role' THEN
            IF p_role IS NULL OR p_role NOT IN ('admin', 'hospital') THEN
                RAISE EXCEPTION 'role_required';
            END IF;
            IF (p_role = 'hospital' AND p_hospital_id IS NULL)
               OR (p_role = 'admin' AND p_hospital_id IS NOT NULL) THEN
                RAISE EXCEPTION 'hospital_mismatch';
            END IF;
            v_new_role := p_role;
            v_new_hospital := p_hospital_id;
            v_event := 'role_assigned';
        WHEN 'activate' THEN
            -- A first activation requires a prior approval. Reactivation of a
            -- suspended account uses its own distinct action.
            IF v_old_status <> 'approved' OR v_old_role IS NULL THEN
                RAISE EXCEPTION 'invalid_transition';
            END IF;
            v_new_status := 'active';
            v_event := 'account_activated';
        WHEN 'reject' THEN
            IF v_old_status NOT IN ('pending', 'approved') THEN
                RAISE EXCEPTION 'invalid_transition';
            END IF;
            v_new_status := 'rejected';
            v_event := 'registration_rejected';
        WHEN 'suspend' THEN
            IF v_old_status <> 'active' THEN RAISE EXCEPTION 'invalid_transition'; END IF;
            v_new_status := 'suspended';
            v_event := 'account_suspended';
        WHEN 'reactivate' THEN
            IF v_old_status <> 'suspended' OR v_old_role IS NULL THEN
                RAISE EXCEPTION 'invalid_transition';
            END IF;
            v_new_status := 'active';
            v_event := 'account_reactivated';
        ELSE
            RAISE EXCEPTION 'invalid_action';
    END CASE;

    UPDATE public.profiles
    SET status = v_new_status, role = v_new_role, hospital_id = v_new_hospital
    WHERE id = p_user_id;

    INSERT INTO public.account_events (
        profile_id, actor_id, action, previous_status, new_status,
        previous_role, new_role, details
    )
    VALUES (
        p_user_id, v_actor, v_event, v_old_status, v_new_status,
        v_old_role, v_new_role, '{}'::jsonb
    );
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_transition_account(uuid, varchar, varchar, uuid)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bdr_transition_account(uuid, varchar, varchar, uuid)
    TO bdr_api;

-- ── Reconciliation helper ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.bdr_record_reconciliation(
    p_auth_user_id uuid,
    p_email varchar,
    p_reason varchar
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
DECLARE
    v_reason varchar := lower(btrim(p_reason));
    v_email  varchar := nullif(lower(btrim(p_email)), '');
BEGIN
    IF NOT public.bdr_trusted_backend_session() THEN
        RAISE EXCEPTION 'privileged_operation_forbidden' USING ERRCODE = '42501';
    END IF;
    IF p_auth_user_id IS NULL THEN RAISE EXCEPTION 'invalid_auth_user'; END IF;
    IF v_reason NOT IN (
        'duplicate_profile',
        'profile_creation_failed',
        'admin_profile_creation_failed'
    ) THEN
        RAISE EXCEPTION 'invalid_reason';
    END IF;
    IF v_email IS NOT NULL AND char_length(v_email) > 320 THEN
        RAISE EXCEPTION 'invalid_email';
    END IF;

    INSERT INTO public.auth_reconciliation (auth_user_id, email, reason)
    VALUES (p_auth_user_id, v_email, v_reason)
    ON CONFLICT (auth_user_id, reason) WHERE resolved_at IS NULL DO NOTHING;
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_record_reconciliation(uuid, varchar, varchar)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bdr_record_reconciliation(uuid, varchar, varchar)
    TO bdr_api;

-- ── RLS and least-privilege table grants ─────────────────────────────────────
ALTER TABLE public.account_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_events_select_policy ON public.account_events;
CREATE POLICY account_events_select_policy ON public.account_events
    FOR SELECT TO authenticated
    USING (public.bdr_is_admin() OR profile_id = public.bdr_uid());

REVOKE ALL ON public.account_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.account_events TO authenticated;

-- Browser clients get no direct outbox access. The outbox worker uses bdr_api
-- and needs only SELECT/UPDATE; inserts go through the validated function.
ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_outbox FROM anon, authenticated, service_role, PUBLIC;
GRANT SELECT, UPDATE ON public.notification_outbox TO bdr_api;

DROP POLICY IF EXISTS notification_outbox_backend_policy ON public.notification_outbox;
CREATE POLICY notification_outbox_backend_policy ON public.notification_outbox
    FOR ALL TO bdr_api
    USING (true) WITH CHECK (true);

ALTER TABLE public.auth_reconciliation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auth_reconciliation FROM anon, authenticated, service_role, PUBLIC;
GRANT SELECT ON public.auth_reconciliation TO bdr_api;

DROP POLICY IF EXISTS auth_reconciliation_backend_select ON public.auth_reconciliation;
CREATE POLICY auth_reconciliation_backend_select ON public.auth_reconciliation
    FOR SELECT TO bdr_api
    USING (true);
