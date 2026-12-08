-- Änderung vom 08.12.2026: Kunden inaktiv setzbar, kein 10er-Limit mehr
-- Im Supabase-Dashboard unter "SQL Editor" einmal ausführen – VOR dem Deploy der neuen App-Version.

alter table public.customers
  add column if not exists active boolean not null default true;

drop trigger if exists customers_limit on public.customers;
drop trigger if exists customers_limit_trg on public.customers;
drop function if exists public.check_customer_limit();
