-- Dinero Libre: importes previstos por período para obligaciones variables.
--
-- Migración incremental y no destructiva. NO se aplica automáticamente.
-- No copia importes, no modifica obligaciones, pagos ni transacciones existentes.

create table public.recurring_expense_monthly_amounts (
  recurring_expense_id uuid not null references public.recurring_expenses (id) on delete cascade,
  year integer not null check (year between 2020 and 2100),
  month smallint not null check (month between 1 and 12),
  planned_amount numeric(14,2) not null check (planned_amount > 0),
  created_by uuid not null references auth.users (id) on delete restrict,
  updated_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (recurring_expense_id, year, month)
);

comment on table public.recurring_expense_monthly_amounts is
  'Importe previsto de una obligación variable para un período específico. No representa ni crea un pago real.';

revoke all on table public.recurring_expense_monthly_amounts from public, anon, authenticated;
grant select, insert, update, delete on table public.recurring_expense_monthly_amounts to authenticated;
alter table public.recurring_expense_monthly_amounts enable row level security;

-- Serializa inserciones/actualizaciones con la obligación, valida membresía y evita reescribir la
-- referencia de un período que ya tiene un pago real vinculado. updated_at se
-- usa además por el cliente para detectar ediciones concurrentes.
create or replace function public.prepare_recurring_expense_monthly_amount()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  target_expense_id uuid := new.recurring_expense_id;
  target_year integer := new.year;
  target_month smallint := new.month;
  expense_space_id uuid;
  expense_amount_mode text;
  expense_starts_on date;
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  select space_id, amount_mode, starts_on
  into expense_space_id, expense_amount_mode, expense_starts_on
  from public.recurring_expenses
  where id = target_expense_id
  for update;

  if not found or not exists (
    select 1
    from public.space_members as membership
    where membership.space_id = expense_space_id
      and membership.user_id = current_user_id
  ) then
    raise exception 'Recurring expense not found or not authorized' using errcode = '42501';
  end if;

  if expense_amount_mode <> 'variable' then
    raise exception 'Monthly planned amounts are only allowed for variable recurring expenses' using errcode = '23514';
  end if;

  if expense_starts_on is not null
    and make_date(target_year, target_month, 1) < expense_starts_on then
    raise exception 'The monthly amount period cannot be before the recurring expense start month' using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.recurring_expense_payments as payment
    where payment.recurring_expense_id = target_expense_id
      and payment.year = target_year
      and payment.month = target_month
  ) then
    raise exception 'The monthly planned amount cannot change after payment is linked' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    new.created_by := current_user_id;
    new.created_at := now();
  else
    if new.recurring_expense_id is distinct from old.recurring_expense_id
      or new.year is distinct from old.year
      or new.month is distinct from old.month then
      raise exception 'The recurring expense monthly amount period cannot be changed' using errcode = '42501';
    end if;
    if new.created_by is distinct from old.created_by
      or new.created_at is distinct from old.created_at then
      raise exception 'The recurring expense monthly amount author cannot be changed' using errcode = '42501';
    end if;
  end if;

  new.updated_by := current_user_id;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.prepare_recurring_expense_monthly_amount() from public, anon, authenticated;

create trigger before_write_recurring_expense_monthly_amount
  before insert or update on public.recurring_expense_monthly_amounts
  for each row execute procedure public.prepare_recurring_expense_monthly_amount();

-- DELETE necesita el mismo orden de bloqueo que el flujo de pagos: primero la
-- obligación y después la comprobación del período. Si la obligación ya no es
-- visible, el DELETE fue provocado por ON DELETE CASCADE desde el registro
-- padre; la FK garantiza que una fila hija no puede quedar huérfana.
create or replace function public.prepare_delete_recurring_expense_monthly_amount()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  expense_space_id uuid;
begin
  select space_id
  into expense_space_id
  from public.recurring_expenses
  where id = old.recurring_expense_id
  for update;

  if not found then
    return old;
  end if;

  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.space_members as membership
    where membership.space_id = expense_space_id
      and membership.user_id = current_user_id
  ) then
    raise exception 'Recurring expense not found or not authorized' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.recurring_expense_payments as payment
    where payment.recurring_expense_id = old.recurring_expense_id
      and payment.year = old.year
      and payment.month = old.month
  ) then
    raise exception 'The monthly planned amount cannot be deleted after payment is linked' using errcode = '23514';
  end if;

  return old;
end;
$$;

revoke all on function public.prepare_delete_recurring_expense_monthly_amount() from public, anon, authenticated;

create trigger before_delete_recurring_expense_monthly_amount
  before delete on public.recurring_expense_monthly_amounts
  for each row execute procedure public.prepare_delete_recurring_expense_monthly_amount();

-- Una obligación con importes mensuales no puede convertirse en fija ni mover
-- su inicio después de uno de esos períodos. El bloqueo de la fila de la
-- obligación serializa esta validación con el trigger anterior.
create or replace function public.protect_recurring_expense_monthly_amount_configuration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.amount_mode = 'variable'
    and new.amount_mode = 'fixed'
    and exists (
      select 1
      from public.recurring_expense_monthly_amounts as monthly_amount
      where monthly_amount.recurring_expense_id = new.id
    ) then
    raise exception 'Remove monthly planned amounts before changing the recurring expense to fixed' using errcode = '23514';
  end if;

  if new.starts_on is distinct from old.starts_on
    and new.starts_on is not null
    and exists (
      select 1
      from public.recurring_expense_monthly_amounts as monthly_amount
      where monthly_amount.recurring_expense_id = new.id
        and make_date(monthly_amount.year, monthly_amount.month, 1) < new.starts_on
    ) then
    raise exception 'The start month cannot be later than an existing monthly planned amount' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.protect_recurring_expense_monthly_amount_configuration() from public, anon, authenticated;

create trigger before_update_recurring_expense_monthly_amount_configuration
  before update of amount_mode, starts_on on public.recurring_expenses
  for each row execute procedure public.protect_recurring_expense_monthly_amount_configuration();

create policy "Space members can read recurring monthly amounts"
  on public.recurring_expense_monthly_amounts for select
  to authenticated
  using (
    exists (
      select 1
      from public.recurring_expenses as expense
      where expense.id = recurring_expense_id
        and (select public.is_space_member(expense.space_id))
    )
  );

create policy "Space members can create recurring monthly amounts"
  on public.recurring_expense_monthly_amounts for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.recurring_expenses as expense
      where expense.id = recurring_expense_id
        and (select public.is_space_member(expense.space_id))
    )
    and created_by = (select auth.uid())
    and updated_by = (select auth.uid())
  );

create policy "Space members can update recurring monthly amounts"
  on public.recurring_expense_monthly_amounts for update
  to authenticated
  using (
    exists (
      select 1
      from public.recurring_expenses as expense
      where expense.id = recurring_expense_id
        and (select public.is_space_member(expense.space_id))
    )
  )
  with check (
    exists (
      select 1
      from public.recurring_expenses as expense
      where expense.id = recurring_expense_id
        and (select public.is_space_member(expense.space_id))
    )
    and updated_by = (select auth.uid())
  );

create policy "Space members can delete recurring monthly amounts"
  on public.recurring_expense_monthly_amounts for delete
  to authenticated
  using (
    exists (
      select 1
      from public.recurring_expenses as expense
      where expense.id = recurring_expense_id
        and (select public.is_space_member(expense.space_id))
    )
    and not exists (
      select 1
      from public.recurring_expense_payments as payment
      where payment.recurring_expense_id = public.recurring_expense_monthly_amounts.recurring_expense_id
        and payment.year = public.recurring_expense_monthly_amounts.year
        and payment.month = public.recurring_expense_monthly_amounts.month
    )
  );
