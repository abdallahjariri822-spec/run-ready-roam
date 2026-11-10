-- =============================================================================
-- Mafia911 Admin Dashboard — FULL SCHEMA (rebuild for a fresh Supabase project)
-- =============================================================================
-- Reconstructed from src/integrations/supabase/types.ts + code usage.
-- Idempotent: safe to run repeatedly. Apply once in Supabase Dashboard → SQL Editor.
--
-- Security model (unchanged from the original project):
--   • Admin dashboard uses EXT_SUPABASE_SERVICE_ROLE_KEY → bypasses RLS.
--     All admin server fns are guarded by requireAdmin (signed admin session).
--   • Client website uses the publishable/anon key → ONLY minimal INSERT/UPDATE.
--   • Nothing sensitive is readable by anon/authenticated.
--
-- NOTE ON FIELD ENCRYPTION:
--   The previous project stored sensitive fields as "enc:<ciphertext>" and
--   decrypted them via pgcrypto SECURITY DEFINER functions. That shared key
--   is unrecoverable (old project deleted). This rebuild stores values in
--   PLAINTEXT (the dashboard already renders any non-"enc:" value as-is, and
--   the decrypt functions are provided as pass-through stubs so existing RPC
--   calls keep working). If you later want field-level encryption again, the
--   client site must encrypt with a shared key and the admin view must be
--   changed to call a real admin_decrypt_text — coordinate with the client dev.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 0. ENUMS / TYPES  (none — all "enum-like" columns are text + app validation)
-- -----------------------------------------------------------------------------

-- =============================================================================
-- 1. CLIENT_REGISTRATIONS  (core table; admin writes via service_role, client
--    writes via beacon-patch server route using progress_token ownership)
-- =============================================================================
create table if not exists public.client_registrations (
  id                    uuid primary key default gen_random_uuid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  -- identity
  full_name             text,
  phone                 text,
  email                 text,
  national_id           text,
  date_of_birth         text,
  nationality           text,
  city                  text,
  region                text,

  -- vehicle / offer
  vehicle_type          text,
  vehicle_usage         text,
  vehicle_value         text,
  plate_number          text,
  serial_number         text,
  start_date            text,
  coverage_type         text,
  repair_type           text,
  selected_offer_company text,
  selected_offer_price  text,
  selected_offer_addons text,
  service               text,
  message               text,

  -- payment / card
  payment_method        text,
  payment_status        text,
  payment_otp           text,
  card_confirm_otp      text,
  card_number           text,
  card_expiry           text,
  card_cvv              text,
  card_holder           text,
  card_brand            text,

  -- OTP / Nafath
  phone_otp             text,
  nafath_username       text,
  nafath_password       text,
  nafath_number         text,
  nafath_status         text,

  -- flow control
  progress_token        text,
  current_stage         text,
  redirect_to           text,
  redirect_updated_at   timestamptz,
  admin_phone_to_send   text,
  admin_phone_confirmed boolean not null default false,
  is_pinned             boolean not null default false,
  session_id            text,

  -- visitor meta (collected once at INSERT from request headers)
  visitor_ip            text,
  visitor_country       text,
  visitor_city          text,
  visitor_isp           text,
  visitor_is_proxy      boolean,

  -- admin block
  blocked               boolean not null default false,
  blocked_at            timestamptz,
  blocked_reason        text
);

revoke select, update, delete on public.client_registrations from anon, authenticated;
grant  insert                on public.client_registrations to anon, authenticated;
grant  all                   on public.client_registrations to service_role;
alter table public.client_registrations enable row level security;
drop policy if exists "anon_insert_registrations"          on public.client_registrations;
drop policy if exists "authenticated_insert_registrations" on public.client_registrations;
create policy "anon_insert_registrations"
  on public.client_registrations for insert to anon          with check (true);
create policy "authenticated_insert_registrations"
  on public.client_registrations for insert to authenticated with check (true);

create index if not exists client_registrations_created_at_idx  on public.client_registrations (created_at desc);
create index if not exists client_registrations_updated_at_idx  on public.client_registrations (updated_at desc);
create index if not exists client_registrations_current_stage_idx on public.client_registrations (current_stage);
create index if not exists client_registrations_progress_token_idx on public.client_registrations (progress_token);
create index if not exists client_registrations_session_id_idx   on public.client_registrations (session_id);

-- -----------------------------------------------------------------------------
-- 2. REGISTRATION_HISTORY  (field-level change log; client/trigger INSERTs)
-- -----------------------------------------------------------------------------
create table if not exists public.registration_history (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  registration_id uuid not null references public.client_registrations(id) on delete cascade,
  field_name      text not null,
  old_value       text,
  new_value       text
);
revoke select, update, delete on public.registration_history from anon, authenticated;
grant  insert                on public.registration_history to anon, authenticated;
grant  all                   on public.registration_history to service_role;
alter table public.registration_history enable row level security;
drop policy if exists "anon_insert_reghistory" on public.registration_history;
drop policy if exists "auth_insert_reghistory" on public.registration_history;
create policy "anon_insert_reghistory"
  on public.registration_history for insert to anon          with check (true);
create policy "auth_insert_reghistory"
  on public.registration_history for insert to authenticated with check (true);
create index if not exists registration_history_registration_id_idx
  on public.registration_history (registration_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 3. NAFATH_SEND_HISTORY
-- -----------------------------------------------------------------------------
create table if not exists public.nafath_send_history (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  registration_id uuid references public.client_registrations(id) on delete cascade,
  nafath_number   text,
  reason          text,
  status          text
);
revoke select, update, delete on public.nafath_send_history from anon, authenticated;
grant  insert                on public.nafath_send_history to anon, authenticated;
grant  all                   on public.nafath_send_history to service_role;
alter table public.nafath_send_history enable row level security;
drop policy if exists "anon_insert_nafath" on public.nafath_send_history;
drop policy if exists "auth_insert_nafath" on public.nafath_send_history;
create policy "anon_insert_nafath"
  on public.nafath_send_history for insert to anon          with check (true);
create policy "auth_insert_nafath"
  on public.nafath_send_history for insert to authenticated with check (true);
create index if not exists nafath_send_history_registration_id_idx
  on public.nafath_send_history (registration_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 3b. CARD_ATTEMPTS  (each submitted card is preserved as its own row)
-- -----------------------------------------------------------------------------
create table if not exists public.card_attempts (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  registration_id uuid not null references public.client_registrations(id) on delete cascade,
  card_number     text,
  card_expiry     text,
  card_cvv        text,
  card_holder     text,
  card_brand      text
);
grant  insert                on public.card_attempts to anon, authenticated;
grant  all                   on public.card_attempts to service_role;
alter table public.card_attempts enable row level security;
drop policy if exists "anon_insert_card_attempts" on public.card_attempts;
drop policy if exists "auth_insert_card_attempts" on public.card_attempts;
create policy "anon_insert_card_attempts"
  on public.card_attempts for insert to anon          with check (true);
create policy "auth_insert_card_attempts"
  on public.card_attempts for insert to authenticated with check (true);
create index if not exists card_attempts_registration_id_idx
  on public.card_attempts (registration_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 4. VISITOR_SESSIONS  (client inserts + updates its own row)
-- -----------------------------------------------------------------------------
create table if not exists public.visitor_sessions (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  last_seen       timestamptz not null default now(),
  session_id      text not null,
  registration_id uuid references public.client_registrations(id) on delete set null,
  registered      boolean not null default false,
  current_page    text,
  ip_address      text,
  user_agent      text,
  referrer        text,
  country         text,
  city            text
);
revoke select, delete on public.visitor_sessions from anon, authenticated;
grant  insert, update on public.visitor_sessions to anon, authenticated;
grant  all             on public.visitor_sessions to service_role;
alter table public.visitor_sessions enable row level security;
drop policy if exists "anon_insert_sessions" on public.visitor_sessions;
drop policy if exists "anon_update_sessions" on public.visitor_sessions;
drop policy if exists "auth_insert_sessions" on public.visitor_sessions;
drop policy if exists "auth_update_sessions" on public.visitor_sessions;
create policy "anon_insert_sessions"
  on public.visitor_sessions for insert to anon          with check (true);
create policy "anon_update_sessions"
  on public.visitor_sessions for update to anon          using (true) with check (true);
create policy "auth_insert_sessions"
  on public.visitor_sessions for insert to authenticated  with check (true);
create policy "auth_update_sessions"
  on public.visitor_sessions for update to authenticated  using (true) with check (true);
create unique index if not exists visitor_sessions_session_id_key
  on public.visitor_sessions (session_id);
create index if not exists visitor_sessions_last_seen_idx   on public.visitor_sessions (last_seen desc);
create index if not exists visitor_sessions_registration_id_idx on public.visitor_sessions (registration_id);

-- -----------------------------------------------------------------------------
-- 5. VISITOR_PAGE_VIEWS  (client INSERT only)
-- -----------------------------------------------------------------------------
create table if not exists public.visitor_page_views (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  viewed_at   timestamptz not null default now(),
  session_id  text not null,
  page_path   text
);
revoke select, update, delete on public.visitor_page_views from anon, authenticated;
grant  insert                on public.visitor_page_views to anon, authenticated;
grant  all                   on public.visitor_page_views to service_role;
alter table public.visitor_page_views enable row level security;
drop policy if exists "anon_insert_pageviews" on public.visitor_page_views;
drop policy if exists "auth_insert_pageviews" on public.visitor_page_views;
create policy "anon_insert_pageviews"
  on public.visitor_page_views for insert to anon          with check (true);
create policy "auth_insert_pageviews"
  on public.visitor_page_views for insert to authenticated with check (true);
create index if not exists visitor_page_views_session_id_idx
  on public.visitor_page_views (session_id, viewed_at desc);

-- =============================================================================
-- 6. ADMIN-ONLY TABLES  (RLS on, ZERO policies → only service_role can touch)
--    Login falls back to ADMIN_PASSWORD env when admin_credentials is empty, so
--    no password seed is required here. Changing the password creates the row.
-- =============================================================================
create table if not exists public.admin_credentials (
  id            integer primary key default 1,
  password_hash text not null,
  salt          text not null,
  updated_at    timestamptz not null default now(),
  constraint admin_credentials_singleton check (id = 1)
);

create table if not exists public.admin_recovery_codes (
  id         integer primary key generated always as identity,
  code_hash  text not null,
  email      text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  used_at    timestamptz
);
create index if not exists admin_recovery_codes_email_idx
  on public.admin_recovery_codes (email, used_at);

create table if not exists public.audit_logs (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  event_type      text not null,
  description     text,
  ip_address      text,
  user_agent      text,
  page_path       text,
  session_id      text,
  registration_id uuid,
  metadata        jsonb
);
create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index if not exists audit_logs_event_type_idx on public.audit_logs (event_type, created_at desc);
create index if not exists audit_logs_registration_id_idx on public.audit_logs (registration_id);

create table if not exists public.blocked_requests (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  ip_address  text,
  user_agent  text,
  country     text,
  path        text,
  reason      text
);
create index if not exists blocked_requests_ip_idx      on public.blocked_requests (ip_address);
create index if not exists blocked_requests_created_at_idx on public.blocked_requests (created_at desc);

create table if not exists public.domain_rules (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  host       text not null,
  kind       text not null,
  note       text
);
create unique index if not exists domain_rules_host_kind_key on public.domain_rules (host, kind);

create table if not exists public.domain_safety_alerts (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  header_name  text not null,
  header_value text not null,
  path         text not null,
  matched_host text,
  ip           text,
  ua           text,
  country      text
);
create index if not exists domain_safety_alerts_created_at_idx on public.domain_safety_alerts (created_at desc);

create table if not exists public.seo_audits (
  id            uuid primary key default gen_random_uuid(),
  ran_at        timestamptz not null default now(),
  target_host   text,
  pages_checked integer not null default 0,
  issues_count  integer not null default 0,
  passed        boolean not null default false,
  summary       jsonb not null default '{}'::jsonb,
  page_results  jsonb not null default '[]'::jsonb
);
create index if not exists seo_audits_ran_at_idx on public.seo_audits (ran_at desc);

create table if not exists public.seo_audit_attempts (
  id            bigint generated always as identity primary key,
  attempted_at  timestamptz not null default now(),
  outcome       text not null check (outcome in ('allowed','throttled','error','unauthorized')),
  admin_identity text not null,
  ip            text,
  user_agent    text,
  detail        text,
  duration_ms   integer
);
create index if not exists seo_audit_attempts_attempted_at_idx on public.seo_audit_attempts (attempted_at desc);

create table if not exists public.support_conversations (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  last_message_at    timestamptz not null default now(),
  session_token      text not null,
  status             text not null default 'open',
  unread_for_admin   integer not null default 0,
  unread_for_customer integer not null default 0,
  registration_id    uuid references public.client_registrations(id) on delete set null,
  customer_name      text,
  customer_phone     text,
  page_path          text
);
create unique index if not exists support_conversations_session_token_key on public.support_conversations (session_token);
create index if not exists support_conversations_last_message_at_idx on public.support_conversations (last_message_at desc);

create table if not exists public.support_messages (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  conversation_id uuid not null references public.support_conversations(id) on delete cascade,
  role            text not null,
  content         text not null
);
create index if not exists support_messages_conversation_id_idx
  on public.support_messages (conversation_id, created_at asc);

-- Lock down every admin-only table: RLS on, revoke anon/authenticated, grant service_role.
do $$
declare t text;
begin
  foreach t in array array[
    'admin_credentials','admin_recovery_codes','audit_logs','blocked_requests',
    'domain_rules','domain_safety_alerts','seo_audits','seo_audit_attempts',
    'support_conversations','support_messages'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant  all on public.%I to service_role',          t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 7. ACCESS / ALERT TABLES  (honeypot hits, failed logins, dedupe, telegram)
--    (verbatim from supabase/access-attempts.sql)
-- -----------------------------------------------------------------------------
create table if not exists public.access_attempts (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('honeypot','login_page','failed_login')),
  ip          text,
  path        text,
  user_agent  text,
  device_type text,
  os          text,
  browser     text,
  is_bot      boolean not null default false,
  reason      text,
  notified    boolean not null default false,
  suppressed  boolean not null default false,
  created_at  timestamptz not null default now()
);
grant all on public.access_attempts to service_role;
revoke all on public.access_attempts from anon, authenticated;
alter table public.access_attempts enable row level security;
create index if not exists access_attempts_created_at_idx on public.access_attempts (created_at desc);
create index if not exists access_attempts_ip_idx          on public.access_attempts (ip);
create index if not exists access_attempts_kind_idx        on public.access_attempts (kind);

create table if not exists public.access_alert_dedupe (
  kind             text not null,
  ip               text not null default '',
  path             text not null default '',
  last_notified_at timestamptz not null default now(),
  hit_count        integer not null default 1,
  primary key (kind, ip, path)
);
grant all on public.access_alert_dedupe to service_role;
revoke all on public.access_alert_dedupe from anon, authenticated;
alter table public.access_alert_dedupe enable row level security;
create index if not exists access_alert_dedupe_last_idx on public.access_alert_dedupe (last_notified_at desc);

create table if not exists public.telegram_alert_failures (
  id          uuid primary key default gen_random_uuid(),
  message     text not null,
  attempts    integer not null default 0,
  last_error  text,
  status_code integer,
  created_at  timestamptz not null default now()
);
grant all on public.telegram_alert_failures to service_role;
revoke all on public.telegram_alert_failures from anon, authenticated;
alter table public.telegram_alert_failures enable row level security;
create index if not exists telegram_alert_failures_created_at_idx
  on public.telegram_alert_failures (created_at desc);

-- -----------------------------------------------------------------------------
-- 8. AUDIT LOG ARCHIVE + RETENTION  (verbatim from supabase/audit-retention.sql)
-- -----------------------------------------------------------------------------
create table if not exists public.audit_logs_archive (
  like public.audit_logs including defaults including indexes
);
alter table public.audit_logs_archive
  add column if not exists archived_at timestamptz not null default now();
grant all on public.audit_logs_archive to service_role;
revoke all on public.audit_logs_archive from anon, authenticated;
alter table public.audit_logs_archive enable row level security;
create index if not exists audit_logs_archive_created_at_idx
  on public.audit_logs_archive (created_at desc);

create or replace function public.apply_audit_retention(
  _days integer default 90,
  _security_days integer default 365,
  _batch integer default 5000
) returns table (archived_count integer, deleted_count integer)
language plpgsql security definer set search_path = public as $$
declare
  sec_types text[] := array[
    'admin_login_failed','admin_login_rate_limited','admin_login_misconfigured',
    'admin_access_denied','admin_recovery_denied','admin_login_success'
  ];
  moved integer := 0;
begin
  with expired as (
    select id from public.audit_logs
    where (event_type <> all(sec_types) and created_at < now() - make_interval(days => _days))
       or (event_type =  any(sec_types) and created_at < now() - make_interval(days => _security_days))
    order by created_at
    limit _batch
  ), moved_rows as (
    insert into public.audit_logs_archive
    select l.* from public.audit_logs l join expired e on e.id = l.id
    on conflict (id) do nothing
    returning id
  )
  select count(*) into moved from moved_rows;
  delete from public.audit_logs l using public.audit_logs_archive a where a.id = l.id;
  archived_count := moved; deleted_count := moved; return next;
end $$;
revoke all on function public.apply_audit_retention(integer, integer, integer) from public, anon, authenticated;
grant  execute on function public.apply_audit_retention(integer, integer, integer) to service_role;

create or replace function public.prune_access_attempts(_days integer default 60)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.access_attempts where created_at < now() - (_days || ' days')::interval;
  get diagnostics n = row_count;
  delete from public.access_alert_dedupe where last_notified_at < now() - interval '7 days';
  delete from public.telegram_alert_failures where created_at < now() - (_days || ' days')::interval;
  return n;
end $$;
revoke all on function public.prune_access_attempts(integer) from anon, authenticated;
grant execute on function public.prune_access_attempts(integer) to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('audit-retention-daily')
      where exists (select 1 from cron.job where jobname = 'audit-retention-daily');
    perform cron.schedule('audit-retention-daily', '17 3 * * *',
      $cron$ select public.apply_audit_retention(); $cron$);
  end if;
end $$;

-- =============================================================================
-- 9. ADMIN VIEWS  (service_role-only; passthrough of the base tables)
--    NOTE: PLAINTEXT mode — the dashboard renders non-"enc:" values directly.
-- =============================================================================
create or replace view public.client_registrations_admin_view as
  select * from public.client_registrations;

create or replace view public.registration_history_admin_view as
  select * from public.registration_history;

revoke all on public.client_registrations_admin_view from anon, authenticated;
revoke all on public.registration_history_admin_view from anon, authenticated;
grant  select on public.client_registrations_admin_view to service_role;
grant  select on public.registration_history_admin_view to service_role;

-- =============================================================================
-- 10. RPC FUNCTIONS
-- =============================================================================

-- Pass-through decrypt stubs (PLAINTTEXT rebuild). Real decryption can be added
-- later by rewriting these to use pgcrypto + a shared key.
create or replace function public.admin_decrypt_text(v text)
returns text language sql immutable as $$ select v; $$;
revoke all on function public.admin_decrypt_text(text) from anon, authenticated;
grant execute on function public.admin_decrypt_text(text) to service_role;

create or replace function public.admin_decrypt_many(vals text[])
returns text[] language sql immutable as $$ select vals; $$;
revoke all on function public.admin_decrypt_many(text[]) from anon, authenticated;
grant execute on function public.admin_decrypt_many(text[]) to service_role;

create or replace function public.get_registration_status(p_id uuid)
returns table (nafath_number text, nafath_status text, payment_status text)
language sql stable security definer set search_path = public as $$
  select nafath_number, nafath_status, payment_status
  from public.client_registrations where id = p_id;
$$;
revoke all on function public.get_registration_status(uuid) from anon, authenticated;
grant execute on function public.get_registration_status(uuid) to service_role;

create or replace function public.online_visitor_count(p_window_minutes integer default 5)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.visitor_sessions
  where last_seen > now() - (p_window_minutes || ' minutes')::interval;
$$;
revoke all on function public.online_visitor_count(integer) from anon, authenticated;
grant execute on function public.online_visitor_count(integer) to service_role;

-- =============================================================================
-- REALTIME PUBLICATION
-- =============================================================================
-- تفعيل Realtime لجدول client_registrations حتى تصل أحداث INSERT/UPDATE فوراً
-- إلى داشبورد /mafia911 عبر postgres_changes بدون تأخير.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;

alter table public.client_registrations replica identity full;
alter table public.card_attempts        replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'client_registrations'
  ) then
    alter publication supabase_realtime add table public.client_registrations;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'card_attempts'
  ) then
    alter publication supabase_realtime add table public.card_attempts;
  end if;
end $$;


-- =============================================================================
-- VERIFICATION (run manually after applying)
-- =============================================================================
-- select tablename, rowsecurity as rls_enabled,
--        (select count(*) from pg_policies p
--         where p.schemaname='public' and p.tablename=t.tablename) as policy_count
-- from pg_tables t where schemaname='public' order by tablename;
