-- PingJar Security Hardening (0004_security_hardening.sql)
-- Run on the dedicated PingJar Supabase project AFTER 0003_web_push.sql.
--
-- Changes:
--   1. Revoke direct INSERT on `public.push_subscriptions` from `authenticated`
--      and drop `push_subscriptions_insert_own` so all writes flow through the
--      SSRF-guarded `POST /api/push` endpoint (`service_role`).
--   2. Enforce safe per-user row caps via triggers with transaction-scoped
--      advisory locks to prevent concurrent bypasses:
--        - `public.monitors`: max 25 per `user_id`
--        - `public.alert_channels`: max 10 per `user_id`
--        - `public.push_subscriptions`: max 10 per `user_id`

-- ---------------------------------------------------------------------------
-- 1. Force push_subscriptions writes through POST /api/push
-- ---------------------------------------------------------------------------

drop policy if exists push_subscriptions_insert_own on public.push_subscriptions;

revoke insert on table public.push_subscriptions from authenticated;
revoke insert (user_id, endpoint, p256dh, auth, device_label)
  on table public.push_subscriptions from authenticated;

-- ---------------------------------------------------------------------------
-- 2. Per-user row caps
-- ---------------------------------------------------------------------------

create or replace function internal.enforce_per_user_row_cap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_count integer;
begin
  if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id then
    return new;
  end if;

  v_limit := tg_argv[0]::integer;

  -- Serialize concurrent inserts for the same (table, user_id) pair.
  perform pg_advisory_xact_lock(
    hashtextextended(tg_table_schema || '.' || tg_table_name || ':' || new.user_id::text, 0)
  );

  if tg_table_name = 'monitors' then
    select count(*)::integer into v_count
    from public.monitors
    where user_id = new.user_id;
    if v_count >= v_limit then
      raise exception 'Limit reached: you can have at most % monitors.', v_limit
        using errcode = 'check_violation';
    end if;
  elsif tg_table_name = 'alert_channels' then
    select count(*)::integer into v_count
    from public.alert_channels
    where user_id = new.user_id;
    if v_count >= v_limit then
      raise exception 'Limit reached: you can have at most % alert channels.', v_limit
        using errcode = 'check_violation';
    end if;
  elsif tg_table_name = 'push_subscriptions' then
    select count(*)::integer into v_count
    from public.push_subscriptions
    where user_id = new.user_id;
    if v_count >= v_limit then
      raise exception 'Limit reached: you can have at most % push subscriptions.', v_limit
        using errcode = 'check_violation';
    end if;
  else
    raise exception 'Unsupported table for enforce_per_user_row_cap: %', tg_table_name;
  end if;

  return new;
end;
$$;

revoke all on function internal.enforce_per_user_row_cap() from public, anon, authenticated;

drop trigger if exists monitors_enforce_user_cap on public.monitors;
create trigger monitors_enforce_user_cap
  before insert or update of user_id on public.monitors
  for each row execute function internal.enforce_per_user_row_cap('25');

drop trigger if exists alert_channels_enforce_user_cap on public.alert_channels;
create trigger alert_channels_enforce_user_cap
  before insert or update of user_id on public.alert_channels
  for each row execute function internal.enforce_per_user_row_cap('10');

drop trigger if exists push_subscriptions_enforce_user_cap on public.push_subscriptions;
create trigger push_subscriptions_enforce_user_cap
  before insert or update of user_id on public.push_subscriptions
  for each row execute function internal.enforce_per_user_row_cap('10');
