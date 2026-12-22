-- Qadaa: Neon Postgres schema. Each row is owned by one Neon Auth user.
create extension if not exists pgcrypto;

create table if not exists public.debts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references neon_auth."user"(id) on delete cascade,
  customer_name text not null check (char_length(trim(customer_name)) between 1 and 100),
  customer_phone text not null default '' check (char_length(customer_phone) <= 20),
  principal numeric(14,2) not null check (principal > 0),
  debt_date date not null default current_date,
  notes text not null default '' check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists debts_owner_date_idx on public.debts(owner_id, debt_date desc);
create index if not exists debts_owner_name_idx on public.debts(owner_id, customer_name);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references public.debts(id) on delete cascade,
  owner_id uuid not null references neon_auth."user"(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  paid_at date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists payments_owner_debt_date_idx on public.payments(owner_id, debt_id, paid_at desc);

create table if not exists public.reminder_settings (
  debt_id uuid primary key references public.debts(id) on delete cascade,
  owner_id uuid not null references neon_auth."user"(id) on delete cascade,
  enabled boolean not null default false,
  cadence text not null default 'weekly' check (cadence in ('weekly','twice_weekly')),
  last_sent_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.sms_outbox (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references neon_auth."user"(id) on delete cascade,
  debt_id uuid not null references public.debts(id) on delete cascade,
  phone text not null check (char_length(phone) between 5 and 20),
  message text not null check (char_length(message) between 1 and 480),
  status text not null default 'pending' check (status in ('pending','processing','sent','failed','cancelled')),
  attempts smallint not null default 0 check (attempts between 0 and 10),
  scheduled_at timestamptz not null,
  sent_at timestamptz,
  last_error text not null default '',
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists sms_outbox_due_idx on public.sms_outbox(scheduled_at) where status='pending';

-- Enforce owner matching between payment and debt, including direct SQL writes.
create or replace function public.qadaa_validate_payment_owner()
returns trigger language plpgsql set search_path = '' as $$
declare debt_owner uuid;
begin
  select d.owner_id into debt_owner from public.debts d where d.id = new.debt_id for update;
  if debt_owner is null or debt_owner <> new.owner_id then
    raise exception 'Debt not found for this account';
  end if;
  return new;
end;
$$;
drop trigger if exists qadaa_payment_owner_guard on public.payments;
create trigger qadaa_payment_owner_guard before insert or update on public.payments
for each row execute function public.qadaa_validate_payment_owner();

-- Defense-in-depth RLS. Application API also verifies JWT and scopes every query by owner_id.
alter table public.debts enable row level security;
alter table public.payments enable row level security;
alter table public.reminder_settings enable row level security;
alter table public.sms_outbox enable row level security;

-- Force RLS even for the table-owning application database role.
alter table public.debts force row level security;
alter table public.payments force row level security;
alter table public.reminder_settings force row level security;
alter table public.sms_outbox force row level security;

drop policy if exists qadaa_debts_owner on public.debts;
create policy qadaa_debts_owner on public.debts
 using (owner_id = nullif(current_setting('app.user_id',true),'')::uuid)
 with check (owner_id = nullif(current_setting('app.user_id',true),'')::uuid);
drop policy if exists qadaa_payments_owner on public.payments;
create policy qadaa_payments_owner on public.payments
 using (owner_id = nullif(current_setting('app.user_id',true),'')::uuid)
 with check (owner_id = nullif(current_setting('app.user_id',true),'')::uuid);
drop policy if exists qadaa_reminders_owner on public.reminder_settings;
create policy qadaa_reminders_owner on public.reminder_settings
 using (owner_id = nullif(current_setting('app.user_id',true),'')::uuid)
 with check (owner_id = nullif(current_setting('app.user_id',true),'')::uuid);
drop policy if exists qadaa_sms_owner on public.sms_outbox;
create policy qadaa_sms_owner on public.sms_outbox
 using (owner_id = nullif(current_setting('app.user_id',true),'')::uuid)
 with check (owner_id = nullif(current_setting('app.user_id',true),'')::uuid);

-- The server connects with the Neon owner credential, then switches to this
-- restricted role for every request. This role must never bypass RLS.
do $$ begin
 if not exists (select 1 from pg_roles where rolname='qadaa_api') then
  create role qadaa_api nologin nosuperuser nocreatedb nocreaterole nobypassrls;
 end if;
end $$;
grant usage on schema public to qadaa_api;
grant select,insert,update,delete on public.debts,public.payments,public.reminder_settings,public.sms_outbox to qadaa_api;
grant qadaa_api to neondb_owner;
