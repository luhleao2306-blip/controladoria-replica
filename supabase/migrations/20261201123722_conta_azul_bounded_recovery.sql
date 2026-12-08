SET LOCAL lock_timeout = '3s';

-- The import only needs to know whether one active installment is incomplete.
CREATE INDEX IF NOT EXISTS idx_raw_conta_azul_pending_details
  ON public.financial_transactions_raw (company_id)
  WHERE source = 'conta_azul'
    AND (raw_payload -> '__somus_meta' -> 'detailComplete') IS DISTINCT FROM 'true'::jsonb;

CREATE OR REPLACE FUNCTION public.conta_azul_pending_details(_company_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.financial_transactions_raw r
    WHERE r.company_id = _company_id AND r.source = 'conta_azul'
      AND (r.raw_payload -> '__somus_meta' -> 'detailComplete') IS DISTINCT FROM 'true'::jsonb
  );
$$;

-- Keep the JSON keys literal so the event index works under prepared queries.
CREATE OR REPLACE FUNCTION public.conta_azul_event_installment_ids(_company_id uuid, _event_id uuid, _offset integer)
RETURNS TABLE(external_id text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT r.external_id FROM public.financial_transactions_raw r
  WHERE r.company_id = _company_id AND r.source = 'conta_azul'
    AND r.raw_payload -> '__somus_detail' -> 'evento' ->> 'id' = _event_id::text
    AND r.external_id IS NOT NULL
  ORDER BY r.id LIMIT 1000 OFFSET greatest(_offset, 0);
$$;

REVOKE ALL ON FUNCTION public.conta_azul_pending_details(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.conta_azul_event_installment_ids(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conta_azul_pending_details(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.conta_azul_event_installment_ids(uuid, uuid, integer) TO authenticated;
NOTIFY pgrst, 'reload schema';
