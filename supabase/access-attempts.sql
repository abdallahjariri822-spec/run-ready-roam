-- =============================================================================
-- Access attempts log + durable alert de-duplication + Telegram failure log
-- Idempotent. Run once on the external Supabase project (SQL editor).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) access_attempts — every honeypot hit, secret-login-page open, failed login
-- -----------------------------------------------------------------------------
create table if not exists public.access_attempts (
  id           uuid primary key default gen_random_uuid(),
  kind         text        not null check (kind in ('honeypot', 'login_page', 'failed_login')),
  ip           text,
  path         text,
  user_agent   text,
  device_type  text,
  os           text,
  browser      text,
  is_bot       boolean     not null default false,
  reason       text,
  notified     boolean     not null default false,
  suppressed   boolean     not null default false,
  created_at   timestamptz not null default now()
);

grant all on public.access_attempts to service_role;
revoke all on public.access_attempts from anon, authenticated;

alter table public.access_attempts enable row level security;
-- intentionally zero policies: only service_role (bypasses RLS) may read/write.

create index if not exists access_attempts_created_at_idx on public.access_attempts (created_at desc);
create index if not exists access_attempts_ip_idx         on public.access_attempts (ip);
create index if not exists access_attempts_kind_idx       on public.access_attempts (kind);

-- -----------------------------------------------------------------------------
-- 2) access_alert_dedupe — durable "last notification per kind/ip/path"
--    Replaces the in-memory Map so dedupe survives worker restarts and
--    works across multiple serverless instances.
-- -----------------------------------------------------------------------------
create table if not exists public.access_alert_dedupe (
  kind             text        not null,
  ip               text        not null default '',
  path             text        not null default '',
  last_notified_at timestamptz not null default now(),
  hit_count        integer     not null default 1,
  primary key (kind, ip, path)
);

grant all on public.access_alert_dedupe to service_role;
revoke all on public.access_alert_dedupe from anon, authenticated;

alter table public.access_alert_dedupe enable row level security;

create index if not exists access_alert_dedupe_last_idx
  on public.access_alert_dedupe (last_notified_at desc);

-- -----------------------------------------------------------------------------
-- 3) telegram_alert_failures — nothing gets lost when Telegram is unreachable
-- -----------------------------------------------------------------------------
create table if not exists public.telegram_alert_failures (
  id          uuid primary key default gen_random_uuid(),
  message     text        not null,
  attempts    integer     not null default 0,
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
-- 4) Retention helper (optional, call from cron)
-- -----------------------------------------------------------------------------
create or replace function public.prune_access_attempts(_days integer default 60)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  delete from public.access_attempts where created_at < now() - (_days || ' days')::interval;
  get diagnostics n = row_count;
  delete from public.access_alert_dedupe where last_notified_at < now() - interval '7 days';
  delete from public.telegram_alert_failures where created_at < now() - (_days || ' days')::interval;
  return n;
end;
$$;

revoke all on function public.prune_access_attempts(integer) from anon, authenticated;
grant execute on function public.prune_access_attempts(integer) to service_role;
