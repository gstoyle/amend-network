-- Staff accounts (program_role none + an administrative role) may opt into the
-- directory. The listing has no network and no DOC affiliation. Members of
-- every programme can see it. PRD v1.1 §3: an Amend staff member can be an
-- Admin without being a programme member.

ALTER TABLE "directory_listings" ALTER COLUMN "network_id" DROP NOT NULL;

ALTER TABLE "directory_listings" DROP CONSTRAINT IF EXISTS "directory_listings_program_role_check";
ALTER TABLE "directory_listings" ADD CONSTRAINT "directory_listings_program_role_check"
  CHECK (
    (program_role IN ('pathways', 'lead') AND network_id IS NOT NULL)
    OR (program_role = 'none' AND network_id IS NULL)
  );

CREATE OR REPLACE FUNCTION directory_listing_visible(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM directory_listings d
    JOIN users u ON u.id = d.user_id
    WHERE d.user_id = p_user_id
      AND u.status = 'active'
      AND d.program_role = u.program_role
      AND (
        (
          u.program_role IN ('pathways', 'lead')
          AND (
            current_setting('app.admin_role', true) IN ('admin', 'super_admin', 'moderator')
            OR (
              current_setting('app.status', true) = 'active'
              AND (
                current_setting('app.program_role', true) = d.program_role::text
                OR d.program_role::text = ANY (app_member_program_roles())
              )
            )
          )
        )
        OR (
          u.program_role = 'none'
          AND u.admin_role IN ('admin', 'super_admin', 'moderator')
          AND current_setting('app.status', true) = 'active'
          AND (
            current_setting('app.admin_role', true) IN ('admin', 'super_admin', 'moderator')
            OR current_setting('app.program_role', true) IN ('pathways', 'lead')
            OR cardinality(app_member_program_roles()) > 0
          )
        )
      )
  );
$$;

CREATE POLICY users_insert_staff ON "users"
  FOR INSERT TO amend_app
  WITH CHECK (
    current_setting('app.admin_role', true) = 'super_admin'
    AND status = 'active'
    AND program_role = 'none'
    AND admin_role IN ('admin', 'super_admin', 'moderator')
    AND network_id IS NULL
    AND doc_affiliation_id_encrypted IS NULL
  );

CREATE POLICY password_reset_tokens_insert_staff_setup ON "password_reset_tokens"
  FOR INSERT TO amend_app
  WITH CHECK (current_setting('app.admin_role', true) = 'super_admin');
