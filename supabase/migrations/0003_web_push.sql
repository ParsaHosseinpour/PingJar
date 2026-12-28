-- PingJar Web Push Subscriptions (0003_web_push.sql)
-- Run on a dedicated Supabase project for PingJar.
--
-- Security model:
--   - Stores browser Web Push subscriptions (VAPID) scoped per authenticated user.
--   - RLS is enabled with zero grants for `anon`.
--   - Authenticated users may SELECT, INSERT, and DELETE only their own rows.
--   - `service_role` reads active subscriptions during check runs and prunes
--     expired/revoked (HTTP 404/410) endpoints automatically.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device_label text,
  created_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_https check (
    endpoint ~ '^https://' and char_length(endpoint) <= 2048
  ),
  constraint push_subscriptions_p256dh_length check (char_length(p256dh) between 16 and 256),
  constraint push_subscriptions_auth_length check (char_length(auth) between 8 and 128),
  constraint push_subscriptions_device_label_length check (
    device_label is null or char_length(btrim(device_label)) between 1 and 80
  )
);

create index push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

revoke all on table public.push_subscriptions from public, anon, authenticated;

grant select, delete on table public.push_subscriptions to authenticated;
grant insert (user_id, endpoint, p256dh, auth, device_label)
  on table public.push_subscriptions to authenticated;

grant select, insert, update, delete on table public.push_subscriptions to service_role;

create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy push_subscriptions_insert_own on public.push_subscriptions
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated
  using ((select auth.uid()) = user_id);
