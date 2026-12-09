-- Änderung vom 09.12.2026: Monatsabrechnung – Status "gesendet" je Kunde und Monat
-- Im Supabase-Dashboard unter "SQL Editor" einmal ausführen. Die App funktioniert auch vorher,
-- zeigt den Status "gesendet" aber erst, wenn diese Tabelle existiert.

create table if not exists public.billings (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  month       text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  hours       numeric(7,2) not null check (hours >= 0),
  sent_at     timestamptz not null default now(),
  primary key (customer_id, month)
);
create index if not exists billings_user_idx on public.billings(user_id);

grant select, insert, update, delete on public.billings to authenticated;
alter table public.billings enable row level security;

drop policy if exists billings_own on public.billings;
create policy billings_own on public.billings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.customers c
                where c.id = customer_id and c.user_id = (select auth.uid()))
  );
