-- Dinero Libre: saldo acumulado y conciliaciones trazables por espacio.
--
-- Esta migración es incremental y NO crea saldos iniciales, NO clasifica
-- automáticamente movimientos existentes y NO modifica importes históricos.
-- En particular, los S/ 14,194.34 ya registrados pueden provenir de una o más
-- transactions y siguen contabilizándose una sola vez. Su clasificación opcional
-- como apertura solo cambia el desglose informativo, nunca el saldo acumulado.

create table public.transaction_balance_roles (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete restrict,
  role text not null check (role = 'opening'),
  classified_by uuid not null references auth.users (id) on delete restrict,
  classified_at timestamptz not null default now(),
  revoked_by uuid references auth.users (id) on delete restrict,
  revoked_at timestamptz,
  check ((revoked_by is null and revoked_at is null) or (revoked_by is not null and revoked_at is not null))
);

create index transaction_balance_roles_active_space_role_idx
  on public.transaction_balance_roles (space_id, role)
  where revoked_at is null;
create unique index transaction_balance_roles_active_transaction_role_idx
  on public.transaction_balance_roles (transaction_id, role)
  where revoked_at is null;
create index transaction_balance_roles_space_history_idx
  on public.transaction_balance_roles (space_id, classified_at desc);

create table public.balance_reconciliations (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces (id) on delete cascade,
  effective_on date not null check (effective_on between date '2020-01-01' and date '2100-12-31'),
  calculated_balance_cents bigint not null check (calculated_balance_cents between -4000000000000000000 and 4000000000000000000),
  reported_balance_cents bigint not null check (reported_balance_cents between -4000000000000000000 and 4000000000000000000),
  adjustment_cents bigint not null check (
    adjustment_cents <> 0
    and adjustment_cents = reported_balance_cents - calculated_balance_cents
  ),
  reason text not null check (reason in ('cash_count', 'bank_statement', 'missing_movement', 'correction', 'other', 'reversal')),
  note text check (note is null or char_length(trim(note)) between 1 and 500),
  reversal_of uuid unique references public.balance_reconciliations (id) on delete restrict,
  created_by uuid not null references auth.users (id) on delete restrict,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by, idempotency_key),
  check ((reason = 'reversal') = (reversal_of is not null))
);

create index balance_reconciliations_space_effective_idx
  on public.balance_reconciliations (space_id, effective_on, created_at, id);

revoke all on table public.transaction_balance_roles, public.balance_reconciliations
  from public, anon, authenticated;
grant select on table public.transaction_balance_roles, public.balance_reconciliations
  to authenticated;

alter table public.transaction_balance_roles enable row level security;
alter table public.balance_reconciliations enable row level security;

create policy "Space members can read transaction balance roles"
  on public.transaction_balance_roles for select
  to authenticated
  using ((select public.is_space_member(space_id)));

create policy "Space members can read balance reconciliations"
  on public.balance_reconciliations for select
  to authenticated
  using ((select public.is_space_member(space_id)));

-- Todos los cambios que afectan el saldo toman el mismo bloqueo por espacio.
-- Así una conciliación no puede calcularse a la vez que otro miembro inserta,
-- edita o elimina una transaction del mismo espacio.
create or replace function public.lock_space_balance_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  target_space_id uuid;
begin
  target_space_id := case when tg_op = 'DELETE' then old.space_id else new.space_id end;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_space_id::text, 0));
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.lock_space_balance_change() from public, anon, authenticated;

create trigger before_lock_transaction_balance_change
  before insert or update or delete on public.transactions
  for each row execute procedure public.lock_space_balance_change();

-- Desglose acumulado al cierre de una fecha. Presupuestos, reservas de ahorro y
-- obligaciones no son movimientos contables y por eso no participan aquí.
create or replace function public.get_accumulated_balance(p_space_id uuid, p_through_date date)
returns table (
  opening_balance_cents bigint,
  ordinary_income_cents bigint,
  expense_cents bigint,
  reconciliation_adjustment_cents bigint,
  accumulated_balance_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  if p_through_date is null then
    raise exception 'A closing date is required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.space_members as membership
    where membership.space_id = p_space_id and membership.user_id = current_user_id
  ) then
    raise exception 'Not authorized for this space' using errcode = '42501';
  end if;

  return query
  with transaction_totals as (
    select
      coalesce(sum(transaction_record.amount) filter (
        where transaction_record.transaction_type = 'income' and opening_role.id is not null
      ), 0) as opening_amount,
      coalesce(sum(transaction_record.amount) filter (
        where transaction_record.transaction_type = 'income' and opening_role.id is null
      ), 0) as ordinary_income_amount,
      coalesce(sum(transaction_record.amount) filter (
        where transaction_record.transaction_type = 'expense'
      ), 0) as expense_amount
    from public.transactions as transaction_record
    left join public.transaction_balance_roles as opening_role
      on opening_role.transaction_id = transaction_record.id
     and opening_role.space_id = transaction_record.space_id
     and opening_role.role = 'opening'
     and opening_role.revoked_at is null
    where transaction_record.space_id = p_space_id
      and transaction_record.occurred_on <= p_through_date
  ), reconciliation_totals as (
    select coalesce(sum(reconciliation.adjustment_cents), 0)::bigint as adjustment_cents
    from public.balance_reconciliations as reconciliation
    where reconciliation.space_id = p_space_id
      and reconciliation.effective_on <= p_through_date
  ), cents as (
    select
      (transaction_totals.opening_amount * 100)::bigint as opening_cents,
      (transaction_totals.ordinary_income_amount * 100)::bigint as income_cents,
      (transaction_totals.expense_amount * 100)::bigint as spent_cents,
      reconciliation_totals.adjustment_cents as adjusted_cents
    from transaction_totals cross join reconciliation_totals
  )
  select
    cents.opening_cents,
    cents.income_cents,
    cents.spent_cents,
    cents.adjusted_cents,
    cents.opening_cents + cents.income_cents - cents.spent_cents + cents.adjusted_cents
  from cents;
end;
$$;

revoke all on function public.get_accumulated_balance(uuid, date) from public, anon, authenticated;

-- Clasifica un ingreso ya existente como fuente de apertura. No inserta otra
-- transaction ni altera su importe. Varias transactions pueden formar juntas
-- la apertura del espacio; cada una se contabiliza exactamente una vez.
create or replace function public.mark_transaction_as_opening(p_transaction_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  transaction_record public.transactions%rowtype;
  existing_role_id uuid;
  new_role_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  select transaction_item.* into transaction_record
  from public.transactions as transaction_item
  join public.space_members as membership
    on membership.space_id = transaction_item.space_id
   and membership.user_id = current_user_id
  where transaction_item.id = p_transaction_id
  for update of transaction_item;

  if not found then
    raise exception 'Transaction not found or not authorized' using errcode = '42501';
  end if;
  if transaction_record.transaction_type <> 'income' then
    raise exception 'Opening source must be an existing income transaction' using errcode = '23514';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(transaction_record.space_id::text, 0));
  select balance_role.id into existing_role_id
  from public.transaction_balance_roles as balance_role
  where balance_role.transaction_id = p_transaction_id
    and balance_role.role = 'opening'
    and balance_role.revoked_at is null;
  if existing_role_id is not null then return existing_role_id; end if;

  insert into public.transaction_balance_roles (space_id, transaction_id, role, classified_by)
  values (transaction_record.space_id, transaction_record.id, 'opening', current_user_id)
  returning id into new_role_id;
  return new_role_id;
end;
$$;

revoke all on function public.mark_transaction_as_opening(uuid) from public, anon, authenticated;

create or replace function public.revoke_transaction_opening(p_transaction_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  target_space_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  select balance_role.space_id into target_space_id
  from public.transaction_balance_roles as balance_role
  join public.space_members as membership
    on membership.space_id = balance_role.space_id
   and membership.user_id = current_user_id
  where balance_role.transaction_id = p_transaction_id
    and balance_role.role = 'opening'
    and balance_role.revoked_at is null
  for update of balance_role;
  if not found then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_space_id::text, 0));
  update public.transaction_balance_roles as balance_role
  set revoked_by = current_user_id, revoked_at = now()
  where balance_role.transaction_id = p_transaction_id
    and balance_role.role = 'opening'
    and balance_role.revoked_at is null;
  return found;
end;
$$;

revoke all on function public.revoke_transaction_opening(uuid) from public, anon, authenticated;

create or replace function public.record_balance_reconciliation(
  p_space_id uuid,
  p_effective_on date,
  p_reported_balance_cents bigint,
  p_reason text,
  p_note text,
  p_idempotency_key uuid
)
returns setof public.balance_reconciliations
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  normalized_note text := nullif(trim(coalesce(p_note, '')), '');
  existing_record public.balance_reconciliations%rowtype;
  inserted_record public.balance_reconciliations%rowtype;
  calculated_cents bigint;
  difference_cents bigint;
  difference_numeric numeric;
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.space_members as membership
    where membership.space_id = p_space_id and membership.user_id = current_user_id
  ) then
    raise exception 'Not authorized for this space' using errcode = '42501';
  end if;
  if p_effective_on is null or p_effective_on > current_date
    or p_effective_on < date '2020-01-01'
    or p_reported_balance_cents is null
    or p_reported_balance_cents not between -4000000000000000000 and 4000000000000000000
    or p_reason not in ('cash_count', 'bank_statement', 'missing_movement', 'correction', 'other')
    or p_idempotency_key is null
    or (normalized_note is not null and char_length(normalized_note) > 500) then
    raise exception 'Invalid reconciliation payload' using errcode = '22023';
  end if;

  -- La primera llave serializa reintentos concurrentes del mismo autor/clave,
  -- incluso si intentan usarla contra espacios diferentes. La segunda serializa
  -- todos los cambios financieros del espacio.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(current_user_id::text || ':' || p_idempotency_key::text, 1));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_space_id::text, 0));

  select reconciliation.* into existing_record
  from public.balance_reconciliations as reconciliation
  where reconciliation.created_by = current_user_id
    and reconciliation.idempotency_key = p_idempotency_key;
  if found then
    if existing_record.space_id <> p_space_id
      or existing_record.effective_on <> p_effective_on
      or existing_record.reported_balance_cents <> p_reported_balance_cents
      or existing_record.reason <> p_reason
      or existing_record.note is distinct from normalized_note
      or existing_record.reversal_of is not null then
      raise exception 'Idempotency key conflicts with an existing reconciliation' using errcode = '23505';
    end if;
    return next existing_record;
    return;
  end if;

  select balance.accumulated_balance_cents into calculated_cents
  from public.get_accumulated_balance(p_space_id, p_effective_on) as balance;
  difference_numeric := p_reported_balance_cents::numeric - calculated_cents::numeric;
  if difference_numeric not between -9223372036854775808::numeric and 9223372036854775807::numeric then
    raise exception 'Reconciliation difference is outside the supported range' using errcode = '22003';
  end if;
  difference_cents := difference_numeric::bigint;
  if difference_cents = 0 then
    raise exception 'The reported balance already matches the calculated balance' using errcode = '23514';
  end if;

  insert into public.balance_reconciliations (
    space_id, effective_on, calculated_balance_cents, reported_balance_cents,
    adjustment_cents, reason, note, created_by, idempotency_key
  ) values (
    p_space_id, p_effective_on, calculated_cents, p_reported_balance_cents,
    difference_cents, p_reason, normalized_note, current_user_id, p_idempotency_key
  ) returning * into inserted_record;
  return next inserted_record;
end;
$$;

revoke all on function public.record_balance_reconciliation(uuid, date, bigint, text, text, uuid) from public, anon, authenticated;

-- Revertir nunca borra: inserta en otra fecha un ajuste compensatorio enlazado.
create or replace function public.reverse_balance_reconciliation(
  p_reconciliation_id uuid,
  p_effective_on date,
  p_note text,
  p_idempotency_key uuid
)
returns setof public.balance_reconciliations
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  normalized_note text := nullif(trim(coalesce(p_note, '')), '');
  original_record public.balance_reconciliations%rowtype;
  existing_record public.balance_reconciliations%rowtype;
  inserted_record public.balance_reconciliations%rowtype;
  calculated_cents bigint;
  reversed_reported_numeric numeric;
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  select reconciliation.* into original_record
  from public.balance_reconciliations as reconciliation
  join public.space_members as membership
    on membership.space_id = reconciliation.space_id
   and membership.user_id = current_user_id
  where reconciliation.id = p_reconciliation_id;
  if not found then
    raise exception 'Reconciliation not found or not authorized' using errcode = '42501';
  end if;
  if original_record.reversal_of is not null then
    raise exception 'Reconciliation cannot be reversed' using errcode = '23514';
  end if;
  if p_effective_on is null or p_effective_on < original_record.effective_on
    or p_effective_on > current_date or p_idempotency_key is null
    or (normalized_note is not null and char_length(normalized_note) > 500) then
    raise exception 'Invalid reversal payload' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(current_user_id::text || ':' || p_idempotency_key::text, 1));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(original_record.space_id::text, 0));
  select reconciliation.* into existing_record
  from public.balance_reconciliations as reconciliation
  where reconciliation.created_by = current_user_id
    and reconciliation.idempotency_key = p_idempotency_key;
  if found then
    if existing_record.reversal_of is distinct from p_reconciliation_id
      or existing_record.effective_on <> p_effective_on
      or existing_record.note is distinct from normalized_note then
      raise exception 'Idempotency key conflicts with an existing reconciliation' using errcode = '23505';
    end if;
    return next existing_record;
    return;
  end if;
  if exists (
    select 1 from public.balance_reconciliations as reconciliation
    where reconciliation.reversal_of = p_reconciliation_id
  ) then
    raise exception 'Reconciliation was already reversed' using errcode = '23505';
  end if;

  select balance.accumulated_balance_cents into calculated_cents
  from public.get_accumulated_balance(original_record.space_id, p_effective_on) as balance;
  reversed_reported_numeric := calculated_cents::numeric - original_record.adjustment_cents::numeric;
  if reversed_reported_numeric not between -4000000000000000000::numeric and 4000000000000000000::numeric then
    raise exception 'Reversal balance is outside the supported range' using errcode = '22003';
  end if;
  insert into public.balance_reconciliations (
    space_id, effective_on, calculated_balance_cents, reported_balance_cents,
    adjustment_cents, reason, note, reversal_of, created_by, idempotency_key
  ) values (
    original_record.space_id, p_effective_on, calculated_cents,
    reversed_reported_numeric::bigint,
    -original_record.adjustment_cents, 'reversal', normalized_note,
    original_record.id, current_user_id, p_idempotency_key
  ) returning * into inserted_record;
  return next inserted_record;
end;
$$;

revoke all on function public.reverse_balance_reconciliation(uuid, date, text, uuid) from public, anon, authenticated;

grant execute on function public.get_accumulated_balance(uuid, date) to authenticated;
grant execute on function public.mark_transaction_as_opening(uuid) to authenticated;
grant execute on function public.revoke_transaction_opening(uuid) to authenticated;
grant execute on function public.record_balance_reconciliation(uuid, date, bigint, text, text, uuid) to authenticated;
grant execute on function public.reverse_balance_reconciliation(uuid, date, text, uuid) to authenticated;
