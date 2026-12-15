-- Cohort names for directory listings the caller may already see.
-- A member only receives cohorts in programmes they can see. Staff receive
-- every listed member's cohorts. Unlisted targets return no rows.

CREATE OR REPLACE FUNCTION directory_listing_cohorts(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, network_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT un.user_id, un.network_id
  FROM unnest(COALESCE(p_user_ids, ARRAY[]::uuid[])) AS requested(user_id)
  JOIN user_networks un ON un.user_id = requested.user_id
  JOIN networks n ON n.id = un.network_id
  WHERE directory_listing_visible(un.user_id)
    AND n.program_role IN ('pathways', 'lead')
    AND (
      current_setting('app.admin_role', true) IN ('admin', 'super_admin', 'moderator')
      OR n.program_role::text = ANY (
        ARRAY_REMOVE(
          ARRAY[NULLIF(current_setting('app.program_role', true), '')] || app_member_program_roles(),
          NULL
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION directory_listing_cohorts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION directory_listing_cohorts(uuid[]) TO amend_app;
