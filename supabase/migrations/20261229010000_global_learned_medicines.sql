-- Global lightweight medicine vocabulary learned across clinics & devices
-- Stores only normalized medicine display names (no patient/clinic PHI, ~50 bytes/row)

CREATE TABLE IF NOT EXISTS public.learned_medicines (
  name_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  usage_count INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_learned_medicines_usage
  ON public.learned_medicines (usage_count DESC, updated_at DESC);

ALTER TABLE public.learned_medicines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read learned medicines" ON public.learned_medicines;
CREATE POLICY "Authenticated users can read learned medicines"
  ON public.learned_medicines
  FOR SELECT
  TO authenticated
  USING (true);

CREATE OR REPLACE FUNCTION public.upsert_learned_medicines(p_names TEXT[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  raw_name TEXT;
  cleaned TEXT;
  norm_key TEXT;
BEGIN
  IF auth.uid() IS NULL OR p_names IS NULL THEN
    RETURN;
  END IF;

  FOREACH raw_name IN ARRAY p_names
  LOOP
    cleaned := regexp_replace(trim(coalesce(raw_name, '')), '\s+', ' ', 'g');
    IF length(cleaned) < 3 OR length(cleaned) > 80 THEN
      CONTINUE;
    END IF;
    -- Skip pure numbers
    IF cleaned ~ '^[0-9.\s]+$' THEN
      CONTINUE;
    END IF;

    norm_key := lower(cleaned);
    INSERT INTO public.learned_medicines (name_key, display_name, usage_count, updated_at)
    VALUES (norm_key, cleaned, 1, now())
    ON CONFLICT (name_key) DO UPDATE
      SET usage_count = public.learned_medicines.usage_count + 1,
          display_name = EXCLUDED.display_name,
          updated_at = now();
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_learned_medicines(TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_learned_medicines(TEXT[]) TO authenticated;
