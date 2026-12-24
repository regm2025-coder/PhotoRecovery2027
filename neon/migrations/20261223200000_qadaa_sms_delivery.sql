-- Additive only: no existing row or column is changed.
alter table public.sms_outbox add column if not exists delivered_at timestamptz;
alter table public.sms_devices add column if not exists app_info text not null default '';
