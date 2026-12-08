CREATE TABLE public.mcp_domain_oauth (
  connection_id uuid PRIMARY KEY REFERENCES public.mcp_admin_connections(id) ON DELETE CASCADE,
  challenge text NOT NULL CHECK (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  code_hash text UNIQUE,
  code_expires_at timestamptz NOT NULL,
  access_hash text UNIQUE,
  access_expires_at timestamptz,
  refresh_hash text UNIQUE,
  refresh_expires_at timestamptz
);
ALTER TABLE public.mcp_domain_oauth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mcp_domain_oauth FROM public, anon, authenticated;
GRANT SELECT, UPDATE ON public.mcp_domain_oauth TO service_role;

CREATE FUNCTION public.mcp_domain_oauth_approve(_nonce uuid, _challenge text, _code_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  caller uuid := auth.uid();
  finance_email text;
  deadline timestamptz := now() + interval '2 minutes';
BEGIN
  IF caller IS NULL OR public.mcp_admin_master_scope(caller) IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.user_id = caller AND s.id::text = auth.jwt()->>'session_id'
  ) THEN
    RAISE EXCEPTION 'Active master session required' USING ERRCODE='42501';
  END IF;
  IF _challenge IS NULL OR _challenge !~ '^[A-Za-z0-9_-]{43}$' OR _code_hash IS NULL OR _code_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid authorization request' USING ERRCODE='22023';
  END IF;
  SELECT email INTO STRICT finance_email FROM auth.users WHERE id = caller;
  INSERT INTO public.mcp_admin_connections(id,chat_user_id,chat_email,expires_at,admin_id,approved_at)
    VALUES (_nonce,'domain-mcp:' || _nonce,finance_email,deadline,caller,now());
  INSERT INTO public.mcp_domain_oauth(connection_id,challenge,code_hash,code_expires_at)
    VALUES (_nonce,_challenge,_code_hash,deadline);
END
$$;
REVOKE ALL ON FUNCTION public.mcp_domain_oauth_approve(uuid,text,text) FROM public, anon, service_role;
GRANT EXECUTE ON FUNCTION public.mcp_domain_oauth_approve(uuid,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
