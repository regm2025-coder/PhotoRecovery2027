-- Qadaa debts: Supabase/Postgres schema
-- Apply only to a NEW, dedicated project for this app. Do not run against unrelated projects.

create extension if not exists pgcrypto;

create table if not exists public.debts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  customer_name text not null check (char_length(trim(customer_name)) between 1 and 100),
  customer_phone text not null default '' check (char_length(customer_phone) <= 20),
  principal numeric(14,2) not null check (principal > 0),
  debt_date date not null default current_date,
  notes text not null default '' check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  paid_at date not null default current_date,
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  foreign key (debt_id, owner_id) references public.debts(id, owner_id) on delete cascade
);

create index if not exists debts_owner_date_idx on public.debts(owner_id, debt_date desc);
create index if not exists debts_owner_name_idx on public.debts(owner_id, customer_name);
create index if not exists payments_debt_date_idx on public.payments(debt_id, paid_at desc);

create table if not exists public.reminder_settings (
  debt_id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  cadence text not null default 'weekly' check (cadence in ('weekly','twice_weekly')),
  preferred_weekdays smallint[] not null default array[0]::smallint[],
  preferred_hour smallint not null default 10 check (preferred_hour between 8 and 20),
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (debt_id, owner_id) references public.debts(id, owner_id) on delete cascade
);

-- Queue is server/worker-only. No client-side policies are created for it.
create table if not exists public.sms_outbox (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  debt_id uuid not null,
  phone text not null check (char_length(phone) between 5 and 20),
  message text not null check (char_length(message) between 1 and 480),
  status text not null default 'pending' check (status in ('pending','processing','sent','failed','cancelled')),
  attempts smallint not null default 0 check (attempts between 0 and 10),
  scheduled_at timestamptz not null,
  claimed_at timestamptz,
  sent_at timestamptz,
  last_error text not null default '' check (char_length(last_error) <= 500),
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  foreign key (debt_id, owner_id) references public.debts(id, owner_id) on delete cascade
);

create index if not exists sms_outbox_due_idx on public.sms_outbox(scheduled_at) where status = 'pending';

create or replace function public.qadaa_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists debts_touch_updated_at on public.debts;
create trigger debts_touch_updated_at before update on public.debts
for each row execute function public.qadaa_touch_updated_at();

drop trigger if exists reminder_settings_touch_updated_at on public.reminder_settings;
create trigger reminder_settings_touch_updated_at before update on public.reminder_settings
for each row execute function public.qadaa_touch_updated_at();

-- Serialize payment writes per debt and reject overpayment.
create or replace function public.qadaa_check_payment_total()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_principal numeric(14,2);
  v_paid numeric(14,2);
begin
  select d.principal into v_principal
  from public.debts d
  where d.id = new.debt_id and d.owner_id = new.owner_id
  for update;

  if not found then
    raise exception 'Debt not found or not owned by this account';
  end if;

  select coalesce(sum(p.amount), 0) into v_paid
  from public.payments p
  where p.debt_id = new.debt_id
    and (tg_op = 'INSERT' or p.id <> new.id);

  if v_paid + new.amount > v_principal then
    raise exception 'Payment exceeds outstanding balance';
  end if;
  return new;
end;
$$;

drop trigger if exists payments_check_total on public.payments;
create trigger payments_check_total before insert or update on public.payments
for each row execute function public.qadaa_check_payment_total();

alter table public.debts enable row level security;
alter table public.payments enable row level security;
alter table public.reminder_settings enable row level security;
alter table public.sms_outbox enable row level security;

drop policy if exists "owners manage own debts" on public.debts;
create policy "owners manage own debts" on public.debts
for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

drop policy if exists "owners manage own payments" on public.payments;
create policy "owners manage own payments" on public.payments
for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

drop policy if exists "owners manage own reminder settings" on public.reminder_settings;
create policy "owners manage own reminder settings" on public.reminder_settings
for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

-- Intentionally no authenticated/anon policy for sms_outbox.
revoke all on public.sms_outbox from anon, authenticated;
grant select, insert, update, delete on public.debts, public.payments, public.reminder_settings to authenticated;
revoke all on public.debts, public.payments, public.reminder_settings from anon;

comment on table public.sms_outbox is 'Private server-side SMS queue; never expose to browser clients.';
