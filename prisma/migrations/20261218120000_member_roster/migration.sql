-- Member and staff rosters (PRD v1.1 §3). Admins revoke and restore
-- programme members; a Super Admin also manages staff accounts and is the
-- only role that changes administrative roles. Deactivation keeps every row.
--
-- No UPDATE policy is added on users: these functions change exactly one
-- column each, so an administrator still cannot rewrite anything else on an
-- active or deactivated account.

CREATE OR REPLACE FUNCTION admin_set_user_active(p_user_id uuid, p_active boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  actor_admin text := current_setting('app.admin_role', true);
  actor_id uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
  target_admin text;
  changed integer;
BEGIN
  IF actor_admin IS NULL
     OR actor_admin NOT IN ('admin', 'super_admin')
     OR current_setting('app.status', true) IS DISTINCT FROM 'active'
     OR actor_id IS NULL
     OR actor_id = p_user_id THEN
    RETURN false;
  END IF;

  SELECT admin_role::text INTO target_admin FROM users WHERE id = p_user_id;
  IF target_admin IS NULL OR (target_admin <> 'none' AND actor_admin <> 'super_admin') THEN
    RETURN false;
  END IF;

  UPDATE users
    SET status = CASE WHEN p_active THEN 'active'::"UserStatus" ELSE 'deactivated'::"UserStatus" END,
        updated_at = now()
    WHERE id = p_user_id
      AND status = CASE WHEN p_active THEN 'deactivated'::"UserStatus" ELSE 'active'::"UserStatus" END;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
END;
$$;

REVOKE ALL ON FUNCTION admin_set_user_active(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_set_user_active(uuid, boolean) TO amend_app;

CREATE OR REPLACE FUNCTION admin_set_user_admin_role(p_user_id uuid, p_admin_role text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  actor_id uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
  changed integer;
BEGIN
  IF current_setting('app.admin_role', true) IS DISTINCT FROM 'super_admin'
     OR current_setting('app.status', true) IS DISTINCT FROM 'active'
     OR actor_id IS NULL
     OR actor_id = p_user_id
     OR p_admin_role NOT IN ('none', 'moderator', 'admin', 'super_admin') THEN
    RETURN false;
  END IF;

  UPDATE users
    SET admin_role = p_admin_role::"AdminRole",
        updated_at = now()
    WHERE id = p_user_id
      AND status = 'active'
      AND NOT (program_role = 'none' AND p_admin_role = 'none');
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed = 1;
END;
$$;

REVOKE ALL ON FUNCTION admin_set_user_admin_role(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_set_user_admin_role(uuid, text) TO amend_app;

-- Staff rosters show "Invited" until the first sign-in. Sessions are only
-- readable by their own user, so the sign-in time is copied onto users.
CREATE OR REPLACE FUNCTION sessions_record_last_login()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE users
    SET last_login_at = GREATEST(last_login_at, NEW.created_at)
    WHERE id = NEW.user_id;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION sessions_record_last_login() FROM PUBLIC;

CREATE TRIGGER sessions_record_last_login
  AFTER INSERT ON "sessions"
  FOR EACH ROW
  EXECUTE FUNCTION sessions_record_last_login();

UPDATE users u
  SET last_login_at = s.latest
  FROM (SELECT user_id, max(created_at) AS latest FROM sessions GROUP BY user_id) s
  WHERE s.user_id = u.id
    AND u.last_login_at IS NULL;
