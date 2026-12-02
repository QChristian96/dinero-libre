-- Dinero Libre 2.0: vigencia de obligaciones hasta el último mes aplicable.
-- Migración incremental: NO despliega automáticamente ni modifica registros existentes.
-- starts_on / ends_on son primeros días de sus meses. ends_on=NULL significa indefinida.
-- Una obligación 'Solo este mes' tiene starts_on = ends_on.
--
-- IMPORTANTE: esta migración no versiona nombre/día/importe base; esa necesidad
-- se abordará en una migración posterior para evitar reescritura histórica.

alter table public.recurring_expenses
  add column if not exists ends_on date;

alter table public.recurring_expenses
  drop constraint if exists recurring_expenses_ends_on_first_day;
alter table public.recurring_expenses
  add constraint recurring_expenses_ends_on_first_day
  check (ends_on is null or extract(day from ends_on) = 1);

alter table public.recurring_expenses
  drop constraint if exists recurring_expenses_end_after_start;
alter table public.recurring_expenses
  add constraint recurring_expenses_end_after_start
  check (ends_on is null or starts_on is null or ends_on >= starts_on);

comment on column public.recurring_expenses.ends_on is
  'Primer día del último mes vigente (inclusive). NULL=sin fin. Para un pago único starts_on = ends_on.';

-- Prohibición de acortar vigencia por debajo de pagos reales existentes.
-- Mantiene integridad entre efectivo y tarjeta incluso si una UI omite validación.
create or replace function public.validate_recurring_end_month()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.ends_on is null then
    return new;
  end if;

  if exists (
    select 1 from public.recurring_expense_payments p
    where p.recurring_expense_id = new.id
      and make_date(p.year, p.month, 1) > new.ends_on
  ) or exists (
    select 1 from public.credit_card_recurring_expense_payments cp
    where cp.recurring_expense_id = new.id
      and make_date(cp.year, cp.month, 1) > new.ends_on
  ) then
    raise exception 'Cannot end recurring expense before an existing payment'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.validate_recurring_end_month() from public, anon, authenticated;

drop trigger if exists validate_recurring_end_month on public.recurring_expenses;
create trigger validate_recurring_end_month
  before update of ends_on on public.recurring_expenses
  for each row execute function public.validate_recurring_end_month();

-- Regla idéntica para vínculos de efectivo y tarjeta. Trigger invoker: autorización
-- pertenece a las políticas existentes de cada tabla, no se amplía acceso.
create or replace function public.reject_payment_after_recurring_end()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  last_month date;
begin
  select ends_on into last_month
  from public.recurring_expenses
  where id = new.recurring_expense_id;

  if last_month is not null and make_date(new.year, new.month, 1) > last_month then
    raise exception 'Payment period is after recurring expense end month'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.reject_payment_after_recurring_end() from public, anon, authenticated;

drop trigger if exists reject_cash_payment_after_recurring_end on public.recurring_expense_payments;
create trigger reject_cash_payment_after_recurring_end
  before insert on public.recurring_expense_payments
  for each row execute function public.reject_payment_after_recurring_end();

drop trigger if exists reject_card_payment_after_recurring_end on public.credit_card_recurring_expense_payments;
create trigger reject_card_payment_after_recurring_end
  before insert on public.credit_card_recurring_expense_payments
  for each row execute function public.reject_payment_after_recurring_end();

-- Un importe mensual específico tampoco debe configurarse después del fin.
-- Se aplica a INSERT/UPDATE, sin sustituir los triggers de seguridad de 011.
create or replace function public.reject_monthly_amount_after_recurring_end()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  last_month date;
begin
  select ends_on into last_month
  from public.recurring_expenses
  where id = new.recurring_expense_id;

  if last_month is not null and make_date(new.year, new.month, 1) > last_month then
    raise exception 'Monthly amount is after recurring expense end month'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.reject_monthly_amount_after_recurring_end() from public, anon, authenticated;

drop trigger if exists reject_monthly_amount_after_recurring_end on public.recurring_expense_monthly_amounts;
create trigger reject_monthly_amount_after_recurring_end
  before insert or update on public.recurring_expense_monthly_amounts
  for each row execute function public.reject_monthly_amount_after_recurring_end();

-- No acortar el fin si existen previsiones mensuales posteriores.
create or replace function public.validate_recurring_end_month()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.ends_on is null then return new; end if;

  if exists (
    select 1 from public.recurring_expense_payments p
    where p.recurring_expense_id = new.id
      and make_date(p.year, p.month, 1) > new.ends_on
  ) or exists (
    select 1 from public.credit_card_recurring_expense_payments cp
    where cp.recurring_expense_id = new.id
      and make_date(cp.year, cp.month, 1) > new.ends_on
  ) or exists (
    select 1 from public.recurring_expense_monthly_amounts am
    where am.recurring_expense_id = new.id
      and make_date(am.year, am.month, 1) > new.ends_on
  ) then
    raise exception 'Cannot end recurring expense before existing payments or monthly amounts'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.validate_recurring_end_month() from public, anon, authenticated;
