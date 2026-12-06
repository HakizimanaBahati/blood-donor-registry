-- LOCAL DEVELOPMENT ONLY. Supabase provides auth.users; this minimal stand-in lets
-- the same migrations and seed data run on a plain PostgreSQL cluster for tests.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
    id                 uuid PRIMARY KEY,
    instance_id        uuid,
    aud                varchar(255),
    role               varchar(255),
    email              varchar(255),
    encrypted_password varchar(255),
    email_confirmed_at timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now()
);

-- The Django claims middleware uses SET LOCAL ROLE authenticated for protected
-- requests. That role must not read the auth schema directly, so local tests use
-- this SECURITY DEFINER helper instead. It is never part of a production
-- migration and accepts no password or secret material.
CREATE OR REPLACE FUNCTION public.bdr_local_create_auth_user(
    p_email     varchar,
    p_confirmed boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $fn$
DECLARE
    v_email varchar := lower(btrim(p_email));
    v_id    uuid := gen_random_uuid();
BEGIN
    IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email) THEN
        RETURN NULL;
    END IF;

    INSERT INTO auth.users (
        id, aud, role, email, encrypted_password,
        email_confirmed_at, created_at, updated_at
    )
    VALUES (
        v_id, 'authenticated', 'authenticated', v_email,
        crypt('local-emulation-only-not-a-real-password', gen_salt('bf')),
        CASE WHEN p_confirmed THEN now() ELSE NULL END, now(), now()
    );

    RETURN v_id;
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_local_create_auth_user(varchar, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bdr_local_create_auth_user(varchar, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.bdr_local_list_auth_users()
RETURNS TABLE (id uuid, email varchar, created_at timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = auth, pg_catalog
AS $fn$
    SELECT users.id, users.email, users.created_at
    FROM auth.users AS users
$fn$;

REVOKE ALL ON FUNCTION public.bdr_local_list_auth_users() FROM PUBLIC, anon, authenticated, service_role;

-- Local-only counterpart used when compensating a failed profile creation.
CREATE OR REPLACE FUNCTION public.bdr_local_delete_auth_user(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $fn$
BEGIN
    DELETE FROM auth.users WHERE id = p_user_id;
END;
$fn$;

REVOKE ALL ON FUNCTION public.bdr_local_delete_auth_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bdr_local_delete_auth_user(uuid) TO authenticated, service_role;
