ALTER TABLE public.controladoria_appearance
  ADD COLUMN layout jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT controladoria_appearance_layout_object CHECK (jsonb_typeof(layout) = 'object');

NOTIFY pgrst, 'reload schema';
