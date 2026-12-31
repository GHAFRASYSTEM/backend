-- Donations from the website without a GHAFRA account.
-- A guest donation is a payments row with no user_id; the donor's name and
-- email (as given at Stripe Checkout) are kept on the row instead.

alter table public.payments alter column user_id drop not null;

alter table public.payments add column if not exists donor_name  text;
alter table public.payments add column if not exists donor_email text;
alter table public.payments add column if not exists source      text;  -- 'app' | 'website'

-- Only donations may be anonymous; dues always belong to a member
alter table public.payments drop constraint if exists payments_user_or_donation;
alter table public.payments add constraint payments_user_or_donation
  check (user_id is not null or type = 'donation');
