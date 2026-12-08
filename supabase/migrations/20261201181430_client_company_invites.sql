BEGIN;

ALTER TABLE public.convites ADD COLUMN company_ids uuid[] NOT NULL DEFAULT '{}';

DROP POLICY "Admins can create invites" ON public.convites;
CREATE POLICY "Admins can create invites" ON public.convites FOR INSERT TO authenticated
  WITH CHECK (
    public.has_role((SELECT auth.uid()), 'admin')
    AND created_by = (SELECT auth.uid())
    AND used_at IS NULL AND used_by IS NULL
    AND token ~ '^[0-9a-f]{48}$'
    AND expires_at > now()
    AND cardinality(company_ids) > 0
    AND cardinality(company_ids) = (
      SELECT count(*)
      FROM jsonb_array_elements(public.platform_access()->'companies') AS allowed(company)
      WHERE (allowed.company->>'id')::uuid = ANY (convites.company_ids)
    )
  );

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_invite public.convites;
  v_company_count integer;
BEGIN
  SELECT * INTO v_invite
  FROM public.convites
  WHERE token = NEW.raw_user_meta_data->>'invite_token'
  FOR UPDATE;

  IF v_invite.id IS NULL OR v_invite.used_at IS NOT NULL OR v_invite.expires_at <= now()
    OR cardinality(v_invite.company_ids) = 0
    OR (v_invite.email IS NOT NULL AND lower(v_invite.email) IS DISTINCT FROM lower(NEW.email)) THEN
    RAISE EXCEPTION 'Convite inválido, utilizado, expirado ou destinado a outro e-mail';
  END IF;

  INSERT INTO public.user_roles(user_id, role) VALUES (NEW.id, 'viewer');
  INSERT INTO public.users_profiles(user_id, full_name, role, company_id)
  VALUES (NEW.id, COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1)), 'viewer', NULL);

  INSERT INTO public.user_company_access(user_id, company_id)
  SELECT NEW.id, c.id FROM public.companies c WHERE c.id = ANY (v_invite.company_ids);
  GET DIAGNOSTICS v_company_count = ROW_COUNT;
  IF v_company_count <> cardinality(v_invite.company_ids) THEN
    RAISE EXCEPTION 'Convite contém empresas indisponíveis';
  END IF;

  UPDATE public.convites SET used_at = now(), used_by = NEW.id WHERE id = v_invite.id;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.invite_is_valid(_token text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.convites i
    WHERE i.token = _token AND i.used_at IS NULL AND i.expires_at > now()
      AND cardinality(i.company_ids) > 0
      AND cardinality(i.company_ids) = (
        SELECT count(*) FROM public.companies c WHERE c.id = ANY (i.company_ids)
      )
  )
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
