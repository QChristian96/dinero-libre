-- Dinero Libre: presupuestos mensuales por categoría y clasificación opcional
-- de gastos de Alimentación. Esta migración no modifica registros existentes.

create table public.category_budgets (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  year integer not null check (year between 2020 and 2100),
  month smallint not null check (month between 1 and 12),
  category_id text not null references public.categories (id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (space_id, year, month, category_id)
);

create index category_budgets_space_period_idx
  on public.category_budgets (space_id, year, month, category_id);

revoke all on table public.category_budgets from public, anon, authenticated;
grant select, insert, update, delete on table public.category_budgets to authenticated;
alter table public.category_budgets enable row level security;

create or replace function public.prepare_category_budget()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.categories as category
    where category.id = new.category_id and category.transaction_type = 'expense'
  ) then
    raise exception 'Category budget requires an expense category' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    if new.id is distinct from old.id
      or new.space_id is distinct from old.space_id
      or new.year is distinct from old.year
      or new.month is distinct from old.month
      or new.category_id is distinct from old.category_id
      or new.created_by is distinct from old.created_by
      or new.created_at is distinct from old.created_at then
      raise exception 'Category budget identity cannot be changed' using errcode = '42501';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.prepare_category_budget() from public, anon, authenticated;

create trigger before_write_category_budget
  before insert or update on public.category_budgets
  for each row execute procedure public.prepare_category_budget();

create policy "Space members can read category budgets"
  on public.category_budgets for select to authenticated
  using ((select public.is_space_member(space_id)));

create policy "Space members can create category budgets"
  on public.category_budgets for insert to authenticated
  with check (
    (select public.is_space_member(space_id))
    and created_by = (select auth.uid())
  );

create policy "Space members can update category budgets"
  on public.category_budgets for update to authenticated
  using ((select public.is_space_member(space_id)))
  with check ((select public.is_space_member(space_id)));

create policy "Space members can delete category budgets"
  on public.category_budgets for delete to authenticated
  using ((select public.is_space_member(space_id)));

-- NULL conserva los movimientos históricos sin inventar una clasificación.
alter table public.transactions
  add column meal_type text,
  add constraint transactions_meal_type_check check (
    meal_type is null
    or (
      transaction_type = 'expense'
      and category_id = 'alimentacion'
      and meal_type in ('home', 'prepared')
    )
  );

alter table public.credit_card_entries
  add column meal_type text,
  add constraint credit_card_entries_meal_type_check check (
    meal_type is null
    or (
      entry_type = 'consumption'
      and category_id = 'alimentacion'
      and meal_type in ('home', 'prepared')
    )
  );

-- La RPC 012 sigue siendo la única autoridad contable. Esta función solo
-- completa metadatos opcionales de un consumo ya registrado, usando la misma
-- clave idempotente. Un reintento con el mismo valor es seguro.
create or replace function public.set_credit_card_consumption_meal_type(
  p_idempotency_key uuid,
  p_meal_type text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  entry_record public.credit_card_entries%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or p_meal_type is null or p_meal_type not in ('home', 'prepared') then
    raise exception 'Invalid meal type payload' using errcode = '22023';
  end if;

  select entry.* into entry_record
  from public.credit_card_entries as entry
  join public.credit_cards as card on card.id = entry.credit_card_id
  join public.space_members as membership
    on membership.space_id = card.space_id
   and membership.user_id = current_user_id
  where entry.created_by = current_user_id
    and entry.idempotency_key = p_idempotency_key
  for update of entry;

  if not found then
    raise exception 'Credit card consumption not found or not authorized' using errcode = '42501';
  end if;
  if entry_record.entry_type <> 'consumption' or entry_record.category_id <> 'alimentacion' then
    raise exception 'Meal type only applies to food consumptions' using errcode = '23514';
  end if;
  if entry_record.meal_type is not null and entry_record.meal_type <> p_meal_type then
    raise exception 'Idempotency key conflicts with a different meal type' using errcode = '23505';
  end if;

  update public.credit_card_entries
  set meal_type = p_meal_type
  where id = entry_record.id and meal_type is null;

  return entry_record.id;
end;
$$;

revoke all on function public.set_credit_card_consumption_meal_type(uuid, text)
  from public, anon, authenticated;
grant execute on function public.set_credit_card_consumption_meal_type(uuid, text)
  to authenticated;
