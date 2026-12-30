-- Global lightweight clinical Voice Rx vocabulary (diagnoses, orders, phrases) learned across all clinics
-- Stores only anonymized normalized medical terms/orders (no patient/clinic PHI)

CREATE TABLE IF NOT EXISTS public.learned_voice_terms (
  term_key TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('diagnosis', 'order', 'word')),
  display_text TEXT NOT NULL,
  usage_count INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (category, term_key)
);

CREATE INDEX IF NOT EXISTS idx_learned_voice_terms_usage
  ON public.learned_voice_terms (category, usage_count DESC, updated_at DESC);

ALTER TABLE public.learned_voice_terms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read learned voice terms" ON public.learned_voice_terms;
CREATE POLICY "Authenticated users can read learned voice terms"
  ON public.learned_voice_terms
  FOR SELECT
  TO authenticated
  USING (true);

CREATE OR REPLACE FUNCTION public.upsert_learned_voice_terms(
  p_diagnoses TEXT[] DEFAULT '{}',
  p_orders TEXT[] DEFAULT '{}'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  raw_item TEXT;
  cleaned TEXT;
  k TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  IF p_diagnoses IS NOT NULL THEN
    FOREACH raw_item IN ARRAY p_diagnoses
    LOOP
      cleaned := regexp_replace(trim(coalesce(raw_item, '')), '\s+', ' ', 'g');
      IF length(cleaned) < 2 OR length(cleaned) > 60 OR cleaned ~ '^[0-9.\s]+$' THEN
        CONTINUE;
      END IF;
      k := lower(cleaned);
      INSERT INTO public.learned_voice_terms (category, term_key, display_text, usage_count, updated_at)
      VALUES ('diagnosis', k, upper(cleaned), 1, now())
      ON CONFLICT (category, term_key) DO UPDATE
        SET usage_count = public.learned_voice_terms.usage_count + 1,
            display_text = EXCLUDED.display_text,
            updated_at = now();
    END LOOP;
  END IF;

  IF p_orders IS NOT NULL THEN
    FOREACH raw_item IN ARRAY p_orders
    LOOP
      cleaned := regexp_replace(trim(coalesce(raw_item, '')), '\s+', ' ', 'g');
      IF length(cleaned) < 3 OR length(cleaned) > 100 OR cleaned ~ '^[0-9.\s]+$' THEN
        CONTINUE;
      END IF;
      k := lower(cleaned);
      INSERT INTO public.learned_voice_terms (category, term_key, display_text, usage_count, updated_at)
      VALUES ('order', k, cleaned, 1, now())
      ON CONFLICT (category, term_key) DO UPDATE
        SET usage_count = public.learned_voice_terms.usage_count + 1,
            display_text = EXCLUDED.display_text,
            updated_at = now();
    END LOOP;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_learned_voice_terms(TEXT[], TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_learned_voice_terms(TEXT[], TEXT[]) TO authenticated;
