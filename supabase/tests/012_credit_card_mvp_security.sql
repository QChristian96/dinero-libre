-- Pruebas manuales reversibles para 012_credit_card_mvp.sql.
-- Reemplace USER_A_UUID, USER_B_UUID, USER_C_UUID y SHARED_SPACE_UUID por
-- usuarios/espacio de prueba; A y B deben pertenecer al espacio compartido.
-- Ejecutar solo en base local/de prueba. Todo termina en ROLLBACK.

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
select set_config('app.personal_space_id', id::text, true)
from public.spaces where owner_id = 'USER_A_UUID' and kind = 'personal';
select set_config('app.shared_space_id', 'SHARED_SPACE_UUID', true);
select set_config('app.transactions_before', count(*)::text, true)
from public.transactions where space_id = current_setting('app.personal_space_id')::uuid;

select set_config('app.card_key', gen_random_uuid()::text, true);
select set_config('app.card_id', id::text, true)
from public.create_credit_card(
  current_setting('app.personal_space_id')::uuid, 'Visa principal', 0, null,
  current_setting('app.card_key')::uuid
);

-- Obligaciones que serán atendidas por consumos TC en el mismo lote.
with expense as (
  insert into public.recurring_expenses (space_id, name, planned_amount, due_day, amount_mode, starts_on)
  values (current_setting('app.personal_space_id')::uuid, 'Internet', 90.00, 10, 'fixed', '2026-11-01') returning id
) select set_config('app.internet_id', id::text, true) from expense;
with expense as (
  insert into public.recurring_expenses (space_id, name, planned_amount, due_day, amount_mode, starts_on)
  values (current_setting('app.personal_space_id')::uuid, 'Luz', 220.00, 12, 'variable', '2026-11-01') returning id
) select set_config('app.luz_id', id::text, true) from expense;
with expense as (
  insert into public.recurring_expenses (space_id, name, planned_amount, due_day, amount_mode, starts_on)
  values (current_setting('app.personal_space_id')::uuid, 'GPT Plus', 79.90, 14, 'fixed', '2026-11-01') returning id
) select set_config('app.gpt_id', id::text, true) from expense;

select set_config('app.internet_key', gen_random_uuid()::text, true);
select set_config('app.luz_key', gen_random_uuid()::text, true);
select set_config('app.gpt_key', gen_random_uuid()::text, true);
select set_config('app.salida_key', gen_random_uuid()::text, true);
select set_config('app.super_key', gen_random_uuid()::text, true);
select set_config('app.batch', jsonb_build_array(
  jsonb_build_object('amount_cents','9000','category_id','servicios','occurred_on','2026-11-10','idempotency_key',current_setting('app.internet_key'),'description','Internet','recurring_expense_id',current_setting('app.internet_id')),
  jsonb_build_object('amount_cents','18550','category_id','servicios','occurred_on','2026-11-12','idempotency_key',current_setting('app.luz_key'),'description','Luz','recurring_expense_id',current_setting('app.luz_id')),
  jsonb_build_object('amount_cents','7990','category_id','entretenimiento','occurred_on','2026-11-14','idempotency_key',current_setting('app.gpt_key'),'description','GPT Plus','recurring_expense_id',current_setting('app.gpt_id')),
  jsonb_build_object('amount_cents','18000','category_id','entretenimiento','occurred_on','2026-11-16','idempotency_key',current_setting('app.salida_key'),'description','Salida familiar'),
  jsonb_build_object('amount_cents','12000','category_id','alimentacion','occurred_on','2026-11-18','idempotency_key',current_setting('app.super_key'),'description','Supermercado')
)::text, true);

do $$
declare inserted_count integer; reused_count integer; debt bigint;
begin
  select count(*) into inserted_count
  from public.record_credit_card_consumptions(current_setting('app.card_id')::uuid, current_setting('app.batch')::jsonb)
  where not reused;
  if inserted_count <> 5 then raise exception 'El lote no registró cinco consumos'; end if;

  select count(*) into reused_count
  from public.record_credit_card_consumptions(current_setting('app.card_id')::uuid, current_setting('app.batch')::jsonb)
  where reused;
  if reused_count <> 5 then raise exception 'El reintento no fue idempotente'; end if;

  select pending_debt_cents into debt
  from public.get_credit_card_summary(current_setting('app.card_id')::uuid, '2026-11-30');
  if debt <> 65540 then raise exception 'Deuda esperada 65540, recibida %', debt; end if;
end;
$$;

-- Las obligaciones quedaron atendidas una vez y no se crearon transactions.
do $$
begin
  if (select count(*) from public.credit_card_recurring_expense_payments
      where recurring_expense_id in (
        current_setting('app.internet_id')::uuid,
        current_setting('app.luz_id')::uuid,
        current_setting('app.gpt_id')::uuid
      )) <> 3 then raise exception 'Vínculos de obligaciones incompletos'; end if;
  if (select count(*) from public.transactions where space_id = current_setting('app.personal_space_id')::uuid)
      <> current_setting('app.transactions_before')::bigint then
    raise exception 'Los consumos TC crearon salidas de efectivo';
  end if;
end;
$$;

-- El flujo histórico en efectivo tampoco puede volver a pagar una obligación TC.
do $$
declare transaction_id uuid;
begin
  begin
    insert into public.transactions (space_id, transaction_type, amount, category_id, description, occurred_on, idempotency_key)
    values (current_setting('app.personal_space_id')::uuid, 'expense', 90.00, 'servicios', 'Duplicado en efectivo', '2026-11-10', gen_random_uuid())
    returning id into transaction_id;
    insert into public.recurring_expense_payments (recurring_expense_id, year, month, transaction_id)
    values (current_setting('app.internet_id')::uuid, 2026, 11, transaction_id);
    raise exception 'Se permitió pagar dos veces la obligación';
  exception when unique_violation then raise notice 'OK: doble pago efectivo/TC rechazado';
  end;
end;
$$;

-- Pago parcial y rechazo de pago excesivo.
select set_config('app.cash_before_card_payments', accumulated_balance_cents::text, true)
from public.get_accumulated_balance(current_setting('app.personal_space_id')::uuid, '2026-12-31');
select set_config('app.partial_key', gen_random_uuid()::text, true);
select * from public.record_credit_card_payment(
  current_setting('app.card_id')::uuid, 40000, '2026-12-05', 'Pago parcial', current_setting('app.partial_key')::uuid
);
do $$
declare debt bigint; cash_balance bigint;
begin
  select pending_debt_cents into debt from public.get_credit_card_summary(current_setting('app.card_id')::uuid, '2026-12-31');
  if debt <> 25540 then raise exception 'Pago parcial dejó deuda incorrecta'; end if;
  select accumulated_balance_cents into cash_balance
  from public.get_accumulated_balance(current_setting('app.personal_space_id')::uuid, '2026-12-31');
  if cash_balance <> current_setting('app.cash_before_card_payments')::bigint - 40000 then
    raise exception 'Pago parcial no redujo correctamente el efectivo';
  end if;
  begin
    perform public.record_credit_card_payment(current_setting('app.card_id')::uuid, 25541, '2026-12-06', 'Excesivo', gen_random_uuid());
    raise exception 'Se permitió pago excesivo';
  exception when check_violation then raise notice 'OK: pago excesivo rechazado';
  end;
end;
$$;

-- Pago final en mes posterior. Reintento idéntico devuelve la misma entrada.
select set_config('app.final_key', gen_random_uuid()::text, true);
select * from public.record_credit_card_payment(
  current_setting('app.card_id')::uuid, 25540, '2026-12-10', 'Pago final', current_setting('app.final_key')::uuid
);
select * from public.record_credit_card_payment(
  current_setting('app.card_id')::uuid, 25540, '2026-12-10', 'Pago final', current_setting('app.final_key')::uuid
);

-- Usuario de otro espacio no puede leer ni operar la tarjeta.
select set_config('request.jwt.claim.sub', 'USER_C_UUID', true);
do $$
begin
  if exists (select 1 from public.credit_cards where id = current_setting('app.card_id')::uuid) then
    raise exception 'Usuario ajeno pudo leer la tarjeta';
  end if;
  begin
    perform public.record_credit_card_payment(current_setting('app.card_id')::uuid, 1, '2026-12-11', null, gen_random_uuid());
    raise exception 'Usuario ajeno pudo operar la tarjeta';
  exception when insufficient_privilege then raise notice 'OK: operación ajena rechazada';
  end;
end;
$$;

-- Dos miembros autorizados pueden consultar una tarjeta del espacio compartido.
select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
select set_config('app.shared_card_id', id::text, true)
from public.create_credit_card(current_setting('app.shared_space_id')::uuid, 'Compartida', 10000, '2026-11-01', gen_random_uuid());

-- Corrección compensatoria: S/ 180 registrados, S/ 18 correctos.
select set_config('app.shared_consumption_key', gen_random_uuid()::text, true);
select set_config('app.shared_consumption_id', entry_id::text, true)
from public.record_credit_card_consumptions(current_setting('app.shared_card_id')::uuid, jsonb_build_array(jsonb_build_object(
  'amount_cents','18000','category_id','alimentacion','occurred_on','2026-11-10',
  'idempotency_key',current_setting('app.shared_consumption_key'),'description','Compra corregible'
)));
select set_config('app.correction_key', gen_random_uuid()::text, true);
select * from public.correct_credit_card_consumption(
  current_setting('app.shared_consumption_id')::uuid, 1800, '2026-11-10',
  'Importe correcto S/ 18', current_setting('app.correction_key')::uuid
);
select * from public.correct_credit_card_consumption(
  current_setting('app.shared_consumption_id')::uuid, 1800, '2026-11-10',
  'Importe correcto S/ 18', current_setting('app.correction_key')::uuid
);
do $$
declare debt bigint; category_total numeric;
begin
  select pending_debt_cents into debt
  from public.get_credit_card_summary(current_setting('app.shared_card_id')::uuid, '2026-11-30');
  if debt <> 11800 then raise exception 'Corrección dejó deuda incorrecta'; end if;
  select sum(case when entry_type = 'consumption' then amount else correction_sign * amount end)
  into category_total
  from public.credit_card_entries
  where credit_card_id = current_setting('app.shared_card_id')::uuid
    and category_id = 'alimentacion' and entry_type in ('consumption','correction');
  if category_total <> 18.00 then raise exception 'Corrección dejó categoría incorrecta'; end if;
  begin
    perform public.correct_credit_card_consumption(
      current_setting('app.shared_consumption_id')::uuid, 1700, '2026-11-10', 'Otra corrección', gen_random_uuid()
    );
    raise exception 'Se permitió corregir dos veces el consumo';
  exception when unique_violation then raise notice 'OK: corrección duplicada rechazada';
  end;
end;
$$;
select set_config('request.jwt.claim.sub', 'USER_B_UUID', true);
do $$
begin
  if not exists (select 1 from public.credit_cards where id = current_setting('app.shared_card_id')::uuid) then
    raise exception 'Miembro autorizado no pudo consultar la tarjeta';
  end if;
end;
$$;

-- El libro es inmutable para clientes: correcciones no pueden romper saldos.
do $$
begin
  begin
    update public.credit_card_entries set amount = 1 where credit_card_id = current_setting('app.shared_card_id')::uuid;
    raise exception 'Se permitió editar el libro TC';
  exception when insufficient_privilege then raise notice 'OK: UPDATE directo rechazado';
  end;
  begin
    delete from public.credit_card_entries where credit_card_id = current_setting('app.shared_card_id')::uuid;
    raise exception 'Se permitió borrar el libro TC';
  exception when insufficient_privilege then raise notice 'OK: DELETE directo rechazado';
  end;
end;
$$;

-- Concurrencia manual: en dos sesiones, consumos y pagos sobre la misma tarjeta
-- deben esperar el FOR UPDATE. Los pagos de obligaciones también bloquean primero
-- recurring_expenses, igual que record_recurring_expense_payments, evitando doble vínculo.

rollback;
