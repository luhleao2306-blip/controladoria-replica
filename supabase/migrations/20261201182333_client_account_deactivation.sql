BEGIN;

-- Authentication bans block sign-in. This check also blocks previously issued
-- JWTs from reading company data while the account is deactivated.
CREATE OR REPLACE FUNCTION public.user_has_company_access(_user_id uuid, _company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = _user_id AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND (public.has_role(_user_id, 'admin') OR EXISTS (
        SELECT 1 FROM public.user_company_access a
        WHERE a.user_id = _user_id AND a.company_id = _company_id
      ))
  )
$$;

CREATE OR REPLACE FUNCTION public.platform_access()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object(
    'isAdmin', public.has_role(auth.uid(), 'admin'),
    'securityReady', true,
    'accountDisabled', EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.banned_until > now()),
    'companies', COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'document', c.document, 'key',
      CASE WHEN lower(c.name) ~ '\mw2\M' AND lower(c.name) !~ 'test' THEN 'w2'
        WHEN lower(c.name) ~ '\md61\M' THEN 'd61'
        WHEN lower(c.name) ~ '\msomus\M' THEN 'somus'
        WHEN lower(trim(c.name)) = 'lie arquitetura' THEN 'lie'
        WHEN lower(trim(c.name)) IN ('lie design', 'liê design') THEN 'lie-design' END)
      ORDER BY c.name) FILTER (WHERE c.id IS NOT NULL), '[]'::jsonb))
  FROM public.companies c WHERE auth.uid() IS NOT NULL AND public.user_has_company_access(auth.uid(), c.id)
    AND (lower(c.name) ~ '\m(w2|d61|somus)\M' OR lower(trim(c.name)) IN ('lie arquitetura', 'lie design', 'liê design'))
    AND lower(c.name) !~ 'test'
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
