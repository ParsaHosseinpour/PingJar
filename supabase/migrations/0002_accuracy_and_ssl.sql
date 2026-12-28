-- PingJar Monitoring Accuracy & SSL Tracking (0002_accuracy_and_ssl.sql)
-- Dedicated Supabase project ONLY — do not apply to Forage (vgwtbfnccxiaplhhhzqd).
--
-- Changes:
--   - Adds optional `expected_keyword` (max 100 chars) writable by authenticated owners.
--   - Adds server-only `ssl_expires_at` and `consecutive_failures` columns (NOT granted
--     to `authenticated` or `anon`; updated only by `service_role` in the check runner).
--   - Allows `current_status = 'degraded'` after the first failed check run before a
--     second consecutive failure opens an incident and dispatches down alerts.
--   - Resets `consecutive_failures` to 0 when pausing or resuming a monitor.

alter table public.monitors
  add column if not exists expected_keyword text,
  add column if not exists ssl_expires_at timestamptz,
  add column if not exists consecutive_failures integer not null default 0;

alter table public.monitors
  drop constraint if exists monitors_expected_keyword_length,
  add constraint monitors_expected_keyword_length check (
    expected_keyword is null
    or (char_length(expected_keyword) <= 100 and char_length(btrim(expected_keyword)) >= 1)
  );

alter table public.monitors
  drop constraint if exists monitors_consecutive_failures_nonneg,
  add constraint monitors_consecutive_failures_nonneg check (consecutive_failures >= 0);

alter table public.monitors
  drop constraint if exists monitors_status_enum,
  add constraint monitors_status_enum check (
    current_status in ('unknown', 'up', 'degraded', 'down', 'paused')
  );

create or replace function internal.sync_monitor_paused_status()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.consecutive_failures := 0;
    if new.is_paused then
      new.current_status := 'paused';
    else
      new.current_status := 'unknown';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.is_paused is distinct from old.is_paused then
      if new.is_paused then
        new.current_status := 'paused';
        new.consecutive_failures := 0;
        new.last_changed_at := now();
      elsif old.current_status = 'paused' then
        new.current_status := 'unknown';
        new.consecutive_failures := 0;
        new.last_changed_at := now();
      end if;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function internal.sync_monitor_paused_status() from public, anon, authenticated;

-- Column-level grants: authenticated owners may set `expected_keyword` only.
-- `ssl_expires_at` and `consecutive_failures` remain strictly `service_role`-only.
-- `anon` retains zero grants.
grant insert (expected_keyword) on table public.monitors to authenticated;
grant update (expected_keyword) on table public.monitors to authenticated;
