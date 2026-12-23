-- ==============================================================================
-- PRESCRIPTO PIKO AI: 7-DAY CROSS-DEVICE CHAT HISTORY & STORAGE BUCKET
-- Auto-expires messages & uploaded clinical images after 7 days
-- ==============================================================================

-- 1. Piko Chat History Table (7-day rolling retention)
CREATE TABLE IF NOT EXISTS public.piko_chat_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id TEXT,
  session_title TEXT,
  sender TEXT NOT NULL CHECK (sender IN ('user', 'assistant')),
  message_text TEXT NOT NULL DEFAULT '',
  image_path TEXT,
  image_url TEXT,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  meta JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days')
);

ALTER TABLE public.piko_chat_history ADD COLUMN IF NOT EXISTS session_id TEXT;
ALTER TABLE public.piko_chat_history ADD COLUMN IF NOT EXISTS session_title TEXT;
ALTER TABLE public.piko_chat_history ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.piko_chat_history ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_piko_chat_history_session
  ON public.piko_chat_history(user_id, session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_piko_chat_history_user_clinic
  ON public.piko_chat_history(user_id, clinic_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_piko_chat_history_expires
  ON public.piko_chat_history(expires_at);

ALTER TABLE public.piko_chat_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own piko chat history" ON public.piko_chat_history;
CREATE POLICY "Users manage own piko chat history" ON public.piko_chat_history
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 2. Storage Bucket for Piko Chat Images (7-day temporary clinical image uploads)
INSERT INTO storage.buckets (id, name, public)
VALUES ('piko-chat-images', 'piko-chat-images', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Users upload own piko chat images" ON storage.objects;
CREATE POLICY "Users upload own piko chat images" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'piko-chat-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Anyone can view piko chat images" ON storage.objects;
CREATE POLICY "Anyone can view piko chat images" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'piko-chat-images');

DROP POLICY IF EXISTS "Users delete own piko chat images" ON storage.objects;
CREATE POLICY "Users delete own piko chat images" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'piko-chat-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
