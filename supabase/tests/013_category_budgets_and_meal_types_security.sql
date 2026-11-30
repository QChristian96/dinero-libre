-- Pruebas manuales reversibles para 013_category_budgets_and_meal_types.sql.
-- Reemplace USER_A_UUID por un usuario de prueba. Ejecutar solo en una base
-- local/de prueba después de 012 y 013. Todo termina en ROLLBACK.

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
select set_config('app.space_id', id::text, true)
from public.spaces where owner_id = 'USER_A_UUID' and kind = 'personal';

insert into public.category_budgets (space_id, year, month, category_id, amount)
values (current_setting('app.space_id')::uuid, 2026, 11, 'alimentacion', 800.00);

do $$
begin
  if not exists (
    select 1 from public.category_budgets
    where space_id = current_setting('app.space_id')::uuid
      and year = 2026 and month = 11
      and category_id = 'alimentacion' and amount = 800.00
      and created_by = auth.uid()
  ) then raise exception 'Presupuesto por categoría o autoría incorrectos'; end if;
end;
$$;

insert into public.transactions (
  space_id, transaction_type, amount, category_id, meal_type,
  description, occurred_on, idempotency_key
) values (
  current_setting('app.space_id')::uuid, 'expense', 120.00,
  'alimentacion', 'home', 'Mercado', '2026-11-10', gen_random_uuid()
);

-- NULL es válido y conserva el estado desconocido de movimientos históricos.
insert into public.transactions (
  space_id, transaction_type, amount, category_id, meal_type,
  description, occurred_on, idempotency_key
) values (
  current_setting('app.space_id')::uuid, 'expense', 10.00,
  'alimentacion', null, 'Histórico sin tipo', '2026-11-09', gen_random_uuid()
);

do $$
begin
  begin
    insert into public.transactions (
      space_id, transaction_type, amount, category_id, meal_type,
      occurred_on, idempotency_key
    ) values (
      current_setting('app.space_id')::uuid, 'expense', 5.00,
      'transporte', 'prepared', '2026-11-10', gen_random_uuid()
    );
    raise exception 'Se permitió tipo de alimentación fuera de Alimentación';
  exception when check_violation then
    raise notice 'OK: tipo rechazado fuera de Alimentación';
  end;
end;
$$;

select set_config('app.card_key', gen_random_uuid()::text, true);
select set_config('app.card_id', id::text, true)
from public.create_credit_card(
  current_setting('app.space_id')::uuid, 'Tarjeta 013', 0, null,
  current_setting('app.card_key')::uuid
);
select set_config('app.consumption_key', gen_random_uuid()::text, true);

select * from public.record_credit_card_consumptions(
  current_setting('app.card_id')::uuid,
  jsonb_build_array(jsonb_build_object(
    'amount_cents', '6000',
    'category_id', 'alimentacion',
    'occurred_on', '2026-11-11',
    'idempotency_key', current_setting('app.consumption_key'),
    'description', 'Broaster'
  ))
);

select public.set_credit_card_consumption_meal_type(
  current_setting('app.consumption_key')::uuid, 'prepared'
);
-- Reintento idempotente.
select public.set_credit_card_consumption_meal_type(
  current_setting('app.consumption_key')::uuid, 'prepared'
);

do $$
begin
  if not exists (
    select 1 from public.credit_card_entries
    where idempotency_key = current_setting('app.consumption_key')::uuid
      and meal_type = 'prepared'
  ) then raise exception 'No se conservó el tipo de alimentación TC'; end if;
end;
$$;

rollback;
