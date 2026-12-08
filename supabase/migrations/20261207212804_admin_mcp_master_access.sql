BEGIN;

CREATE TABLE public.mcp_admin_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_user_id text NOT NULL,
  chat_email text NOT NULL,
  code_hash text UNIQUE,
  expires_at timestamptz NOT NULL,
  admin_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  approved_at timestamptz,
  UNIQUE(chat_user_id, chat_email),
  CHECK ((admin_id IS NULL AND approved_at IS NULL AND code_hash IS NOT NULL)
      OR (admin_id IS NOT NULL AND approved_at IS NOT NULL AND code_hash IS NULL))
);
ALTER TABLE public.mcp_admin_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mcp_admin_connections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_admin_connections TO service_role;

CREATE TABLE public.controladoria_appearance (
  id integer PRIMARY KEY CHECK (id = 1),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 48),
  palette text NOT NULL CHECK (palette IN ('original', 'azul', 'esmeralda', 'violeta')),
  revision uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO public.controladoria_appearance(id, title, palette) VALUES (1, 'Controladoria', 'original');
ALTER TABLE public.controladoria_appearance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.controladoria_appearance FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.controladoria_appearance TO authenticated;
GRANT SELECT, UPDATE ON public.controladoria_appearance TO service_role;
CREATE POLICY "Authenticated users read dashboard appearance" ON public.controladoria_appearance
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) IS NOT NULL);

CREATE FUNCTION public.mcp_admin_master_scope(_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT public.mcp_controladoria_context(u.email)
  FROM auth.users u
  WHERE u.id = _user_id AND u.email = 'editor@example.test'
    AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
    AND public.has_role(u.id, 'admin')
$$;
REVOKE ALL ON FUNCTION public.mcp_admin_master_scope(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_admin_master_scope(uuid) TO service_role;

CREATE FUNCTION public.mcp_admin_approve_link(_code_hash text, _chat_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  caller uuid := auth.uid();
  result jsonb;
BEGIN
  IF caller IS NULL OR public.mcp_admin_master_scope(caller) IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.user_id = caller AND s.id::text = auth.jwt()->>'session_id'
  ) THEN
    RAISE EXCEPTION 'Active master session required' USING ERRCODE='42501';
  END IF;

  UPDATE public.mcp_admin_connections
    SET admin_id = caller, approved_at = now(), code_hash = NULL
  WHERE code_hash = _code_hash AND chat_email = _chat_email AND admin_id IS NULL AND expires_at > now()
  RETURNING jsonb_build_object('id', id, 'chat_email', chat_email) INTO result;
  RETURN result;
END
$$;
REVOKE ALL ON FUNCTION public.mcp_admin_approve_link(text,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.mcp_admin_approve_link(text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
