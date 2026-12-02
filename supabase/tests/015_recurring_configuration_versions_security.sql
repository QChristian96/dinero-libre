-- Prueba 015. Requiere migración 015 aplicada a una base de pruebas, o ejecutar
-- BEGIN; <SQL de migración 015>; <cuerpo de prueba>; ROLLBACK; en ese orden.
-- Reemplazar USER_A_UUID con dueño de un espacio personal de prueba.
-- Nunca ejecutar con COMMIT; todos los registros ficticios se revierten.
select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
set local role authenticated;
select set_config('app.test_space_id', id::text, true)
from public.spaces
where owner_id='USER_A_UUID' and kind='personal'
limit 1;

with new_expense as (
  insert into public.recurring_expenses(space_id,name,planned_amount,due_day,amount_mode,starts_on)
  values(current_setting('app.test_space_id')::uuid,'Prueba versiones 015',90,15,'fixed',date '2026-11-01')
  returning id
)
select set_config('app.expense_id',id::text,true) from new_expense;

-- Desde noviembre se usan S/100; diciembre excepcional S/120.
insert into public.recurring_expense_configuration_versions
(recurring_expense_id,effective_month,scope,name,planned_amount,due_day)
values
(current_setting('app.expense_id')::uuid,date '2026-11-01','future','Internet',100,16),
(current_setting('app.expense_id')::uuid,date '2026-12-01','month','Internet diciembre',120,17);

-- La función auxiliar es privada: consultar su resultado solo con rol
-- administrativo, no conceder EXECUTE a los usuarios de la Data API.
reset role;
do $check$
declare expense_id uuid:=current_setting('app.expense_id')::uuid;
begin
  if public.effective_recurring_planned_amount(expense_id,2026,10::smallint,90::numeric) <> 90
    or public.effective_recurring_planned_amount(expense_id,2026,11::smallint,90::numeric) <> 100
    or public.effective_recurring_planned_amount(expense_id,2026,12::smallint,90::numeric) <> 120
    or public.effective_recurring_planned_amount(expense_id,2027,1::smallint,90::numeric) <> 100
  then raise exception 'Error de precedencia temporal de importe'; end if;
end $check$;
set local role authenticated;

-- Un pago de S/90 en diciembre debe ser rechazado porque diciembre tiene S/120.
do $$
begin
  perform public.record_recurring_expense_payments(
    jsonb_build_array(jsonb_build_object(
      'recurring_expense_id',current_setting('app.expense_id'),
      'amount_cents','9000',
      'category_id','servicios',
      'occurred_on','2026-12-17',
      'idempotency_key',gen_random_uuid()::text
    ))
  );
  raise exception 'Se permitió pagar importe base en vez de importe efectivo';
exception when check_violation then
  raise notice 'OK: importe fijo base denegado';
end $$;

-- Pago correcto y único en el mes excepcional.
select * from public.record_recurring_expense_payments(
  jsonb_build_array(jsonb_build_object(
    'recurring_expense_id',current_setting('app.expense_id'),
    'amount_cents','12000',
    'category_id','servicios',
    'occurred_on','2026-12-17',
    'idempotency_key',gen_random_uuid()::text
  ))
);

do $$
begin
  if not exists (
    select 1 from public.recurring_expense_payments
    where recurring_expense_id=current_setting('app.expense_id')::uuid
      and year=2026 and month=12
  ) then raise exception 'Pago no registrado'; end if;
end $$;

-- No puede reescribirse la excepción del mes pagado.
do $$
begin
  update public.recurring_expense_configuration_versions
  set planned_amount=140
  where recurring_expense_id=current_setting('app.expense_id')::uuid
    and effective_month=date '2026-12-01' and scope='month';
  raise exception 'Modificación de mes pagado permitida';
exception when check_violation then raise notice 'OK: período pagado protegido';
end $$;

-- Tampoco editar el importe base cuando tiene historial real.
do $$
begin
  update public.recurring_expenses set planned_amount=200
  where id=current_setting('app.expense_id')::uuid;
  raise exception 'Configuración base histórica modificada';
exception when check_violation then raise notice 'OK: configuración histórica protegida';
end $$;

-- Prueba de la misma compatibilidad con pago por tarjeta de crédito.
-- Requiere que el espacio de prueba no tenga una tarjeta creada previamente.
with created_card as (
  select * from public.create_credit_card(
    current_setting('app.test_space_id')::uuid,
    'Tarjeta ficticia de prueba 015',0::bigint,null::date,gen_random_uuid()
  )
)
select set_config('app.card_id',id::text,true) from created_card;

with created_expense as (
  insert into public.recurring_expenses(space_id,name,planned_amount,due_day,amount_mode,starts_on)
  values(current_setting('app.test_space_id')::uuid,'TC ficticia 015',50,15,'fixed',date '2026-11-01')
  returning id
)
select set_config('app.card_expense_id',id::text,true) from created_expense;

insert into public.recurring_expense_configuration_versions
(recurring_expense_id,effective_month,scope,name,planned_amount,due_day)
values (current_setting('app.card_expense_id')::uuid,date '2026-12-01','month','TC excepcional',75,16);

do $testcard$
begin
  perform public.record_credit_card_consumptions(
    current_setting('app.card_id')::uuid,
    jsonb_build_array(jsonb_build_object(
      'recurring_expense_id',current_setting('app.card_expense_id'),
      'amount_cents','5000',
      'category_id','servicios',
      'occurred_on','2026-12-16',
      'idempotency_key',gen_random_uuid()::text
    ))
  );
  raise exception 'Se permitió pago TC con importe fijo base en lugar del vigente';
exception when check_violation then raise notice 'OK: TC rechazó importe base';
end $testcard$;

select * from public.record_credit_card_consumptions(
  current_setting('app.card_id')::uuid,
  jsonb_build_array(jsonb_build_object(
    'recurring_expense_id',current_setting('app.card_expense_id'),
    'amount_cents','7500',
    'category_id','servicios',
    'occurred_on','2026-12-16',
    'idempotency_key',gen_random_uuid()::text
  ))
);

do $testcardpaid$
begin
  if not exists (
    select 1 from public.credit_card_recurring_expense_payments
    where recurring_expense_id=current_setting('app.card_expense_id')::uuid
      and year=2026 and month=12
  ) then raise exception 'Pago TC por importe efectivo no vinculado'; end if;
end $testcardpaid$;

-- Prueba de RLS: otro usuario no puede operar sobre el espacio ajeno.
-- Opcional: agregar un segundo UUID auténtico y verificar su bloqueo.

-- ATENCIÓN: ROLLBACK lo debe emitir el ejecutor que abrió BEGIN.
