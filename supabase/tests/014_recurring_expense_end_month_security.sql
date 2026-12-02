-- Pruebas manuales para 014_recurring_expense_end_month.sql.
-- Ejecutar SOLO sobre base de prueba después de aplicar 010-014.
-- Reemplazar USER_A_UUID con el propietario de un espacio personal de prueba.
-- El script es transaccional y termina con ROLLBACK.
begin;

select public.bootstrap_existing_users();

set local role authenticated;
select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
select set_config('app.test_space_id', id::text, true)
from public.spaces
where owner_id = 'USER_A_UUID' and kind = 'personal';

-- Obligación de un mes: diciembre de 2026.
with oneoff as (
  insert into public.recurring_expenses
    (space_id, name, planned_amount, due_day, amount_mode, starts_on, ends_on)
  values
    (current_setting('app.test_space_id')::uuid, 'Pago único prueba 014', 85.00, 12, 'fixed', '2026-12-01', '2026-12-01')
  returning id
)
select set_config('app.oneoff_id', id::text, true) from oneoff;

do $$
begin
  if not exists (
    select 1 from public.recurring_expenses
    where id = current_setting('app.oneoff_id')::uuid
      and starts_on = date '2026-12-01'
      and ends_on = date '2026-12-01'
  ) then raise exception 'No se conservó la vigencia de un mes'; end if;
end;
$$;

-- Período incorrecto: jamás permitir finalizar antes de empezar.
do $$
begin
  update public.recurring_expenses
  set ends_on = date '2026-11-01'
  where id = current_setting('app.oneoff_id')::uuid;
  raise exception 'Se permitió un final anterior al inicio';
exception when check_violation then
  raise notice 'OK: fin anterior al inicio denegado';
end;
$$;

-- El importe variable no se puede configurar en enero para una obligación
-- que solo aplica en diciembre.
with oneoff_variable as (
  insert into public.recurring_expenses
    (space_id, name, planned_amount, due_day, amount_mode, starts_on, ends_on)
  values
    (current_setting('app.test_space_id')::uuid, 'Luz extraordinaria prueba 014', 120.00, 15, 'variable', '2026-12-01', '2026-12-01')
  returning id
)
select set_config('app.oneoff_variable_id', id::text, true) from oneoff_variable;

do $$
begin
  insert into public.recurring_expense_monthly_amounts
    (recurring_expense_id, year, month, planned_amount)
  values
    (current_setting('app.oneoff_variable_id')::uuid, 2027, 1, 140.00);
  raise exception 'Se permitió importe mensual posterior a la vigencia';
exception when check_violation then
  raise notice 'OK: importe posterior a fin denegado';
end;
$$;

-- Un pago real del mes vigente es legal y queda vinculado.
with valid_transaction as (
  insert into public.transactions
    (space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key)
  values
    (current_setting('app.test_space_id')::uuid, 'expense', 85.00, 'servicios', 'Pago 014 diciembre', '2026-12-12', gen_random_uuid())
  returning id
)
insert into public.recurring_expense_payments
  (recurring_expense_id, year, month, transaction_id)
select current_setting('app.oneoff_id')::uuid, 2026, 12, id
from valid_transaction;

-- En enero puede existir un gasto real independiente, pero no vincularse a
-- la obligación de diciembre.
with future_transaction as (
  insert into public.transactions
    (space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key)
  values
    (current_setting('app.test_space_id')::uuid, 'expense', 85.00, 'servicios', 'Gasto ajeno de enero', '2027-01-12', gen_random_uuid())
  returning id
)
select set_config('app.future_transaction_id', id::text, true) from future_transaction;

do $$
begin
  insert into public.recurring_expense_payments
    (recurring_expense_id, year, month, transaction_id)
  values (
    current_setting('app.oneoff_id')::uuid, 2027, 1,
    current_setting('app.future_transaction_id')::uuid
  );
  raise exception 'Se permitió un pago de enero en obligación de diciembre';
exception when check_violation then
  raise notice 'OK: pago fuera de vigencia denegado';
end;
$$;

-- No se modifica la transacción histórica tras confirmar un pago.
do $$
begin
  if not exists (
    select 1
    from public.recurring_expense_payments p
    join public.transactions t on t.id = p.transaction_id
    where p.recurring_expense_id = current_setting('app.oneoff_id')::uuid
      and p.year = 2026 and p.month = 12
      and t.amount = 85.00
  ) then raise exception 'Se perdió el pago de diciembre'; end if;
end;
$$;

rollback;

-- Pendiente ensayo manual adicional: creación de vínculo TC fuera de vigencia,
-- intento de acortar ends_on sobre un pago TC anterior y concurrencia de ediciones.
