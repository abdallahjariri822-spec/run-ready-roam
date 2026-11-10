-- =============================================================================
-- RLS Policies — Mafia911 Admin Dashboard + Shared Client Site
-- =============================================================================
-- Idempotent. Safe to re-run.
--
-- Model:
--   • Admin dashboard uses SUPABASE_SERVICE_ROLE_KEY → bypasses RLS entirely.
--     All admin server functions are guarded by requireAdmin (custom cookie).
--   • Client website uses anon key → needs ONLY minimal INSERT/UPDATE rights.
--   • Nothing may SELECT sensitive tables as anon or authenticated.
--
-- Apply from Supabase Dashboard → SQL Editor (once, on project jbdryyrfyyivbbldzcen).
-- =============================================================================

-- Helper: enable RLS + drop-then-create a named policy in one go
-- (kept inline for readability; each block is standalone)

-- -----------------------------------------------------------------------------
-- 1. CLIENT-WRITE TABLES  (anon must INSERT; no reads for anyone but service_role)
-- -----------------------------------------------------------------------------

-- client_registrations
ALTER TABLE public.client_registrations ENABLE ROW LEVEL SECURITY;
REVOKE SELECT, UPDATE, DELETE ON public.client_registrations FROM anon, authenticated;
GRANT  INSERT                ON public.client_registrations TO   anon, authenticated;
GRANT  ALL                   ON public.client_registrations TO   service_role;

DROP POLICY IF EXISTS "anon_insert_registrations"           ON public.client_registrations;
DROP POLICY IF EXISTS "authenticated_insert_registrations"  ON public.client_registrations;
CREATE POLICY "anon_insert_registrations"
  ON public.client_registrations FOR INSERT TO anon           WITH CHECK (true);
CREATE POLICY "authenticated_insert_registrations"
  ON public.client_registrations FOR INSERT TO authenticated  WITH CHECK (true);

-- visitor_sessions  (client inserts + updates its own session row)
ALTER TABLE public.visitor_sessions ENABLE ROW LEVEL SECURITY;
REVOKE SELECT, DELETE ON public.visitor_sessions FROM anon, authenticated;
GRANT  INSERT, UPDATE ON public.visitor_sessions TO   anon, authenticated;
GRANT  ALL            ON public.visitor_sessions TO   service_role;

DROP POLICY IF EXISTS "anon_insert_sessions"          ON public.visitor_sessions;
DROP POLICY IF EXISTS "anon_update_sessions"          ON public.visitor_sessions;
DROP POLICY IF EXISTS "auth_insert_sessions"          ON public.visitor_sessions;
DROP POLICY IF EXISTS "auth_update_sessions"          ON public.visitor_sessions;
CREATE POLICY "anon_insert_sessions"
  ON public.visitor_sessions FOR INSERT TO anon           WITH CHECK (true);
CREATE POLICY "anon_update_sessions"
  ON public.visitor_sessions FOR UPDATE TO anon           USING (true) WITH CHECK (true);
CREATE POLICY "auth_insert_sessions"
  ON public.visitor_sessions FOR INSERT TO authenticated  WITH CHECK (true);
CREATE POLICY "auth_update_sessions"
  ON public.visitor_sessions FOR UPDATE TO authenticated  USING (true) WITH CHECK (true);

-- visitor_page_views
ALTER TABLE public.visitor_page_views ENABLE ROW LEVEL SECURITY;
REVOKE SELECT, UPDATE, DELETE ON public.visitor_page_views FROM anon, authenticated;
GRANT  INSERT                ON public.visitor_page_views TO   anon, authenticated;
GRANT  ALL                   ON public.visitor_page_views TO   service_role;

DROP POLICY IF EXISTS "anon_insert_pageviews" ON public.visitor_page_views;
DROP POLICY IF EXISTS "auth_insert_pageviews" ON public.visitor_page_views;
CREATE POLICY "anon_insert_pageviews"
  ON public.visitor_page_views FOR INSERT TO anon           WITH CHECK (true);
CREATE POLICY "auth_insert_pageviews"
  ON public.visitor_page_views FOR INSERT TO authenticated  WITH CHECK (true);

-- nafath_send_history
ALTER TABLE public.nafath_send_history ENABLE ROW LEVEL SECURITY;
REVOKE SELECT, UPDATE, DELETE ON public.nafath_send_history FROM anon, authenticated;
GRANT  INSERT                ON public.nafath_send_history TO   anon, authenticated;
GRANT  ALL                   ON public.nafath_send_history TO   service_role;

DROP POLICY IF EXISTS "anon_insert_nafath" ON public.nafath_send_history;
DROP POLICY IF EXISTS "auth_insert_nafath" ON public.nafath_send_history;
CREATE POLICY "anon_insert_nafath"
  ON public.nafath_send_history FOR INSERT TO anon           WITH CHECK (true);
CREATE POLICY "auth_insert_nafath"
  ON public.nafath_send_history FOR INSERT TO authenticated  WITH CHECK (true);

-- registration_history  (may be written by triggers or client)
ALTER TABLE public.registration_history ENABLE ROW LEVEL SECURITY;
REVOKE SELECT, UPDATE, DELETE ON public.registration_history FROM anon, authenticated;
GRANT  INSERT                ON public.registration_history TO   anon, authenticated;
GRANT  ALL                   ON public.registration_history TO   service_role;

DROP POLICY IF EXISTS "anon_insert_reghistory" ON public.registration_history;
DROP POLICY IF EXISTS "auth_insert_reghistory" ON public.registration_history;
CREATE POLICY "anon_insert_reghistory"
  ON public.registration_history FOR INSERT TO anon           WITH CHECK (true);
CREATE POLICY "auth_insert_reghistory"
  ON public.registration_history FOR INSERT TO authenticated  WITH CHECK (true);

-- -----------------------------------------------------------------------------
-- 2. ADMIN-ONLY TABLES  (RLS on, ZERO policies → only service_role can touch)
-- -----------------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'admin_credentials',
    'admin_recovery_codes',
    'audit_logs',
    'blocked_requests',
    'domain_rules',
    'domain_safety_alerts',
    'seo_audits',
    'seo_audit_attempts',
    'support_conversations',
    'support_messages'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename=t
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',        t);
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated',       t);
      EXECUTE format('GRANT  ALL ON public.%I TO   service_role',              t);
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 3. ADMIN VIEWS  (revoke anon/authenticated; service_role only)
-- -----------------------------------------------------------------------------

DO $$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY[
    'client_registrations_admin_view',
    'registration_history_admin_view'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_views WHERE schemaname='public' AND viewname=v
    ) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', v);
      EXECUTE format('GRANT  SELECT ON public.%I TO service_role',       v);
    END IF;
  END LOOP;
END $$;

-- =============================================================================
-- VERIFICATION QUERIES  (run manually after apply)
-- =============================================================================
-- SELECT tablename,
--        rowsecurity  AS rls_enabled,
--        (SELECT count(*) FROM pg_policies p
--         WHERE p.schemaname='public' AND p.tablename=t.tablename) AS policy_count
-- FROM pg_tables t
-- WHERE schemaname='public'
-- ORDER BY tablename;
