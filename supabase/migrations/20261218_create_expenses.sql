-- Mazaj: cloud expenses table
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_id uuid not null default gen_random_uuid(),
  expense_date date not null,
  title text not null,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null check (currency in ('SYP','USD')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expenses_user_local_id_unique unique (user_id, local_id)
);

create index if not exists expenses_user_date_idx
  on public.expenses (user_id, expense_date desc);

alter table public.expenses enable row level security;

drop policy if exists mazaj_expenses_user_only on public.expenses;
create policy mazaj_expenses_user_only
  on public.expenses
  for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.expenses to authenticated;
