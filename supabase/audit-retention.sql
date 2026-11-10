-- =============================================================================
-- Audit log retention / archiving
-- Run once on the external Supabase project (SQL editor).
-- =============================================================================

-- 1) Archive table (same shape as audit_logs, no RLS access for anon)
create table if not exists public.audit_logs_archive (
  like public.audit_logs including defaults including indexes
);

alter table public.audit_logs_archive add column if not exists archived_at timestamptz not null default now();

grant all on public.audit_logs_archive to service_role;
revoke all on public.audit_logs_archive from anon, authenticated;

alter table public.audit_logs_archive enable row level security;
-- intentionally zero policies: only service_role (which bypasses RLS) may read.

create index if not exists audit_logs_archive_created_at_idx
  on public.audit_logs_archive (created_at desc);

-- 2) Retention function: 90 days for normal events, 365 days for security events.
create or replace function public.apply_audit_retention(
  _days integer default 90,
  _security_days integer default 365,
  _batch integer default 5000
)
returns table (archived_count integer, deleted_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  sec_types text[] := array[
    'admin_login_failed',
    'admin_login_rate_limited',
    'admin_login_misconfigured',
    'admin_access_denied',
    'admin_recovery_denied',
    'admin_login_success'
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

  delete from public.audit_logs l
  using public.audit_logs_archive a
  where a.id = l.id;

  archived_count := moved;
  deleted_count := moved;
  return next;
end;
$$;

revoke all on function public.apply_audit_retention(integer, integer, integer) from public, anon, authenticated;
grant execute on function public.apply_audit_retention(integer, integer, integer) to service_role;

-- 3) Daily schedule (requires pg_cron). Safe to skip if pg_cron is unavailable.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('audit-retention-daily')
      where exists (select 1 from cron.job where jobname = 'audit-retention-daily');
    perform cron.schedule(
      'audit-retention-daily',
      '17 3 * * *',
      $cron$ select public.apply_audit_retention(); $cron$
    );
  end if;
end $$;
