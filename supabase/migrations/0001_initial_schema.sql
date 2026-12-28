-- PingJar Initial Schema (0001_initial_schema.sql)
-- Dedicated Supabase project ONLY — do not apply to Forage (vgwtbfnccxiaplhhhzqd).
--
-- Security model:
--   - All exposed tables in `public` have RLS enabled and zero grants for `anon`.
--   - Authenticated users only access rows they own via `(select auth.uid())`.
--   - Check telemetry, daily rollups, and incidents are read-only for clients;
--     only the server-side runner (`service_role`) writes check outcomes.
--   - Public `/status/:slug` pages are served via an edge-cached serverless API
--     (`GET /api/status`) returning a strict non-sensitive DTO (never emails,
--     user IDs, webhook URLs, or private monitor URLs).
--   - Allowed monitor URL ports (80 and 443 only) plus full DNS/IP/redirect SSRF
--     blocking are enforced in application validation and `api/_lib/ssrf.ts`.

create schema if not exists internal;
revoke all on schema internal from public, anon, authenticated;
grant usage on schema internal to service_role;

-- ---------------------------------------------------------------------------
-- Internal trigger helpers
-- ---------------------------------------------------------------------------

create or replace function internal.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function internal.set_updated_at() from public, anon, authenticated;

-- Keep `current_status` in sync when a user pauses or resumes a monitor
-- without granting clients write access to status/telemetry columns.
create or replace function internal.sync_monitor_paused_status()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.is_paused then
      new.current_status := 'paused';
    else
      new.current_status := 'unknown';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.is_paused is distinct from old.is_paused then
      if new.is_paused then
        new.current_status := 'paused';
        new.last_changed_at := now();
      elsif old.current_status = 'paused' then
        new.current_status := 'unknown';
        new.last_changed_at := now();
      end if;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function internal.sync_monitor_paused_status() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Core tables
-- ---------------------------------------------------------------------------

-- One shareable `/status/:slug` page per user displaying opted-in public monitors.
create table public.status_pages (
  user_id uuid primary key references auth.users (id) on delete cascade,
  slug text not null unique,
  title text not null,
  description text not null default '',
  is_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint status_pages_slug_format check (slug ~ '^[a-z0-9][a-z0-9-]{2,47}$'),
  constraint status_pages_title_length check (char_length(btrim(title)) between 1 and 80),
  constraint status_pages_description_length check (char_length(description) <= 240)
);

create trigger status_pages_set_updated_at
  before update on public.status_pages
  for each row execute function internal.set_updated_at();

create table public.monitors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  url text not null,
  expected_status smallint not null default 200,
  timeout_ms integer not null default 10000,
  is_paused boolean not null default false,
  is_public boolean not null default false,
  show_url_publicly boolean not null default false,
  current_status text not null default 'unknown',
  last_status_code smallint,
  last_latency_ms integer,
  last_error text,
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint monitors_name_length check (char_length(btrim(name)) between 1 and 80),
  constraint monitors_url_scheme check (url ~ '^https?://' and char_length(url) <= 2048),
  constraint monitors_expected_status_range check (expected_status between 100 and 599),
  constraint monitors_timeout_range check (timeout_ms between 1000 and 15000),
  constraint monitors_status_enum check (current_status in ('unknown', 'up', 'down', 'paused')),
  constraint monitors_last_status_code_range check (
    last_status_code is null or last_status_code between 100 and 599
  ),
  constraint monitors_last_latency_nonneg check (last_latency_ms is null or last_latency_ms >= 0),
  constraint monitors_last_error_length check (last_error is null or char_length(last_error) <= 240)
);

create trigger monitors_set_updated_at
  before update on public.monitors
  for each row execute function internal.set_updated_at();

create trigger monitors_sync_paused_status
  before insert or update on public.monitors
  for each row execute function internal.sync_monitor_paused_status();

create table public.monitor_checks (
  id bigint generated always as identity primary key,
  monitor_id uuid not null references public.monitors (id) on delete cascade,
  checked_at timestamptz not null default now(),
  is_up boolean not null,
  status_code smallint,
  latency_ms integer,
  error text,
  attempts smallint not null default 1,
  constraint monitor_checks_status_code_range check (
    status_code is null or status_code between 100 and 599
  ),
  constraint monitor_checks_latency_nonneg check (latency_ms is null or latency_ms >= 0),
  constraint monitor_checks_error_length check (error is null or char_length(error) <= 240),
  constraint monitor_checks_attempts_range check (attempts between 1 and 3)
);

-- Exact daily rollups (UTC). Storing sum + count keeps idempotent recomputation lossless.
create table public.monitor_daily_rollups (
  monitor_id uuid not null references public.monitors (id) on delete cascade,
  day date not null,
  total_checks integer not null,
  up_checks integer not null,
  latency_sum_ms bigint not null default 0,
  latency_count integer not null default 0,
  max_latency_ms integer,
  primary key (monitor_id, day),
  constraint rollups_total_positive check (total_checks > 0),
  constraint rollups_up_bounds check (up_checks between 0 and total_checks),
  constraint rollups_latency_sum_nonneg check (latency_sum_ms >= 0),
  constraint rollups_latency_count_bounds check (latency_count between 0 and total_checks),
  constraint rollups_max_latency_nonneg check (max_latency_ms is null or max_latency_ms >= 0)
);

create table public.incidents (
  id bigint generated always as identity primary key,
  monitor_id uuid not null references public.monitors (id) on delete cascade,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  initial_status_code smallint,
  initial_error text,
  last_error text,
  summary text not null,
  alert_status text not null default 'none',
  constraint incidents_resolved_after_opened check (resolved_at is null or resolved_at >= opened_at),
  constraint incidents_status_code_range check (
    initial_status_code is null or initial_status_code between 100 and 599
  ),
  constraint incidents_initial_error_length check (
    initial_error is null or char_length(initial_error) <= 240
  ),
  constraint incidents_last_error_length check (last_error is null or char_length(last_error) <= 240),
  constraint incidents_summary_length check (char_length(btrim(summary)) between 1 and 240),
  constraint incidents_alert_status_enum check (alert_status in ('none', 'sent', 'failed'))
);

create table public.alert_channels (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  channel_type text not null,
  webhook_url text not null,
  is_enabled boolean not null default true,
  last_tested_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  constraint alert_channels_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint alert_channels_type_enum check (channel_type in ('discord', 'slack', 'webhook')),
  constraint alert_channels_url_scheme check (
    webhook_url ~ '^https?://' and char_length(webhook_url) <= 2048
  ),
  constraint alert_channels_last_error_length check (
    last_error is null or char_length(last_error) <= 240
  )
);

-- ---------------------------------------------------------------------------
-- Targeted indexes
-- ---------------------------------------------------------------------------

create index monitors_user_id_idx on public.monitors (user_id);
create index monitors_active_due_idx on public.monitors (last_checked_at nulls first)
  where not is_paused;
create index monitors_public_user_idx on public.monitors (user_id)
  where is_public;

create index monitor_checks_monitor_checked_idx on public.monitor_checks (monitor_id, checked_at desc);
create index monitor_checks_checked_at_idx on public.monitor_checks (checked_at);

create index incidents_monitor_opened_idx on public.incidents (monitor_id, opened_at desc);
-- Guarantees overlapping runner invocations can never open duplicate active incidents.
create unique index incidents_one_open_per_monitor_idx on public.incidents (monitor_id)
  where resolved_at is null;

create index alert_channels_user_id_idx on public.alert_channels (user_id);

-- ---------------------------------------------------------------------------
-- Privileges & Row Level Security
-- ---------------------------------------------------------------------------

alter table public.status_pages enable row level security;
alter table public.monitors enable row level security;
alter table public.monitor_checks enable row level security;
alter table public.monitor_daily_rollups enable row level security;
alter table public.incidents enable row level security;
alter table public.alert_channels enable row level security;

revoke all on table
  public.status_pages,
  public.monitors,
  public.monitor_checks,
  public.monitor_daily_rollups,
  public.incidents,
  public.alert_channels
from public, anon, authenticated;

-- Client grants (column-restricted on monitors/alert_channels to block telemetry spoofing).
grant select, insert, update, delete on table public.status_pages to authenticated;

grant select, delete on table public.monitors to authenticated;
grant insert (
  user_id,
  name,
  url,
  expected_status,
  timeout_ms,
  is_paused,
  is_public,
  show_url_publicly
) on table public.monitors to authenticated;
grant update (
  name,
  url,
  expected_status,
  timeout_ms,
  is_paused,
  is_public,
  show_url_publicly
) on table public.monitors to authenticated;

grant select on table public.monitor_checks to authenticated;
grant select on table public.monitor_daily_rollups to authenticated;
grant select on table public.incidents to authenticated;

grant select, delete on table public.alert_channels to authenticated;
grant insert (user_id, name, channel_type, webhook_url, is_enabled)
  on table public.alert_channels to authenticated;
grant update (name, channel_type, webhook_url, is_enabled)
  on table public.alert_channels to authenticated;

-- Server-only runner/API privileges.
grant select, insert, update, delete on table
  public.status_pages,
  public.monitors,
  public.monitor_checks,
  public.monitor_daily_rollups,
  public.incidents,
  public.alert_channels
to service_role;
grant usage, select on all sequences in schema public to service_role;

-- status_pages policies
create policy status_pages_select_own on public.status_pages
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy status_pages_insert_own on public.status_pages
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy status_pages_update_own on public.status_pages
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy status_pages_delete_own on public.status_pages
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- monitors policies
create policy monitors_select_own on public.monitors
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy monitors_insert_own on public.monitors
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy monitors_update_own on public.monitors
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy monitors_delete_own on public.monitors
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- monitor_checks policies (read-only for owner)
create policy monitor_checks_select_own on public.monitor_checks
  for select to authenticated
  using (
    exists (
      select 1
      from public.monitors m
      where m.id = monitor_checks.monitor_id
        and m.user_id = (select auth.uid())
    )
  );

-- monitor_daily_rollups policies (read-only for owner)
create policy monitor_daily_rollups_select_own on public.monitor_daily_rollups
  for select to authenticated
  using (
    exists (
      select 1
      from public.monitors m
      where m.id = monitor_daily_rollups.monitor_id
        and m.user_id = (select auth.uid())
    )
  );

-- incidents policies (read-only for owner)
create policy incidents_select_own on public.incidents
  for select to authenticated
  using (
    exists (
      select 1
      from public.monitors m
      where m.id = incidents.monitor_id
        and m.user_id = (select auth.uid())
    )
  );

-- alert_channels policies
create policy alert_channels_select_own on public.alert_channels
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy alert_channels_insert_own on public.alert_channels
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy alert_channels_update_own on public.alert_channels
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy alert_channels_delete_own on public.alert_channels
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Free-tier retention: UTC-aligned idempotent daily rollups + batched pruning
-- Defaults: 14 days raw checks, 365 days daily rollups, 365 days resolved incidents.
-- ---------------------------------------------------------------------------

-- Note: Kept in `public` with `security invoker` so `api/prune-checks.ts` can call it via
-- `supabase.rpc('rollup_and_prune_checks', ...)` using `SUPABASE_SECRET_KEY`, while
-- execution is revoked from `public`, `anon`, and `authenticated`.
create or replace function public.rollup_and_prune_checks(
  p_raw_retention_days integer default 14,
  p_rollup_retention_days integer default 365,
  p_incident_retention_days integer default 365
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_raw_cutoff timestamptz;
  v_rollup_cutoff_day date;
  v_incident_cutoff timestamptz;
  v_rolled_up_rows bigint := 0;
  v_deleted_checks bigint := 0;
  v_batch_deleted bigint := 0;
  v_deleted_rollups bigint := 0;
  v_deleted_incidents bigint := 0;
begin
  if p_raw_retention_days < 1 or p_raw_retention_days > 90 then
    raise exception 'p_raw_retention_days must be between 1 and 90';
  end if;
  if p_rollup_retention_days < 30 or p_rollup_retention_days > 1825 then
    raise exception 'p_rollup_retention_days must be between 30 and 1825';
  end if;
  if p_incident_retention_days < 30 or p_incident_retention_days > 1825 then
    raise exception 'p_incident_retention_days must be between 30 and 1825';
  end if;

  -- Align cutoff to UTC midnight so every day being pruned has 100% of its raw rows
  -- available during recomputation — prevents double-counting or partial-day loss.
  v_raw_cutoff := (date_trunc('day', now() at time zone 'utc') - make_interval(days => p_raw_retention_days)) at time zone 'utc';
  v_rollup_cutoff_day := (date_trunc('day', now() at time zone 'utc') - make_interval(days => p_rollup_retention_days))::date;
  v_incident_cutoff := now() - make_interval(days => p_incident_retention_days);

  -- 1. Recompute exact UTC day rollups for all days currently represented in raw checks.
  insert into public.monitor_daily_rollups (
    monitor_id,
    day,
    total_checks,
    up_checks,
    latency_sum_ms,
    latency_count,
    max_latency_ms
  )
  select
    c.monitor_id,
    (c.checked_at at time zone 'utc')::date as day,
    count(*)::integer as total_checks,
    count(*) filter (where c.is_up)::integer as up_checks,
    coalesce(sum(c.latency_ms) filter (where c.latency_ms is not null), 0)::bigint as latency_sum_ms,
    count(*) filter (where c.latency_ms is not null)::integer as latency_count,
    max(c.latency_ms) as max_latency_ms
  from public.monitor_checks c
  group by c.monitor_id, (c.checked_at at time zone 'utc')::date
  on conflict (monitor_id, day) do update set
    total_checks = excluded.total_checks,
    up_checks = excluded.up_checks,
    latency_sum_ms = excluded.latency_sum_ms,
    latency_count = excluded.latency_count,
    max_latency_ms = excluded.max_latency_ms;

  get diagnostics v_rolled_up_rows = row_count;

  -- 2. Prune expired raw checks in bounded batches to keep locks and WAL spikes small.
  loop
    with batch as (
      select id
      from public.monitor_checks
      where checked_at < v_raw_cutoff
      order by checked_at asc
      limit 10000
    )
    delete from public.monitor_checks c
    using batch b
    where c.id = b.id;

    get diagnostics v_batch_deleted = row_count;
    v_deleted_checks := v_deleted_checks + v_batch_deleted;
    exit when v_batch_deleted = 0;
  end loop;

  -- 3. Prune expired daily rollups.
  delete from public.monitor_daily_rollups
  where day < v_rollup_cutoff_day;
  get diagnostics v_deleted_rollups = row_count;

  -- 4. Prune old resolved incidents (never delete active/open incidents).
  delete from public.incidents
  where resolved_at is not null
    and resolved_at < v_incident_cutoff;
  get diagnostics v_deleted_incidents = row_count;

  return jsonb_build_object(
    'raw_cutoff', v_raw_cutoff,
    'rollup_cutoff_day', v_rollup_cutoff_day,
    'rolled_up_rows', v_rolled_up_rows,
    'deleted_checks', v_deleted_checks,
    'deleted_rollups', v_deleted_rollups,
    'deleted_incidents', v_deleted_incidents
  );
end;
$$;

revoke all on function public.rollup_and_prune_checks(integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.rollup_and_prune_checks(integer, integer, integer)
  to service_role;
