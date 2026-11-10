-- Run this ONCE in the external Supabase SQL editor
-- (project ref: jbdryyrfyyivbbldzcen) to enable the persistent
-- SEO audit attempt log. The server function writes with the
-- service_role key, so no anon/authenticated GRANTs are needed.

CREATE TABLE IF NOT EXISTS public.seo_audit_attempts (
  id                 bigserial PRIMARY KEY,
  attempted_at       timestamptz NOT NULL DEFAULT now(),
  outcome            text NOT NULL CHECK (outcome IN ('allowed','throttled','error','unauthorized')),
  admin_identity     text NOT NULL,
  session_started_at timestamptz,
  ip                 text,
  user_agent         text,
  detail             text,
  duration_ms        integer
);

CREATE INDEX IF NOT EXISTS seo_audit_attempts_attempted_at_idx
  ON public.seo_audit_attempts (attempted_at DESC);

GRANT ALL ON public.seo_audit_attempts TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.seo_audit_attempts_id_seq TO service_role;

ALTER TABLE public.seo_audit_attempts ENABLE ROW LEVEL SECURITY;
-- No policies: only service_role (which bypasses RLS) may read/write.
