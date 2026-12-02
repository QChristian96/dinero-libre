-- Dinero Libre 2.0: "Lo pagaré después" sin configurar tarjeta bancaria.
-- NUEVO Y DESACTIVADO: no habilitar UI antes de validar el flujo completo.
-- Compra = gasto estadístico y deuda; pago = salida de efectivo, NO nuevo gasto.
-- No altera los movimientos, obligaciones ni tarjetas existentes.

create table public.deferred_purchases (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  category_id text not null references public.categories(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  description text check (description is null or char_length(trim(description)) <= 500),
  occurred_on date not null check (occurred_on between date '2020-01-01' and date '2100-12-31'),
  due_on date check (due_on is null or due_on between occurred_on and date '2100-12-31'),
  created_by uuid not null references auth.users(id) on delete restrict,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  unique(created_by,idempotency_key)
);
create index deferred_purchases_space_date_idx on public.deferred_purchases(space_id,occurred_on desc);

create table public.deferred_purchase_payments (
  id uuid primary key default gen_random_uuid(),
  deferred_purchase_id uuid not null references public.deferred_purchases(id) on delete restrict,
  transaction_id uuid not null unique references public.transactions(id) on delete restrict,
  amount numeric(14,2) not null check(amount > 0),
  occurred_on date not null,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index deferred_payment_purchase_idx on public.deferred_purchase_payments(deferred_purchase_id,occurred_on);

revoke all on public.deferred_purchases,public.deferred_purchase_payments from public,anon,authenticated;
grant select,insert on public.deferred_purchases to authenticated;
grant select on public.deferred_purchase_payments to authenticated;
alter table public.deferred_purchases enable row level security;
alter table public.deferred_purchase_payments enable row level security;

create policy deferred_purchase_read on public.deferred_purchases
 for select to authenticated using (public.is_space_member(space_id));
create policy deferred_purchase_create on public.deferred_purchases
 for insert to authenticated with check (public.is_space_member(space_id) and created_by=auth.uid());
create policy deferred_payment_read on public.deferred_purchase_payments
 for select to authenticated using (
  exists(select 1 from public.deferred_purchases p
   where p.id=deferred_purchase_id and public.is_space_member(p.space_id))
 );

create or replace function public.prepare_deferred_purchase()
returns trigger language plpgsql set search_path=''
as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if new.occurred_on > (now() at time zone 'America/Lima')::date then
  raise exception 'Purchase date cannot be in the future' using errcode='23514';
 end if;
 new.created_by:=auth.uid();
 new.created_at:=now();
 if not exists(select 1 from public.categories c where c.id=new.category_id and c.transaction_type='expense') then
  raise exception 'Category must be an expense category' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.prepare_deferred_purchase() from public,anon,authenticated;
create trigger prepare_deferred_purchase_insert before insert on public.deferred_purchases
 for each row execute function public.prepare_deferred_purchase();

-- Evitar reescribir/eliminar transacciones de un abono y corromper la deuda.
create or replace function public.protect_deferred_payment_transaction()
returns trigger language plpgsql set search_path=''
as $$
begin
 if exists(select 1 from public.deferred_purchase_payments p where p.transaction_id=old.id) then
  raise exception 'Deferred repayment transactions cannot be edited or deleted' using errcode='23514';
 end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
revoke all on function public.protect_deferred_payment_transaction() from public,anon,authenticated;
create trigger protect_deferred_payment_transaction
 before update or delete on public.transactions
 for each row execute function public.protect_deferred_payment_transaction();

-- Una sola transacción: bloquear la compra, validar saldo, insertar movimiento
-- de efectivo y vincularlo. La UI debe excluir el movimiento de los gastos
-- estadísticos por su vínculo, pero la conciliación acumulada SÍ lo descuenta.
create or replace function public.record_deferred_purchase_payment(
 p_purchase_id uuid,p_amount_cents bigint,p_occurred_on date,p_idempotency_key uuid
) returns table(transaction_id uuid,payment_id uuid,reused boolean)
language plpgsql security definer set search_path=''
as $$
declare
 actor uuid:=auth.uid();
 purchase public.deferred_purchases%rowtype;
 existing_transaction public.transactions%rowtype;
 existing_payment public.deferred_purchase_payments%rowtype;
 paid numeric(14,2);
 requested numeric(14,2);
 new_transaction uuid;
 new_payment uuid;
begin
 if actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_purchase_id is null or p_idempotency_key is null or p_amount_cents is null
   or p_amount_cents<1 or p_amount_cents>99999999999999
   or p_occurred_on is null or p_occurred_on not between date '2020-01-01' and date '2100-12-31'
 then raise exception 'Invalid deferred payment' using errcode='22023'; end if;
 requested:=p_amount_cents::numeric/100;

 select p.* into purchase from public.deferred_purchases p
 where p.id=p_purchase_id for update;
 if not found or not exists(select 1 from public.space_members m where m.space_id=purchase.space_id and m.user_id=actor) then
  raise exception 'Not authorized for this purchase' using errcode='42501';
 end if;
 if p_occurred_on>(now() at time zone 'America/Lima')::date then
  raise exception 'Payment date cannot be in the future' using errcode='23514';
 end if;
 if p_occurred_on<purchase.occurred_on then
  raise exception 'Payment date cannot precede purchase date' using errcode='23514';
 end if;

 select t.* into existing_transaction from public.transactions t
 where t.created_by=actor and t.idempotency_key=p_idempotency_key for update;
 if found then
  select pay.* into existing_payment from public.deferred_purchase_payments pay
  where pay.transaction_id=existing_transaction.id;
  if existing_payment.id is null or existing_payment.deferred_purchase_id<>p_purchase_id
    or existing_payment.amount<>requested or existing_payment.occurred_on<>p_occurred_on
    or existing_transaction.space_id<>purchase.space_id
    or existing_transaction.transaction_type<>'expense'
    or existing_transaction.amount<>requested
    or existing_transaction.occurred_on<>p_occurred_on then
   raise exception 'Idempotency key conflicts with another movement' using errcode='23505';
  end if;
  transaction_id:=existing_transaction.id;payment_id:=existing_payment.id;reused:=true;
  return next;return;
 end if;

 select coalesce(sum(dp.amount),0) into paid from public.deferred_purchase_payments dp
 where dp.deferred_purchase_id=p_purchase_id;
 if paid+requested>purchase.amount then
  raise exception 'Payment exceeds remaining debt' using errcode='23514';
 end if;

 insert into public.transactions(space_id,transaction_type,amount,category_id,description,occurred_on,idempotency_key)
 values(purchase.space_id,'expense',requested,'otros_gastos',
        'Abono a compra pendiente',p_occurred_on,p_idempotency_key)
 returning id into new_transaction;
 insert into public.deferred_purchase_payments(deferred_purchase_id,transaction_id,amount,occurred_on,created_by)
 values(p_purchase_id,new_transaction,requested,p_occurred_on,actor) returning id into new_payment;
 transaction_id:=new_transaction;payment_id:=new_payment;reused:=false;
 return next;
end $$;
revoke all on function public.record_deferred_purchase_payment(uuid,bigint,date,uuid) from public,anon,authenticated;
grant execute on function public.record_deferred_purchase_payment(uuid,bigint,date,uuid) to authenticated;
