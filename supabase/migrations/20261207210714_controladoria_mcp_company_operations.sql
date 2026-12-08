BEGIN;

CREATE FUNCTION public.mcp_controladoria_context(_verified_email text)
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
  SELECT jsonb_build_object(
    'userId', a.id,
    'companies', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
      FROM public.companies c
      WHERE public.user_has_company_access(a.id, c.id)
    ), '[]'::jsonb)
  )
  FROM matching_accounts a
  WHERE (SELECT count(*) FROM matching_accounts) = 1
$$;

REVOKE ALL ON FUNCTION public.mcp_controladoria_context(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_controladoria_context(text) TO service_role;

-- Keep the existing tool contract while using the same account and company
-- authorization for the original listing and the new operational tools.
CREATE OR REPLACE FUNCTION public.mcp_controladoria_companies(_verified_email text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN ctx IS NOT NULL THEN COALESCE((
    SELECT jsonb_agg(company.value->'name' ORDER BY company.ordinality)
    FROM jsonb_array_elements(ctx->'companies') WITH ORDINALITY AS company(value, ordinality)
  ), '[]'::jsonb) END
  FROM (SELECT public.mcp_controladoria_context(_verified_email) AS ctx) account
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
