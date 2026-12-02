-- Pruebas manuales para 009_accumulated_balance_reconciliation.sql.
-- Ejecute como postgres tras reemplazar USER_A_UUID y USER_B_UUID.
-- Todo se crea en un espacio aislado y termina en ROLLBACK.

begin;

select public.bootstrap_existing_users();
set local role authenticated;
select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
select set_config('app.balance_space_id', public.create_shared_space('Prueba saldo acumulado')::text, true);

-- La apertura puede estar formada por varias transactions existentes:
-- (100 + 40 de apertura) + 20 ordinarios - 30 de gasto = 130.
with inserted as (
  insert into public.transactions (
    space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key
  ) values (
    current_setting('app.balance_space_id')::uuid, 'income', 100.00,
    'otros_ingresos', 'Saldo existente al iniciar', '2026-01-01', gen_random_uuid()
  ) returning id
)
select set_config('app.opening_transaction_id', id::text, true) from inserted;

with inserted as (
  insert into public.transactions (
    space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key
  ) values (
    current_setting('app.balance_space_id')::uuid, 'income', 40.00,
    'otros_ingresos', 'Segunda parte del saldo existente', '2026-01-01', gen_random_uuid()
  ) returning id
)
select set_config('app.second_opening_transaction_id', id::text, true) from inserted;

insert into public.transactions (
  space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key
) values
  (current_setting('app.balance_space_id')::uuid, 'income', 20.00, 'otros_ingresos', 'Ingreso ordinario', '2026-01-10', gen_random_uuid()),
  (current_setting('app.balance_space_id')::uuid, 'expense', 30.00, 'otros_gastos', 'Gasto ordinario', '2026-01-20', gen_random_uuid());

select public.mark_transaction_as_opening(current_setting('app.opening_transaction_id')::uuid);
select public.mark_transaction_as_opening(current_setting('app.second_opening_transaction_id')::uuid);
select public.mark_transaction_as_opening(current_setting('app.opening_transaction_id')::uuid);

do $$
declare balance_record record;
        active_openings bigint;
begin
  select count(*) into active_openings
  from public.transaction_balance_roles as balance_role
  where balance_role.space_id = current_setting('app.balance_space_id')::uuid
    and balance_role.role = 'opening'
    and balance_role.revoked_at is null;
  if active_openings <> 2 then raise exception 'Clasificación de apertura se duplicó o descartó una fuente'; end if;

  select * into balance_record
  from public.get_accumulated_balance(current_setting('app.balance_space_id')::uuid, '2026-01-31');
  if balance_record.opening_balance_cents <> 14000
    or balance_record.ordinary_income_cents <> 2000
    or balance_record.expense_cents <> 3000
    or balance_record.reconciliation_adjustment_cents <> 0
    or balance_record.accumulated_balance_cents <> 13000 then
    raise exception 'Desglose inicial incorrecto: %', row_to_json(balance_record);
  end if;

  -- Febrero vacío conserva exactamente el cierre de enero.
  select * into balance_record
  from public.get_accumulated_balance(current_setting('app.balance_space_id')::uuid, '2026-02-28');
  if balance_record.accumulated_balance_cents <> 13000 then
    raise exception 'Mes vacío reinició o alteró el saldo';
  end if;
end;
$$;

-- Presupuesto y ahorro no participan en el saldo contable.
insert into public.budgets (space_id, year, month, amount)
values (current_setting('app.balance_space_id')::uuid, 2026, 1, 1.00);
insert into public.monthly_savings (space_id, year, month, amount)
values (current_setting('app.balance_space_id')::uuid, 2026, 1, 2.00);

do $$
declare closing_cents bigint;
begin
  select balance.accumulated_balance_cents into closing_cents
  from public.get_accumulated_balance(current_setting('app.balance_space_id')::uuid, '2026-01-31') as balance;
  if closing_cents <> 13000 then raise exception 'Presupuesto o ahorro alteró el saldo contable'; end if;
end;
$$;

-- Un gasto posterior lleva el saldo a negativo: 130 - 150 = -20.
insert into public.transactions (
  space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key
) values (
  current_setting('app.balance_space_id')::uuid, 'expense', 150.00,
  'otros_gastos', 'Gasto que deja saldo negativo', '2026-03-01', gen_random_uuid()
);

select set_config('app.reconciliation_key', gen_random_uuid()::text, true);
with reconciliation as (
  select * from public.record_balance_reconciliation(
    current_setting('app.balance_space_id')::uuid,
    '2026-03-31', 5000, 'cash_count', 'Conteo real',
    current_setting('app.reconciliation_key')::uuid
  )
)
select set_config('app.reconciliation_id', id::text, true) from reconciliation;

do $$
declare reconciliation_record public.balance_reconciliations%rowtype;
        closing_cents bigint;
begin
  select * into reconciliation_record
  from public.balance_reconciliations
  where id = current_setting('app.reconciliation_id')::uuid;
  if reconciliation_record.calculated_balance_cents <> -2000
    or reconciliation_record.reported_balance_cents <> 5000
    or reconciliation_record.adjustment_cents <> 7000 then
    raise exception 'Diferencia de conciliación incorrecta';
  end if;
  select balance.accumulated_balance_cents into closing_cents
  from public.get_accumulated_balance(current_setting('app.balance_space_id')::uuid, '2026-03-31') as balance;
  if closing_cents <> 5000 then raise exception 'Conciliación no ajustó al saldo informado'; end if;
end;
$$;

-- Mismo payload y clave devuelve el mismo registro sin duplicarlo.
select * from public.record_balance_reconciliation(
  current_setting('app.balance_space_id')::uuid,
  '2026-03-31', 5000, 'cash_count', 'Conteo real',
  current_setting('app.reconciliation_key')::uuid
);

do $$
declare reconciliation_count bigint;
begin
  select count(*) into reconciliation_count
  from public.balance_reconciliations
  where created_by = 'USER_A_UUID'
    and idempotency_key = current_setting('app.reconciliation_key')::uuid;
  if reconciliation_count <> 1 then raise exception 'La conciliación idempotente se duplicó'; end if;
end;
$$;

do $$
begin
  perform public.record_balance_reconciliation(
    current_setting('app.balance_space_id')::uuid,
    '2026-03-31', 5100, 'cash_count', 'Conteo distinto',
    current_setting('app.reconciliation_key')::uuid
  );
  raise exception 'La misma clave idempotente aceptó otro payload';
exception when unique_violation then
  raise notice 'OK: conflicto idempotente rechazado';
end;
$$;

-- Un movimiento histórico agregado o editado después afecta todos los cierres
-- posteriores; el ajuste original no se reescribe retroactivamente.
insert into public.transactions (
  space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key
) values (
  current_setting('app.balance_space_id')::uuid, 'income', 10.00,
  'otros_ingresos', 'Ingreso histórico agregado después', '2026-02-10', gen_random_uuid()
);

update public.transactions
set amount = 25.00
where space_id = current_setting('app.balance_space_id')::uuid
  and description = 'Ingreso ordinario';

do $$
declare closing_cents bigint;
begin
  select balance.accumulated_balance_cents into closing_cents
  from public.get_accumulated_balance(current_setting('app.balance_space_id')::uuid, '2026-03-31') as balance;
  if closing_cents <> 6500 then raise exception 'Movimiento histórico no actualizó el cierre posterior'; end if;
end;
$$;

-- Una obligación pagada se descuenta solo por su transaction real vinculada.
with inserted_expense as (
  insert into public.recurring_expenses (space_id, name, planned_amount, due_day, amount_mode, starts_on)
  values (current_setting('app.balance_space_id')::uuid, 'Obligación pagada', 7.00, 15, 'fixed', date '2026-04-01')
  returning id
)
select set_config('app.paid_expense_id', id::text, true) from inserted_expense;

with inserted_transaction as (
  insert into public.transactions (
    space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key
  ) values (
    current_setting('app.balance_space_id')::uuid, 'expense', 7.00,
    'otros_gastos', 'Pago vinculado', '2026-04-15', gen_random_uuid()
  ) returning id
)
select set_config('app.paid_transaction_id', id::text, true) from inserted_transaction;

insert into public.recurring_expense_payments (recurring_expense_id, year, month, transaction_id)
values (
  current_setting('app.paid_expense_id')::uuid,
  2026,
  4,
  current_setting('app.paid_transaction_id')::uuid
);

do $$
declare closing_cents bigint;
        linked_count bigint;
begin
  select balance.accumulated_balance_cents into closing_cents
  from public.get_accumulated_balance(current_setting('app.balance_space_id')::uuid, '2026-04-30') as balance;
  if closing_cents <> 5800 then raise exception 'Pago vinculado se descontó más de una vez'; end if;
  select count(*) into linked_count
  from public.recurring_expense_payments as payment
  where payment.year = 2026 and payment.month = 4;
  if linked_count <> 1 then raise exception 'Pago de prueba no quedó vinculado'; end if;
end;
$$;

-- Una conciliación ordinaria también puede producir un ajuste negativo.
select set_config('app.negative_reconciliation_key', gen_random_uuid()::text, true);
do $$
declare reconciliation_record public.balance_reconciliations%rowtype;
begin
  select * into reconciliation_record
  from public.record_balance_reconciliation(
    current_setting('app.balance_space_id')::uuid,
    '2026-04-30', 5000, 'correction', 'Saldo real menor al calculado',
    current_setting('app.negative_reconciliation_key')::uuid
  );
  if reconciliation_record.calculated_balance_cents <> 5800
    or reconciliation_record.reported_balance_cents <> 5000
    or reconciliation_record.adjustment_cents <> -800 then
    raise exception 'Conciliación negativa incorrecta';
  end if;
end;
$$;

-- Revertir conserva el original e inserta un ajuste compensatorio.
select set_config('app.reversal_key', gen_random_uuid()::text, true);
select * from public.reverse_balance_reconciliation(
  current_setting('app.reconciliation_id')::uuid,
  '2026-05-01', 'Corrección de conciliación',
  current_setting('app.reversal_key')::uuid
);

-- El mismo reintento devuelve la reversión existente, sin duplicarla.
select * from public.reverse_balance_reconciliation(
  current_setting('app.reconciliation_id')::uuid,
  '2026-05-01', 'Corrección de conciliación',
  current_setting('app.reversal_key')::uuid
);

do $$
begin
  perform public.reverse_balance_reconciliation(
    current_setting('app.reconciliation_id')::uuid,
    '2026-05-01', 'Segundo intento independiente', gen_random_uuid()
  );
  raise exception 'La conciliación permitió una segunda reversión';
exception when unique_violation then
  raise notice 'OK: segunda reversión rechazada';
end;
$$;

do $$
declare closing_cents bigint;
        original_count bigint;
        reversal_count bigint;
begin
  select balance.accumulated_balance_cents into closing_cents
  from public.get_accumulated_balance(current_setting('app.balance_space_id')::uuid, '2026-05-31') as balance;
  if closing_cents <> -2000 then raise exception 'Reversión no compensó el ajuste original'; end if;
  select count(*) into original_count from public.balance_reconciliations
  where id = current_setting('app.reconciliation_id')::uuid;
  select count(*) into reversal_count from public.balance_reconciliations
  where reversal_of = current_setting('app.reconciliation_id')::uuid;
  if original_count <> 1 or reversal_count <> 1 then
    raise exception 'La reversión borró el original o no dejó trazabilidad';
  end if;
end;
$$;

-- Un usuario ajeno no puede consultar el saldo del espacio.
select set_config('request.jwt.claim.sub', 'USER_B_UUID', true);
do $$
begin
  perform public.get_accumulated_balance(current_setting('app.balance_space_id')::uuid, '2026-05-31');
  raise exception 'Usuario ajeno pudo consultar el saldo';
exception when insufficient_privilege then
  raise notice 'OK: saldo protegido por membresía';
end;
$$;

do $$
begin
  perform public.record_balance_reconciliation(
    current_setting('app.balance_space_id')::uuid,
    '2026-05-31', 0, 'other', 'Intento ajeno', gen_random_uuid()
  );
  raise exception 'Usuario ajeno pudo conciliar el saldo';
exception when insufficient_privilege then
  raise notice 'OK: conciliación ajena denegada';
end;
$$;

do $$
begin
  perform public.mark_transaction_as_opening(current_setting('app.opening_transaction_id')::uuid);
  raise exception 'Usuario ajeno pudo clasificar la apertura';
exception when insufficient_privilege then
  raise notice 'OK: clasificación ajena denegada';
end;
$$;

do $$
begin
  insert into public.balance_reconciliations (
    space_id, effective_on, calculated_balance_cents, reported_balance_cents,
    adjustment_cents, reason, created_by, idempotency_key
  ) values (
    current_setting('app.balance_space_id')::uuid, '2026-05-31', 0, 1,
    1, 'other', 'USER_B_UUID', gen_random_uuid()
  );
  raise exception 'Cliente pudo insertar una conciliación directamente';
exception when insufficient_privilege then
  raise notice 'OK: escritura directa de conciliación denegada';
end;
$$;

do $$
declare visible_count bigint;
begin
  select count(*) into visible_count from public.balance_reconciliations
  where space_id = current_setting('app.balance_space_id')::uuid;
  if visible_count <> 0 then raise exception 'RLS expuso conciliaciones de otro espacio'; end if;
end;
$$;

rollback;
