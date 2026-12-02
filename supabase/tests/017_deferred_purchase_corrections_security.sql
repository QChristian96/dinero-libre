-- Ejecutar bajo BEGIN; [017 si no existe]; este script; ROLLBACK;
-- Reemplazar TEST_USER_UUID por un usuario con espacio personal.
select set_config('request.jwt.claim.sub','TEST_USER_UUID',true);
set local role authenticated;
select set_config('test.dp_space',id::text,true) from public.spaces
  where kind='personal' and owner_id='TEST_USER_UUID' limit 1;

with created as (
  insert into public.deferred_purchases
    (space_id,amount,category_id,description,occurred_on,idempotency_key)
    values(current_setting('test.dp_space')::uuid,200,'compras','Zapatos','2026-12-02',gen_random_uuid())
    returning id
)
select set_config('test.dp_purchase',id::text,true) from created;

select public.change_deferred_purchase(current_setting('test.dp_purchase')::uuid,
  'correct','Corregir importe y concepto',15000,'servicios','Internet','2026-12-02',null);

do $verify$
begin
 if not exists(select 1 from public.deferred_purchases
  where id=current_setting('test.dp_purchase')::uuid and amount=150 and category_id='servicios')
 then raise exception 'Correction did not persist'; end if;
 if (select count(*) from public.deferred_purchase_changes
  where deferred_purchase_id=current_setting('test.dp_purchase')::uuid and action='correct') <> 1
 then raise exception 'Correction audit missing'; end if;
end $verify$;

-- Pago real, aunque sea parcial, impide cambios financieros y anulaciones.
with created as (
 insert into public.deferred_purchases
  (space_id,amount,category_id,description,occurred_on,idempotency_key)
 values(current_setting('test.dp_space')::uuid,100,'compras','Con abono','2026-12-02',gen_random_uuid())
 returning id
)
select set_config('test.dp_paid',id::text,true) from created;

select * from public.record_deferred_purchase_payment(
 current_setting('test.dp_paid')::uuid,1000,'2026-12-02',gen_random_uuid()
);
do $verify$
begin
 perform public.change_deferred_purchase(current_setting('test.dp_paid')::uuid,
  'cancel','Duplicado con pago',null,null,null,null,null);
 raise exception 'Paid purchase was cancelled';
exception when check_violation then raise notice 'OK: paid purchase protected';
end $verify$;

select public.change_deferred_purchase(current_setting('test.dp_purchase')::uuid,
  'cancel','Compra duplicada por error',null,null,null,null,null);
do $verify$
begin
 if not exists(select 1 from public.deferred_purchases
  where id=current_setting('test.dp_purchase')::uuid and status='cancelled')
 then raise exception 'Cancellation did not persist'; end if;
 if (select count(*) from public.deferred_purchase_changes
  where deferred_purchase_id=current_setting('test.dp_purchase')::uuid) <> 2
 then raise exception 'Cancellation audit missing'; end if;
end $verify$;

-- Un usuario no puede manipular directamente los registros de auditoría.
do $verify$
begin
 insert into public.deferred_purchase_changes
   (deferred_purchase_id,action,before_data,after_data,changed_by,reason)
 values(current_setting('test.dp_purchase')::uuid,'cancel','{}','{}','TEST_USER_UUID','Forjado');
 raise exception 'Audit was writable by user';
exception when insufficient_privilege then raise notice 'OK: audit is read-only';
end $verify$;

do $verify$
begin
 perform public.change_deferred_purchase(current_setting('test.dp_purchase')::uuid,
  'correct','Cambio no permitido',12000,'compras','test','2026-12-02',null);
 raise exception 'Cancelled purchase was modified';
exception when check_violation then raise notice 'OK: cancelled purchase is final';
end $verify$;
-- El ejecutor agrega ROLLBACK para no conservar datos de prueba.
