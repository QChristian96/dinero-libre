-- Ejecutar con BEGIN; <migración 016 si aún no está aplicada>; este test; ROLLBACK;
-- Reemplazar TEST_USER_UUID por usuario existente con espacio personal de prueba.
-- Transacción reversible; no persistir datos ficticios.
select set_config('request.jwt.claim.sub','TEST_USER_UUID',true);
set local role authenticated;
select set_config('test.def_space',id::text,true)
from public.spaces where owner_id='TEST_USER_UUID' and kind='personal' limit 1;

with purchase as (
 insert into public.deferred_purchases(space_id,category_id,amount,description,occurred_on,due_on,idempotency_key)
 values(current_setting('test.def_space')::uuid,'compras',200,'Compra de prueba 016','2026-12-02','2027-01-15',gen_random_uuid())
 returning id
) select set_config('test.def_purchase',id::text,true) from purchase;

do $test$
begin
 if not exists(select 1 from public.deferred_purchases p where p.id=current_setting('test.def_purchase')::uuid) then
  raise exception 'Purchase not visible to space member';
 end if;
end $test$;

with first_payment as (
 select * from public.record_deferred_purchase_payment(
   current_setting('test.def_purchase')::uuid,5000,'2026-12-02',gen_random_uuid()
 )
) select set_config('test.def_payment_tx',transaction_id::text,true) from first_payment;

do $test$
begin
 if (select sum(amount) from public.deferred_purchase_payments
       where deferred_purchase_id=current_setting('test.def_purchase')::uuid)<>50 then
  raise exception 'Wrong partial payment';
 end if;
 if not exists(select 1 from public.transactions t where t.id=current_setting('test.def_payment_tx')::uuid and t.amount=50) then
  raise exception 'Cash transaction missing';
 end if;
end $test$;

-- No se puede modificar el abono porque distorsionaría el saldo.
do $test$
begin
 update public.transactions set amount=1 where id=current_setting('test.def_payment_tx')::uuid;
 raise exception 'Repayment was editable';
exception when check_violation then raise notice 'OK: payment transaction protected'; end $test$;

-- No permitir pagar por encima de lo pendiente.
do $test$
begin
 perform public.record_deferred_purchase_payment(
 current_setting('test.def_purchase')::uuid,16000,'2026-12-02',gen_random_uuid());
 raise exception 'Overpayment accepted';
exception when check_violation then raise notice 'OK: excess repayment rejected'; end $test$;

-- Completar la deuda restante.
select * from public.record_deferred_purchase_payment(
 current_setting('test.def_purchase')::uuid,15000,'2026-12-02',gen_random_uuid()
);

do $test$
declare paid numeric;
begin
 select sum(amount) into paid from public.deferred_purchase_payments
 where deferred_purchase_id=current_setting('test.def_purchase')::uuid;
 if paid<>200 then raise exception 'Debt not fully paid'; end if;
end $test$;

-- Un pago no se puede registrar dos veces con la misma clave.
select set_config('test.def_key',gen_random_uuid()::text,true);
-- Esta compra nueva sirve para verificar un reintento idéntico.
with purchase as (
 insert into public.deferred_purchases(space_id,category_id,amount,description,occurred_on,idempotency_key)
 values(current_setting('test.def_space')::uuid,'compras',20,'Retry 016','2026-12-02',gen_random_uuid())
 returning id
) select set_config('test.def_retry',id::text,true) from purchase;
select * from public.record_deferred_purchase_payment(
 current_setting('test.def_retry')::uuid,1000,'2026-12-02',current_setting('test.def_key')::uuid);
do $test$
declare was_reused boolean;
begin
 select reused into was_reused from public.record_deferred_purchase_payment(
 current_setting('test.def_retry')::uuid,1000,'2026-12-02',current_setting('test.def_key')::uuid);
 if was_reused is distinct from true then raise exception 'Idempotent retry failed'; end if;
end $test$;

-- No permitir pagos futuros que falsearían el dinero disponible.
do $test$
begin
 perform public.record_deferred_purchase_payment(
 current_setting('test.def_retry')::uuid,100,'2027-01-01',gen_random_uuid());
 raise exception 'Future repayment accepted';
exception when check_violation then raise notice 'OK: future repayment rejected'; end $test$;

-- No se permite una categoría de ingreso en compra.
do $test$
begin
 insert into public.deferred_purchases(space_id,category_id,amount,occurred_on,idempotency_key)
 values(current_setting('test.def_space')::uuid,'sueldo',10,'2026-12-02',gen_random_uuid());
 raise exception 'Income category accepted';
exception when check_violation then raise notice 'OK: incorrect category rejected'; end $test$;
-- El ejecutor debe terminar con ROLLBACK.
