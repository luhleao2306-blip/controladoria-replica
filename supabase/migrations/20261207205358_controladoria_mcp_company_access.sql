BEGIN;

-- Sites verifies the caller's email. Only the server can use that identity
-- to look up an active Controladoria account and its current company grants.
CREATE FUNCTION public.mcp_controladoria_companies(_verified_email text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH matching_accounts AS (
    SELECT id
    FROM auth.users
    WHERE email = lower(btrim(_verified_email))
      AND email_confirmed_at IS NOT NULL
      AND deleted_at IS NULL
      AND (banned_until IS NULL OR banned_until <= now())
  )
  SELECT CASE WHEN (SELECT count(*) FROM matching_accounts) = 1 THEN
    COALESCE((
      SELECT jsonb_agg(c.name ORDER BY c.name)
      FROM public.companies c
      CROSS JOIN matching_accounts a
      WHERE public.user_has_company_access(a.id, c.id)
    ), '[]'::jsonb)
  END
$$;

REVOKE ALL ON FUNCTION public.mcp_controladoria_companies(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_controladoria_companies(text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
