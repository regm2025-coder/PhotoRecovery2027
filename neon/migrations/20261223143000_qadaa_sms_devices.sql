-- Per-account Android SMS gateway. Existing debt/payment records are untouched.
create table if not exists public.sms_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references neon_auth."user"(id) on delete cascade,
  device_name text not null default 'هاتف المحل' check (char_length(device_name) between 1 and 80),
  phone_number text not null check (char_length(phone_number) between 5 and 20),
  token_hash text not null unique,
  enabled boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.sms_outbox add column if not exists device_id uuid references public.sms_devices(id) on delete set null;
alter table public.sms_outbox add column if not exists processing_at timestamptz;
create index if not exists sms_outbox_device_due_idx on public.sms_outbox(device_id,scheduled_at) where status='pending';
alter table public.sms_devices enable row level security;
alter table public.sms_devices force row level security;
drop policy if exists qadaa_sms_devices_owner on public.sms_devices;
create policy qadaa_sms_devices_owner on public.sms_devices
 using (owner_id = nullif(current_setting('app.user_id',true),'')::uuid)
 with check (owner_id = nullif(current_setting('app.user_id',true),'')::uuid);
grant select,insert,update,delete on public.sms_devices to qadaa_api;
