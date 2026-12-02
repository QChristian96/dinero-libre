-- Dinero Libre: corregir/anular compras sin abonos y conservar auditoría.
-- No eliminar compras ni pagos; una compra anulada deja de sumar gasto/deuda.
-- Cuando haya abonos, bloquear en lugar de modificar el dinero ya registrado.

alter table public.deferred_purchases
  add column status text not null default 'active' check (status in ('active','cancelled')),
  add column updated_at timestamptz not null default now();

create table public.deferred_purchase_changes (
  id uuid primary key default gen_random_uuid(),
  deferred_purchase_id uuid not null references public.deferred_purchases(id) on delete restrict,
  action text not null check (action in ('correct','cancel')),
  before_data jsonb not null,
  after_data jsonb not null,
  changed_by uuid not null references auth.users(id) on delete restrict,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  changed_at timestamptz not null default now()
);

create index deferred_purchase_changes_purchase_idx
  on public.deferred_purchase_changes(deferred_purchase_id,changed_at,id);

revoke all on table public.deferred_purchase_changes from public,anon,authenticated;
grant select on public.deferred_purchase_changes to authenticated;
alter table public.deferred_purchase_changes enable row level security;
create policy deferred_purchase_changes_read on public.deferred_purchase_changes
  for select to authenticated using (
    exists(select 1 from public.deferred_purchases p
      where p.id=deferred_purchase_id and public.is_space_member(p.space_id))
  );

-- Solo la RPC puede cambiar datos financieros: sin UPDATE directo por API.
-- El trigger impide alterar una compra que alguien haya abonado,
-- incluso si un cliente ajeno intenta escribir por otra ruta.
create or replace function public.guard_deferred_purchase_update()
returns trigger language plpgsql set search_path=''
as $$
begin
  if new.id is distinct from old.id
    or new.space_id is distinct from old.space_id
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
    or new.idempotency_key is distinct from old.idempotency_key
  then
    raise exception 'Purchase identity is immutable' using errcode='42501';
  end if;
  if old.status='cancelled' then
    raise exception 'Cancelled purchases cannot be changed' using errcode='23514';
  end if;
  if exists(select 1 from public.deferred_purchase_payments pay
    where pay.deferred_purchase_id=old.id) then
    raise exception 'Purchase has repayments; correction requires repayment reversal'
      using errcode='23514';
  end if;
  if new.status='active' and (new.amount,new.category_id,new.description,new.occurred_on,new.due_on)
      is not distinct from (old.amount,old.category_id,old.description,old.occurred_on,old.due_on) then
    raise exception 'No change provided' using errcode='23514';
  end if;
  if new.occurred_on > (now() at time zone 'America/Lima')::date then
    raise exception 'Purchase date cannot be in the future' using errcode='23514';
  end if;
  if not exists(select 1 from public.categories c
    where c.id=new.category_id and c.transaction_type='expense') then
    raise exception 'Category must be an expense category' using errcode='23514';
  end if;
  new.updated_at:=now();
  return new;
end $$;
revoke all on function public.guard_deferred_purchase_update() from public,anon,authenticated;
create trigger guard_deferred_purchase_change before update on public.deferred_purchases
  for each row execute function public.guard_deferred_purchase_update();

-- La auditoría es insertada solamente por una RPC privilegiada; sin CRUD público.
create or replace function public.change_deferred_purchase(
  p_purchase_id uuid, p_action text, p_reason text,
  p_amount_cents bigint default null, p_category_id text default null,
  p_description text default null, p_occurred_on date default null,
  p_due_on date default null
)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
  actor uuid := auth.uid();
  purchase public.deferred_purchases%rowtype;
  before_data jsonb;
  after_data jsonb;
begin
  if actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_purchase_id is null or p_action not in ('correct','cancel')
    or p_action is null or p_reason is null
    or char_length(btrim(p_reason)) not between 3 and 500 then
    raise exception 'Invalid correction request' using errcode='22023';
  end if;
  select * into purchase from public.deferred_purchases
    where id=p_purchase_id for update;
  if not found or not exists(select 1 from public.space_members m
    where m.space_id=purchase.space_id and m.user_id=actor) then
    raise exception 'Not authorized for this purchase' using errcode='42501';
  end if;
  if purchase.status='cancelled' then
    raise exception 'Purchase already cancelled' using errcode='23514';
  end if;
  if exists(select 1 from public.deferred_purchase_payments pay
    where pay.deferred_purchase_id=purchase.id) then
    raise exception 'Purchase has repayments; correction requires repayment reversal'
      using errcode='23514';
  end if;
  before_data:=jsonb_build_object(
    'amount',purchase.amount,'category_id',purchase.category_id,
    'description',purchase.description,'occurred_on',purchase.occurred_on,
    'due_on',purchase.due_on,'status',purchase.status
  );
  if p_action='cancel' then
    update public.deferred_purchases set status='cancelled' where id=purchase.id
      returning * into purchase;
  else
    if p_amount_cents is null or p_amount_cents<1 or p_amount_cents>99999999999999
      or p_category_id is null or p_occurred_on is null
      or p_occurred_on not between date '2020-01-01' and (now() at time zone 'America/Lima')::date
      or (p_due_on is not null and (p_due_on<p_occurred_on or p_due_on>date '2100-12-31'))
      or p_description is not null and char_length(btrim(p_description))>500
    then raise exception 'Invalid purchase correction' using errcode='22023'; end if;
    update public.deferred_purchases
      set amount=p_amount_cents::numeric/100,category_id=p_category_id,
          description=nullif(btrim(p_description),''),occurred_on=p_occurred_on,
          due_on=p_due_on
      where id=purchase.id returning * into purchase;
  end if;
  after_data:=jsonb_build_object(
    'amount',purchase.amount,'category_id',purchase.category_id,
    'description',purchase.description,'occurred_on',purchase.occurred_on,
    'due_on',purchase.due_on,'status',purchase.status
  );
  insert into public.deferred_purchase_changes
    (deferred_purchase_id,action,before_data,after_data,changed_by,reason)
    values(p_purchase_id,p_action,before_data,after_data,actor,btrim(p_reason));
  return p_purchase_id;
end $$;
revoke all on function public.change_deferred_purchase(uuid,text,text,bigint,text,text,date,date)
  from public,anon,authenticated;
grant execute on function public.change_deferred_purchase(uuid,text,text,bigint,text,text,date,date)
  to authenticated;

-- La compra ya anulada no puede volver a recibir pagos.
create or replace function public.block_cancelled_deferred_payment()
returns trigger language plpgsql set search_path=''
as $$
begin
  if exists(select 1 from public.deferred_purchases p
    where p.id=new.deferred_purchase_id and p.status='cancelled') then
    raise exception 'Cannot pay cancelled purchase' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function public.block_cancelled_deferred_payment() from public,anon,authenticated;
create trigger block_cancelled_deferred_payment
  before insert on public.deferred_purchase_payments
  for each row execute function public.block_cancelled_deferred_payment();
