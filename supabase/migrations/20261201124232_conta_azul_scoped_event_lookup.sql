SET LOCAL lock_timeout = '3s';

-- The authenticated RLS plan can use the company prefix of the index, but
-- evaluates the JSON expression against every row in that company. Check the
-- caller and the company once in the private schema, then use the full index.
CREATE OR REPLACE FUNCTION modblue_private.conta_azul_event_installment_ids_for_admin(
  _company_id uuid, _event_id uuid, _offset integer
)
RETURNS TABLE(external_id text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  _user_id uuid := auth.uid();
BEGIN
  IF _user_id IS NULL
    OR public.has_role(_user_id, 'admin'::public.app_role) IS NOT TRUE
    OR public.user_has_company_access(_user_id, _company_id) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Acesso não autorizado à conferência da empresa.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT r.external_id FROM public.financial_transactions_raw r
    WHERE r.company_id = _company_id AND r.source = 'conta_azul'
      AND r.raw_payload -> '__somus_detail' -> 'evento' ->> 'id' = _event_id::text
      AND r.external_id IS NOT NULL
    ORDER BY r.id LIMIT 1000 OFFSET greatest(_offset, 0);
END;
$$;

REVOKE ALL ON FUNCTION modblue_private.conta_azul_event_installment_ids_for_admin(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION modblue_private.conta_azul_event_installment_ids_for_admin(uuid, uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.conta_azul_event_installment_ids(_company_id uuid, _event_id uuid, _offset integer)
RETURNS TABLE(external_id text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT f.external_id FROM modblue_private.conta_azul_event_installment_ids_for_admin(_company_id, _event_id, _offset) f;
$$;

REVOKE ALL ON FUNCTION public.conta_azul_event_installment_ids(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conta_azul_event_installment_ids(uuid, uuid, integer) TO authenticated;
NOTIFY pgrst, 'reload schema';
