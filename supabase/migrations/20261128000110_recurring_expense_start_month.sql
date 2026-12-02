-- Dinero Libre: mes de inicio efectivo para obligaciones recurrentes.
--
-- Migración incremental y no destructiva. NO se aplica automáticamente.
-- No modifica pagos, transacciones, presupuestos ni reservas existentes.
--
-- Modelo de vigencia:
--   starts_on  -> primer día del mes desde el cual la obligación existe.
--   NULL       -> obligación anterior a esta migración con inicio desconocido.
--   is_active  -> estado actual; no reconstruye desactivaciones históricas.
--
-- Las obligaciones antiguas conservan starts_on = NULL. No se les asigna una
-- fecha arbitraria ni se convierten en deuda histórica confirmada.

alter table public.recurring_expenses
  add column if not exists starts_on date;

-- El inicio siempre representa un mes completo: primer día del mes.
alter table public.recurring_expenses
  drop constraint if exists recurring_expenses_starts_on_first_day;
alter table public.recurring_expenses
  add constraint recurring_expenses_starts_on_first_day
  check (starts_on is null or extract(day from starts_on) = 1);

comment on column public.recurring_expenses.starts_on is
  'Primer día del mes desde el cual aplica la obligación. NULL = inicio desconocido anterior a la migración 010.';

-- Nuevas obligaciones: si el cliente no envía un mes de inicio, se usa el mes
-- actual. Las filas existentes no se tocan y permanecen en NULL.
-- Al cambiar el inicio de una obligación con pagos vinculados se impide dejar
-- pagos anteriores al nuevo inicio o borrar un inicio ya conocido.
create or replace function public.prepare_recurring_expense()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is null then
      raise exception 'Authentication is required' using errcode = '42501';
    end if;
    new.created_by := auth.uid();
    if new.starts_on is null then
      new.starts_on := date_trunc('month', timezone('America/Lima', now()))::date;
    end if;
  else
    if new.id is distinct from old.id then
      raise exception 'The recurring expense identifier cannot be changed' using errcode = '42501';
    end if;
    if new.space_id is distinct from old.space_id then
      raise exception 'The recurring expense space cannot be changed' using errcode = '42501';
    end if;
    if new.created_by is distinct from old.created_by then
      raise exception 'The recurring expense author cannot be changed' using errcode = '42501';
    end if;
    if new.created_at is distinct from old.created_at then
      raise exception 'The recurring expense creation time cannot be changed' using errcode = '42501';
    end if;

    -- Un inicio desconocido puede clasificarse, pero un inicio ya definido no
    -- puede volver a desconocido: eso ocultaría reservas de forma ambigua.
    if old.starts_on is not null and new.starts_on is null then
      raise exception 'The recurring expense start month cannot be cleared' using errcode = '23514';
    end if;

    -- Nunca dejar un pago existente antes del mes de inicio.
    if new.starts_on is distinct from old.starts_on
      and new.starts_on is not null
      and exists (
        select 1
        from public.recurring_expense_payments as payment
        where payment.recurring_expense_id = new.id
          and make_date(payment.year, payment.month, 1) < new.starts_on
      ) then
      raise exception 'The start month cannot be later than an existing payment' using errcode = '23514';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

-- Impide vincular o registrar pagos de meses anteriores al inicio conocido.
-- Los pagos ya existentes no se modifican; esta regla solo se aplica a nuevas
-- inserciones (incluidas las realizadas por la RPC de pagos).
create or replace function public.prepare_recurring_expense_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  expense_space_id uuid;
  expense_starts_on date;
  payment_space_id uuid;
  payment_type text;
  payment_date date;
begin
  if tg_op = 'UPDATE' then
    raise exception 'Recurring expense payments are immutable' using errcode = '42501';
  end if;

  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  new.linked_by := current_user_id;
  new.linked_at := now();

  -- SECURITY DEFINER permite bloquear una transaction creada por otro miembro,
  -- pero la autorización se comprueba explícitamente con el usuario de JWT.
  -- El bloqueo serializa el vínculo con cambios concurrentes de starts_on.
  -- La RPC 008 ya bloquea la obligación; para vínculos directos este trigger
  -- adquiere el mismo bloqueo antes de validar el período.
  select space_id, starts_on
  into expense_space_id, expense_starts_on
  from public.recurring_expenses
  where id = new.recurring_expense_id
  for update;
  if not found or not exists (
    select 1
    from public.space_members as membership
    where membership.space_id = expense_space_id
      and membership.user_id = current_user_id
  ) then
    raise exception 'Recurring expense not found or not authorized' using errcode = '42501';
  end if;

  -- Se bloquea la fila bajo privilegios del propietario de la función. Esto
  -- serializa el vínculo frente a UPDATE/DELETE y evita que RLS de autoría de
  -- transactions impida a otro miembro vincular un gasto compartido.
  select space_id, transaction_type, occurred_on
  into payment_space_id, payment_type, payment_date
  from public.transactions
  where id = new.transaction_id
  for update;
  if not found then
    raise exception 'Transaction not found or not authorized' using errcode = '42501';
  end if;

  -- Revalidación tras adquirir el bloqueo: si la membresía cambió mientras se
  -- esperaba la fila, no se puede crear el vínculo.
  if not exists (
    select 1
    from public.space_members as membership
    where membership.space_id = expense_space_id
      and membership.user_id = current_user_id
  ) then
    raise exception 'Membership is no longer authorized' using errcode = '42501';
  end if;

  if payment_type <> 'expense'
    or payment_space_id <> expense_space_id
    or extract(year from payment_date)::integer <> new.year
    or extract(month from payment_date)::smallint <> new.month then
    raise exception 'The payment transaction must be an expense from the same space and period' using errcode = '23514';
  end if;

  if expense_starts_on is not null
    and make_date(new.year, new.month, 1) < expense_starts_on then
    raise exception 'The payment period cannot be before the recurring expense start month' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.prepare_recurring_expense() from public, anon, authenticated;
revoke all on function public.prepare_recurring_expense_payment() from public, anon, authenticated;

-- Los triggers ya existen desde 005; no se recrean para evitar duplicados.
-- Solo se reemplaza el cuerpo de sus funciones.

-- RLS se mantiene sin cambios: el nuevo campo queda cubierto por las políticas
-- existentes de public.recurring_expenses.
