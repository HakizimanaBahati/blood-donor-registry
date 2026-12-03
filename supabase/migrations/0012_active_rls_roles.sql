-- 0012_active_rls_roles.sql
-- H1 remediation: RLS role helpers must require profiles.status = 'active'.
--
-- Apply AFTER 0011_registration_workflow.sql, which introduces profiles.status.
-- This additive migration supersedes the role-only helper bodies in 0004 without
-- rewriting an already-applied migration. Table grants, RLS policies, JWT
-- verification, hospital ownership checks and user identity checks are unchanged.
--
-- All objects are schema-qualified and SECURITY DEFINER helpers use a fixed
-- search_path. Function ownership is intentionally not changed: apply this as the
-- existing trusted migration owner.

BEGIN;

-- Canonical active-account predicate. It reads the authoritative profile row as
-- the function owner, so it works even for callers whose own-profile RLS read is
-- intentionally preserved for account-status errors.
CREATE OR REPLACE FUNCTION public.bdr_is_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = public.bdr_uid()
          AND p.status = 'active'
    );
$fn$;

COMMENT ON FUNCTION public.bdr_is_active() IS
    'True only when the verified JWT subject has an active application profile.';

-- Same grants as the existing RLS policy helpers. bdr_api reaches these through
-- its authenticated membership during SET LOCAL ROLE request contexts.
REVOKE ALL ON FUNCTION public.bdr_is_active() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bdr_is_active() TO authenticated, service_role;

-- Active administrator. The role and status are read from public.profiles, never
-- from a JWT role claim.
CREATE OR REPLACE FUNCTION public.bdr_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = public.bdr_uid()
          AND p.role = 'admin'
          AND p.status = 'active'
    );
$fn$;

-- Active hospital user. Hospital ownership checks in RLS policies still use this
-- returned hospital_id; inactive users receive NULL and therefore match no rows.
CREATE OR REPLACE FUNCTION public.bdr_is_hospital()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = public.bdr_uid()
          AND p.role = 'hospital'
          AND p.status = 'active'
    );
$fn$;

CREATE OR REPLACE FUNCTION public.bdr_hospital_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
    SELECT p.hospital_id
    FROM public.profiles p
    WHERE p.id = public.bdr_uid()
      AND p.role = 'hospital'
      AND p.status = 'active';
$fn$;

-- Preserve the original helper grant model exactly; revoke PUBLIC/anon again in
-- case an ad hoc grant was added after 0004.
REVOKE ALL ON FUNCTION public.bdr_is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bdr_is_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.bdr_is_hospital() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bdr_is_hospital() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.bdr_hospital_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bdr_hospital_id() TO authenticated, service_role;

COMMIT;
