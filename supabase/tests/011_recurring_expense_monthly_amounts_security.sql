-- Pruebas manuales para 011_recurring_expense_monthly_amounts.sql.
-- Ejecute únicamente en una base local/de prueba, tras reemplazar USER_A_UUID
-- y USER_B_UUID. Todo termina en ROLLBACK.

begin;

select public.bootstrap_existing_users();

set local role authenticated;
select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
select set_config('app.user_a_space_id', id::text, true)
from public.spaces
where owner_id = 'USER_A_UUID' and kind = 'personal';

-- INSERT y UPDATE siguen admitidos para una obligación variable sin pago.
with inserted_expense as (
  insert into public.recurring_expenses (space_id, name, planned_amount, due_day, amount_mode, starts_on)
  values (current_setting('app.user_a_space_id')::uuid, 'Luz variable', 220.00, 15, 'variable', '2026-11-01')
  returning id
)
select set_config('app.variable_expense_id', id::text, true) from inserted_expense;

insert into public.recurring_expense_monthly_amounts (recurring_expense_id, year, month, planned_amount)
values (current_setting('app.variable_expense_id')::uuid, 2026, 11, 347.70);

update public.recurring_expense_monthly_amounts
set planned_amount = 350.00
where recurring_expense_id = current_setting('app.variable_expense_id')::uuid
  and year = 2026 and month = 11;

do $$
begin
  if not exists (
    select 1 from public.recurring_expense_monthly_amounts
    where recurring_expense_id = current_setting('app.variable_expense_id')::uuid
      and year = 2026 and month = 11 and planned_amount = 350.00
  ) then raise exception 'INSERT/UPDATE mensual no se conservó'; end if;
end;
$$;

-- DELETE directo sin pago: permitido.
delete from public.recurring_expense_monthly_amounts
where recurring_expense_id = current_setting('app.variable_expense_id')::uuid
  and year = 2026 and month = 11;

do $$
begin
  if exists (
    select 1 from public.recurring_expense_monthly_amounts
    where recurring_expense_id = current_setting('app.variable_expense_id')::uuid
      and year = 2026 and month = 11
  ) then raise exception 'DELETE sin pago fue bloqueado'; end if;
end;
$$;

-- Un período pagado no permite eliminar su referencia mensual.
insert into public.recurring_expense_monthly_amounts (recurring_expense_id, year, month, planned_amount)
values (current_setting('app.variable_expense_id')::uuid, 2026, 12, 185.50);

with inserted_transaction as (
  insert into public.transactions (space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key)
  values (current_setting('app.user_a_space_id')::uuid, 'expense', 190.00, 'servicios', 'Pago real de luz', '2026-12-15', gen_random_uuid())
  returning id
)
insert into public.recurring_expense_payments (recurring_expense_id, year, month, transaction_id)
select current_setting('app.variable_expense_id')::uuid, 2026, 12, id
from inserted_transaction;

delete from public.recurring_expense_monthly_amounts
where recurring_expense_id = current_setting('app.variable_expense_id')::uuid
  and year = 2026 and month = 12;

do $$
begin
  if not exists (
    select 1 from public.recurring_expense_monthly_amounts
    where recurring_expense_id = current_setting('app.variable_expense_id')::uuid
      and year = 2026 and month = 12 and planned_amount = 185.50
  ) then raise exception 'DELETE eliminó un importe con pago vinculado'; end if;
end;
$$;

-- ON DELETE CASCADE sigue funcionando cuando se elimina legítimamente el padre.
with inserted_expense as (
  insert into public.recurring_expenses (space_id, name, planned_amount, due_day, amount_mode, starts_on)
  values (current_setting('app.user_a_space_id')::uuid, 'Variable eliminable', 80.00, 10, 'variable', '2026-11-01')
  returning id
)
select set_config('app.cascade_expense_id', id::text, true) from inserted_expense;

insert into public.recurring_expense_monthly_amounts (recurring_expense_id, year, month, planned_amount)
values (current_setting('app.cascade_expense_id')::uuid, 2026, 12, 75.00);

delete from public.recurring_expenses
where id = current_setting('app.cascade_expense_id')::uuid;

do $$
begin
  if exists (
    select 1 from public.recurring_expense_monthly_amounts
    where recurring_expense_id = current_setting('app.cascade_expense_id')::uuid
  ) then raise exception 'ON DELETE CASCADE dejó el importe mensual'; end if;
end;
$$;

-- Un usuario ajeno al espacio no puede eliminar la fila mensual.
with inserted_expense as (
  insert into public.recurring_expenses (space_id, name, planned_amount, due_day, amount_mode, starts_on)
  values (current_setting('app.user_a_space_id')::uuid, 'Privada', 60.00, 8, 'variable', '2026-11-01')
  returning id
)
select set_config('app.private_expense_id', id::text, true) from inserted_expense;

insert into public.recurring_expense_monthly_amounts (recurring_expense_id, year, month, planned_amount)
values (current_setting('app.private_expense_id')::uuid, 2026, 12, 55.00);

select set_config('request.jwt.claim.sub', 'USER_B_UUID', true);
delete from public.recurring_expense_monthly_amounts
where recurring_expense_id = current_setting('app.private_expense_id')::uuid
  and year = 2026 and month = 12;

select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
do $$
begin
  if not exists (
    select 1 from public.recurring_expense_monthly_amounts
    where recurring_expense_id = current_setting('app.private_expense_id')::uuid
      and year = 2026 and month = 12
  ) then raise exception 'Usuario ajeno eliminó el importe mensual'; end if;
end;
$$;

-- Prueba concurrente en dos sesiones:
-- A) BEGIN; DELETE del importe mensual; mantener la transacción abierta.
-- B) registrar el pago por record_recurring_expense_payments(...).
-- B debe esperar el FOR UPDATE de la obligación y continuar solo tras COMMIT A.
-- Invirtiendo el orden, DELETE espera a B y después ve el pago, por lo que RLS
-- o el trigger impiden eliminar la fila. No existe una ventana sin serializar.

rollback;
