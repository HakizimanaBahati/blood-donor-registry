-- 0013_profile_management.sql
-- Self-service profile editing and administrator recovery for Auth users whose
-- registry profile was not created by an earlier/partially deployed workflow.

BEGIN;

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS avatar_path varchar(100);

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_avatar_path_valid;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_avatar_path_valid
    CHECK (avatar_path IS NULL OR avatar_path = (id::text || '/avatar')) NOT VALID;

ALTER TABLE public.account_events DROP CONSTRAINT IF EXISTS account_events_action_valid;
ALTER TABLE public.account_events ADD CONSTRAINT account_events_action_valid
    CHECK (action IN (
        'registration_submitted',
        'admin_account_created',
        'registration_approved',
        'role_assigned',
        'account_activated',
        'registration_rejected',
        'account_suspended',
        'account_reactivated',
        'auth_user_reconciled'
    ));

CREATE OR REPLACE FUNCTION public.bdr_update_own_profile(
    p_user_id uuid,
    p_full_name varchar,
    p_phone varchar,
    p_avatar_path varchar
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
DECLARE
    v_actor uuid := public.bdr_uid();
BEGIN
    IF NOT public.bdr_trusted_backend_session() THEN
        RAISE EXCEPTION 'privileged_operation_forbidden' USING ERRCODE = '42501';
    END IF;
    IF v_actor IS NULL OR p_user_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'profile_identity_mismatch' USING ERRCODE = '42501';
    END IF;
    IF p_full_name IS NULL OR char_length(btrim(p_full_name)) NOT BETWEEN 2 AND 200 THEN
        RAISE EXCEPTION 'invalid_profile_name';
    END IF;
    IF p_phone IS NOT NULL AND btrim(p_phone) !~ '^[+]?[0-9][0-9() .-]{6,35}$' THEN
        RAISE EXCEPTION 'invalid_profile_phone';
    END IF;
    IF p_avatar_path IS NOT NULL AND p_avatar_path <> (v_actor::text || '/avatar') THEN
        RAISE EXCEPTION 'invalid_profile_avatar_path';
    END IF;

    UPDATE public.profiles
    SET full_name = btrim(p_full_name),
        phone = nullif(btrim(p_phone), ''),
        avatar_path = p_avatar_path
    WHERE id = v_actor AND status = 'active';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'active_profile_not_found';
    END IF;
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_update_own_profile(uuid, varchar, varchar, varchar)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bdr_update_own_profile(uuid, varchar, varchar, varchar)
    TO bdr_api;

CREATE OR REPLACE FUNCTION public.bdr_reconcile_auth_user(
    p_user_id uuid,
    p_full_name varchar,
    p_email varchar,
    p_phone varchar DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
DECLARE
    v_email varchar := lower(btrim(p_email));
    v_actor uuid := public.bdr_uid();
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
    IF p_phone IS NOT NULL AND btrim(p_phone) <> ''
       AND btrim(p_phone) !~ '^[+]?[0-9][0-9() .-]{6,35}$' THEN
        RAISE EXCEPTION 'invalid_phone';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id AND lower(email) = v_email) THEN
        RETURN false;
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = p_user_id OR lower(email) = v_email
    ) THEN
        RETURN false;
    END IF;

    BEGIN
        INSERT INTO public.profiles (id, full_name, email, phone, role, status)
        VALUES (
            p_user_id,
            btrim(p_full_name),
            v_email,
            nullif(btrim(p_phone), ''),
            NULL,
            'pending'
        );
    EXCEPTION WHEN unique_violation THEN
        RETURN false;
    END;

    INSERT INTO public.account_events (
        profile_id, actor_id, action, previous_status, new_status, details
    )
    VALUES (
        p_user_id,
        v_actor,
        'auth_user_reconciled',
        NULL,
        'pending',
        '{"source":"administrator_reconciliation"}'::jsonb
    );

    RETURN true;
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_reconcile_auth_user(uuid, varchar, varchar, varchar)
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bdr_reconcile_auth_user(uuid, varchar, varchar, varchar)
    TO bdr_api;

DO $grant_local_auth_listing$
BEGIN
    IF to_regprocedure('public.bdr_local_list_auth_users()') IS NOT NULL THEN
        GRANT EXECUTE ON FUNCTION public.bdr_local_list_auth_users() TO bdr_api;
    END IF;
END
$grant_local_auth_listing$;

COMMIT;
