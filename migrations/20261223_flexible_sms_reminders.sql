-- Flexible per-debt SMS reminder schedule. Additive only; preserves debts, payments and existing reminder settings.
ALTER TABLE public.reminder_settings
  ADD COLUMN IF NOT EXISTS interval_minutes integer NOT NULL DEFAULT 10080;
ALTER TABLE public.reminder_settings
  ADD COLUMN IF NOT EXISTS send_time time NOT NULL DEFAULT '09:00';
ALTER TABLE public.reminder_settings
  ADD COLUMN IF NOT EXISTS weekday smallint NOT NULL DEFAULT 1;
ALTER TABLE public.reminder_settings
  ADD COLUMN IF NOT EXISTS next_send_at timestamptz;
ALTER TABLE public.reminder_settings
  ADD CONSTRAINT reminder_settings_interval_check CHECK (interval_minutes IN (60,120,1440,2880,4320,10080));
ALTER TABLE public.reminder_settings
  ADD CONSTRAINT reminder_settings_weekday_check CHECK (weekday BETWEEN 0 AND 6);
UPDATE public.reminder_settings
SET interval_minutes = CASE WHEN cadence = 'twice_weekly' THEN 4320 ELSE 10080 END,
    next_send_at = COALESCE(last_sent_at + CASE WHEN cadence = 'twice_weekly' THEN interval '3 days' ELSE interval '7 days' END,
                            now() + CASE WHEN cadence = 'twice_weekly' THEN interval '3 days' ELSE interval '7 days' END)
WHERE next_send_at IS NULL;
