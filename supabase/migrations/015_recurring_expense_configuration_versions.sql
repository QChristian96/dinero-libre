-- Dinero Libre 2.0: configuración de una obligación con vigencia temporal.
-- PREPARADA / NO APLICADA. Requiere 005, 010, 012 y 014.
-- name, planned_amount y due_day originales permanecen como configuración base.
-- Una excepción de un mes prevalece sobre la versión "desde este mes" más reciente.
-- NO cambia gastos ni pagos reales; RLS respeta la membresía de espacio.
create table public.recurring_expense_configuration_versions (
  id uuid primary key default gen_random_uuid(),
  recurring_expense_id uuid not null references public.recurring_expenses(id) on delete cascade,
  effective_month date not null check (extract(day from effective_month) = 1),
  scope text not null check (scope in ('month', 'future')),
  name text not null check (char_length(trim(name)) between 1 and 120),
  planned_amount numeric(14,2) not null check (planned_amount > 0),
  due_day smallint not null check (due_day between 1 and 31),
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(recurring_expense_id,effective_month,scope)
);

create index recurring_expense_configuration_versions_lookup_idx
  on public.recurring_expense_configuration_versions(recurring_expense_id,effective_month desc);

revoke all on table public.recurring_expense_configuration_versions from public, anon, authenticated;
grant select, insert, update, delete on table public.recurring_expense_configuration_versions to authenticated;
alter table public.recurring_expense_configuration_versions enable row level security;

create policy recurring_configuration_select on public.recurring_expense_configuration_versions
  for select to authenticated
  using (exists (
    select 1 from public.recurring_expenses r
    where r.id=recurring_expense_id and public.is_space_member(r.space_id)
  ));

create policy recurring_configuration_insert on public.recurring_expense_configuration_versions
  for insert to authenticated
  with check (exists (
    select 1 from public.recurring_expenses r
    where r.id=recurring_expense_id and public.is_space_member(r.space_id)
  ));

create policy recurring_configuration_update on public.recurring_expense_configuration_versions
  for update to authenticated
  using (exists (
    select 1 from public.recurring_expenses r
    where r.id=recurring_expense_id and public.is_space_member(r.space_id)
  ))
  with check (exists (
    select 1 from public.recurring_expenses r
    where r.id=recurring_expense_id and public.is_space_member(r.space_id)
  ));

create policy recurring_configuration_delete on public.recurring_expense_configuration_versions
  for delete to authenticated
  using (exists (
    select 1 from public.recurring_expenses r
    where r.id=recurring_expense_id and public.is_space_member(r.space_id)
  ));

-- SERIALIZACIÓN: bloquear siempre primero la obligación, igual que 008/010/011.
-- Ninguna versión que afecte un mes con pago en efectivo o TC puede crearse,
-- modificarse o eliminarse, incluso desde un cliente externo.
create or replace function public.guard_recurring_configuration_version()
returns trigger language plpgsql security definer set search_path=''
as $$
declare
  target_id uuid := case when tg_op='DELETE' then old.recurring_expense_id else new.recurring_expense_id end;
  target_space uuid;
  last_paid date;
  first_affected date;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required' using errcode='42501';
  end if;

  select r.space_id into target_space
  from public.recurring_expenses r where r.id=target_id for update;
  -- ON DELETE CASCADE del padre solo debe continuar si este ya desapareció;
  -- la propia FK impide borrar un padre con pagos históricos.
  if not found and tg_op='DELETE' then return old; end if;
  if not found or not exists (
    select 1 from public.space_members m
    where m.space_id=target_space and m.user_id=auth.uid()
  ) then
    raise exception 'Not authorized for recurring configuration' using errcode='42501';
  end if;

  if tg_op='UPDATE' and (
    new.id is distinct from old.id
    or new.recurring_expense_id is distinct from old.recurring_expense_id
    or new.effective_month is distinct from old.effective_month
    or new.scope is distinct from old.scope
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
  ) then raise exception 'Configuration period and identity cannot be changed' using errcode='42501';
  end if;

  first_affected := case when tg_op='DELETE' then old.effective_month else new.effective_month end;

  -- Considera meses de pagos posteriores solo en alcance futuro.
  if exists (
    select 1 from public.recurring_expense_payments p
    where p.recurring_expense_id=target_id
      and make_date(p.year,p.month,1) >= first_affected
      and (case when tg_op='DELETE' then old.scope else new.scope end)='future'
  ) or exists (
    select 1 from public.credit_card_recurring_expense_payments cp
    where cp.recurring_expense_id=target_id
      and make_date(cp.year,cp.month,1) >= first_affected
      and (case when tg_op='DELETE' then old.scope else new.scope end)='future'
  ) or exists (
    select 1 from public.recurring_expense_payments p
    where p.recurring_expense_id=target_id
      and make_date(p.year,p.month,1)=first_affected
  ) or exists (
    select 1 from public.credit_card_recurring_expense_payments cp
    where cp.recurring_expense_id=target_id
      and make_date(cp.year,cp.month,1)=first_affected
  ) then
    raise exception 'Cannot alter configuration of paid periods' using errcode='23514';
  end if;

  if tg_op='DELETE' then return old; end if;
  if tg_op='INSERT' then
    new.created_by:=auth.uid();
    new.created_at:=now();
  end if;
  new.updated_by:=auth.uid();
  new.updated_at:=now();
  return new;
end; $$;

revoke all on function public.guard_recurring_configuration_version() from public, anon, authenticated;

create trigger before_write_recurring_configuration_version
  before insert or update or delete on public.recurring_expense_configuration_versions
  for each row execute function public.guard_recurring_configuration_version();

-- No permitir editar la configuración base si ya tiene historial pagado.
-- Las modificaciones nuevas deben guardarse como versiones con fecha efectiva.
create or replace function public.guard_recurring_base_configuration()
returns trigger language plpgsql set search_path=''
as $$
begin
  if (new.name,new.planned_amount,new.due_day) is distinct from
     (old.name,old.planned_amount,old.due_day)
     and (exists(select 1 from public.recurring_expense_payments p where p.recurring_expense_id=old.id)
       or exists(select 1 from public.credit_card_recurring_expense_payments cp where cp.recurring_expense_id=old.id)
       or exists(select 1 from public.recurring_expense_configuration_versions v where v.recurring_expense_id=old.id))
  then
    raise exception 'Use a dated version to change an obligation with payment history'
      using errcode='23514';
  end if;
  return new;
end; $$;

revoke all on function public.guard_recurring_base_configuration() from public, anon, authenticated;

create trigger protect_recurring_base_configuration
  before update of name,planned_amount,due_day on public.recurring_expenses
  for each row execute function public.guard_recurring_base_configuration();


-- La RPC actual de pago fijo usa planned_amount de la tabla padre. Si el importe
-- cambia en un mes, ambas RPC deben validar la cifra realmente aplicable.
-- La consulta consulta únicamente datos del espacio ya autorizado por la RPC.
create or replace function public.effective_recurring_planned_amount(
  p_expense_id uuid,
  p_year integer,
  p_month smallint,
  p_base_amount numeric
)
returns numeric
language sql stable
set search_path=''
as $$
  select coalesce(
    (select v.planned_amount
     from public.recurring_expense_configuration_versions v
     where v.recurring_expense_id=p_expense_id
       and v.scope='month'
       and v.effective_month=make_date(p_year,p_month,1)
     limit 1),
    (select v.planned_amount
     from public.recurring_expense_configuration_versions v
     where v.recurring_expense_id=p_expense_id
       and v.scope='future'
       and v.effective_month<=make_date(p_year,p_month,1)
     order by v.effective_month desc
     limit 1),
    p_base_amount
  );
$$;

revoke all on function public.effective_recurring_planned_amount(uuid,integer,smallint,numeric)
  from public, anon, authenticated;

-- Conservamos exactamente las RPCs actuales salvo la comparación del importe
-- fijo con el importe efectivo del período. No tocamos idempotencia, permisos,
-- locking, validación de categorías, movimientos, ni tratamiento de TC.
create or replace function public.record_recurring_expense_payments(p_payments jsonb)
returns table (
  recurring_expense_id uuid,
  transaction_id uuid,
  payment_id uuid,
  reused boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  payment_item jsonb;
  input_expense_id uuid;
  input_category_id text;
  input_occurred_on date;
  input_idempotency_key uuid;
  input_description text;
  input_amount_cents bigint;
  input_amount_cents_text text;
  input_amount numeric(14,2);
  payment_year integer;
  payment_month smallint;
  expense_record public.recurring_expenses%rowtype;
  existing_payment_id uuid;
  existing_payment_transaction_id uuid;
  existing_transaction_payment_id uuid;
  existing_transaction_payment_expense_id uuid;
  existing_transaction_payment_year integer;
  existing_transaction_payment_month smallint;
  existing_transaction_id uuid;
  existing_transaction_space_id uuid;
  existing_transaction_type text;
  existing_transaction_amount numeric(14,2);
  existing_transaction_category_id text;
  existing_transaction_description text;
  existing_transaction_date date;
  inserted_transaction_id uuid;
  inserted_payment_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  -- SQL NULL no entra en jsonb_typeof y JSON null tampoco es un arreglo.
  -- La longitud se valida por separado para no aplicarla a valores no-array.
  if p_payments is null or jsonb_typeof(p_payments) is distinct from 'array' then
    raise exception 'payments must be a non-empty JSON array' using errcode = '22023';
  end if;

  if jsonb_array_length(p_payments) = 0 then
    raise exception 'payments must be a non-empty JSON array' using errcode = '22023';
  end if;

  -- Los alias del lote no reutilizan los nombres de los parámetros OUT.
  if exists (
    select 1
    from (
      select nullif(item.value ->> 'recurring_expense_id', '')::uuid as batch_expense_id
      from jsonb_array_elements(p_payments) as item(value)
    ) as batch_items
    group by batch_items.batch_expense_id
    having count(*) > 1
  ) then
    raise exception 'An obligation can only be paid once per batch' using errcode = '22023';
  end if;

  if exists (
    select 1
    from (
      select nullif(item.value ->> 'idempotency_key', '')::uuid as batch_idempotency_key
      from jsonb_array_elements(p_payments) as item(value)
    ) as batch_items
    group by batch_items.batch_idempotency_key
    having count(*) > 1
  ) then
    raise exception 'Each payment requires a unique idempotency key' using errcode = '22023';
  end if;

  -- Todas las obligaciones autorizadas se bloquean antes de procesar el lote y
  -- siempre en orden UUID. La respuesta se identifica por recurring_expense_id;
  -- el contrato no depende de un orden posicional de filas.
  perform expense.id
  from public.recurring_expenses as expense
  join public.space_members as membership
    on membership.space_id = expense.space_id
   and membership.user_id = current_user_id
  join (
    select nullif(item.value ->> 'recurring_expense_id', '')::uuid as batch_expense_id
    from jsonb_array_elements(p_payments) as item(value)
  ) as batch_items
    on batch_items.batch_expense_id = expense.id
  order by expense.id
  for update of expense;

  for payment_item in
    select item.value
    from jsonb_array_elements(p_payments) as item(value)
  loop
    if jsonb_typeof(payment_item) <> 'object' then
      raise exception 'Each payment must be a JSON object' using errcode = '22023';
    end if;

    input_amount_cents_text := payment_item ->> 'amount_cents';
    if coalesce(input_amount_cents_text, '') !~ '^[0-9]+$' then
      raise exception 'amount_cents must be a positive integer' using errcode = '22023';
    end if;

    input_expense_id := nullif(payment_item ->> 'recurring_expense_id', '')::uuid;
    input_category_id := nullif(payment_item ->> 'category_id', '');
    input_occurred_on := nullif(payment_item ->> 'occurred_on', '')::date;
    input_idempotency_key := nullif(payment_item ->> 'idempotency_key', '')::uuid;
    input_description := nullif(trim(coalesce(payment_item ->> 'description', '')), '');
    input_amount_cents := input_amount_cents_text::bigint;

    if input_expense_id is null or input_category_id is null
      or input_occurred_on is null or input_idempotency_key is null
      or input_amount_cents < 1 or input_amount_cents > 99999999999999 then
      raise exception 'Payment payload is incomplete or amount is out of range' using errcode = '22023';
    end if;

    input_amount := input_amount_cents::numeric / 100;
    payment_year := extract(year from input_occurred_on)::integer;
    payment_month := extract(month from input_occurred_on)::smallint;

    -- El bloqueo se adquirió para todo el lote en orden determinista.
    select expense.* into expense_record
    from public.recurring_expenses as expense
    where expense.id = input_expense_id;

    if not found then
      raise exception 'Recurring expense does not exist' using errcode = '23514';
    end if;

    if not exists (
      select 1
      from public.space_members as membership
      where membership.space_id = expense_record.space_id
        and membership.user_id = current_user_id
    ) then
      raise exception 'Not authorized for this recurring expense' using errcode = '42501';
    end if;

    select transaction_record.id,
           transaction_record.space_id,
           transaction_record.transaction_type,
           transaction_record.amount,
           transaction_record.category_id,
           transaction_record.description,
           transaction_record.occurred_on
    into existing_transaction_id,
         existing_transaction_space_id,
         existing_transaction_type,
         existing_transaction_amount,
         existing_transaction_category_id,
         existing_transaction_description,
         existing_transaction_date
    from public.transactions as transaction_record
    where transaction_record.created_by = current_user_id
      and transaction_record.idempotency_key = input_idempotency_key
    for update;

    if found then
      select payment.id,
             payment.recurring_expense_id,
             payment.year,
             payment.month
      into existing_transaction_payment_id,
           existing_transaction_payment_expense_id,
           existing_transaction_payment_year,
           existing_transaction_payment_month
      from public.recurring_expense_payments as payment
      where payment.transaction_id = existing_transaction_id
      for update;

      if existing_transaction_payment_id is null
        or existing_transaction_payment_expense_id <> input_expense_id
        or existing_transaction_payment_year <> payment_year
        or existing_transaction_payment_month <> payment_month
        or existing_transaction_space_id <> expense_record.space_id
        or existing_transaction_type <> 'expense'
        or existing_transaction_amount <> input_amount
        or existing_transaction_category_id <> input_category_id
        or existing_transaction_description is distinct from input_description
        or existing_transaction_date <> input_occurred_on then
        raise exception 'Idempotency key conflicts with an existing transaction' using errcode = '23505';
      end if;

      recurring_expense_id := input_expense_id;
      transaction_id := existing_transaction_id;
      payment_id := existing_transaction_payment_id;
      reused := true;
      return next;
      continue;
    end if;

    -- Solo los pagos nuevos dependen del estado y configuración actuales.
    if not expense_record.is_active then
      raise exception 'Recurring expense is not active' using errcode = '23514';
    end if;

    if expense_record.amount_mode = 'fixed'
      and input_amount_cents <> (public.effective_recurring_planned_amount(expense_record.id, payment_year, payment_month, expense_record.planned_amount) * 100)::bigint then
      raise exception 'Fixed recurring expense amount must match its planned amount' using errcode = '23514';
    end if;

    if not exists (
      select 1
      from public.categories as category
      where category.id = input_category_id
        and category.transaction_type = 'expense'
    ) then
      raise exception 'Payment category must be an expense category' using errcode = '23514';
    end if;

    select payment.id, payment.transaction_id
    into existing_payment_id, existing_payment_transaction_id
    from public.recurring_expense_payments as payment
    where payment.recurring_expense_id = input_expense_id
      and payment.year = payment_year
      and payment.month = payment_month
    for update;

    if existing_payment_id is not null then
      raise exception 'Recurring expense is already paid for this period' using errcode = '23505';
    end if;

    insert into public.transactions (
      space_id,
      transaction_type,
      amount,
      category_id,
      description,
      occurred_on,
      idempotency_key
    ) values (
      expense_record.space_id,
      'expense',
      input_amount,
      input_category_id,
      input_description,
      input_occurred_on,
      input_idempotency_key
    )
    returning id into inserted_transaction_id;

    insert into public.recurring_expense_payments (
      recurring_expense_id,
      year,
      month,
      transaction_id
    ) values (
      input_expense_id,
      payment_year,
      payment_month,
      inserted_transaction_id
    )
    returning id into inserted_payment_id;

    recurring_expense_id := input_expense_id;
    transaction_id := inserted_transaction_id;
    payment_id := inserted_payment_id;
    reused := false;
    return next;
  end loop;
end;
$$;

create or replace function public.record_credit_card_consumptions(p_credit_card_id uuid, p_consumptions jsonb)
returns table (entry_id uuid, recurring_expense_id uuid, reused boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  card_record public.credit_cards%rowtype;
  item jsonb;
  input_amount_text text;
  input_amount_cents bigint;
  input_amount numeric(14,2);
  input_category_id text;
  input_date date;
  input_key uuid;
  input_description text;
  input_expense_id uuid;
  payment_year integer;
  payment_month smallint;
  expense_record public.recurring_expenses%rowtype;
  existing_entry public.credit_card_entries%rowtype;
  existing_link public.credit_card_recurring_expense_payments%rowtype;
  inserted_entry_id uuid;
begin
  if current_user_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_consumptions is null or jsonb_typeof(p_consumptions) is distinct from 'array' then
    raise exception 'Consumptions must be a non-empty JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_consumptions) = 0 then
    raise exception 'Consumptions must be a non-empty JSON array' using errcode = '22023';
  end if;
  if exists (
    select 1 from (
      select nullif(value ->> 'idempotency_key', '')::uuid as key
      from jsonb_array_elements(p_consumptions)
    ) as keys group by keys.key having count(*) > 1
  ) then raise exception 'Each consumption requires a unique idempotency key' using errcode = '22023'; end if;
  if exists (
    select 1 from (
      select nullif(value ->> 'recurring_expense_id', '')::uuid as expense_id
      from jsonb_array_elements(p_consumptions)
    ) as expenses where expenses.expense_id is not null
    group by expenses.expense_id having count(*) > 1
  ) then raise exception 'An obligation can only be paid once per batch' using errcode = '22023'; end if;

  -- Mismo orden que el flujo de pagos existente: obligaciones por UUID y luego tarjeta.
  perform expense.id
  from public.recurring_expenses as expense
  join public.space_members as membership
    on membership.space_id = expense.space_id
   and membership.user_id = current_user_id
  join (
    select nullif(value ->> 'recurring_expense_id', '')::uuid as expense_id
    from jsonb_array_elements(p_consumptions)
  ) as requested on requested.expense_id = expense.id
  order by expense.id for update of expense;

  select card.* into card_record
  from public.credit_cards as card
  where card.id = p_credit_card_id
  for update;
  if not found or not exists (
    select 1 from public.space_members as membership
    where membership.space_id = card_record.space_id and membership.user_id = current_user_id
  ) then raise exception 'Credit card not found or not authorized' using errcode = '42501'; end if;

  for item in select value from jsonb_array_elements(p_consumptions)
  loop
    if jsonb_typeof(item) <> 'object' then raise exception 'Each consumption must be an object' using errcode = '22023'; end if;
    input_amount_text := item ->> 'amount_cents';
    if coalesce(input_amount_text, '') !~ '^[0-9]+$' then raise exception 'amount_cents must be a positive integer' using errcode = '22023'; end if;
    input_amount_cents := input_amount_text::bigint;
    input_category_id := nullif(item ->> 'category_id', '');
    input_date := nullif(item ->> 'occurred_on', '')::date;
    input_key := nullif(item ->> 'idempotency_key', '')::uuid;
    input_description := nullif(trim(coalesce(item ->> 'description', '')), '');
    input_expense_id := nullif(item ->> 'recurring_expense_id', '')::uuid;
    if input_amount_cents < 1 or input_amount_cents > 99999999999999
      or input_category_id is null or input_date is null or input_key is null
      or input_date not between date '2020-01-01' and date '2100-12-31'
      or (input_description is not null and char_length(input_description) > 500) then
      raise exception 'Invalid credit card consumption payload' using errcode = '22023';
    end if;
    input_amount := input_amount_cents::numeric / 100;
    payment_year := extract(year from input_date)::integer;
    payment_month := extract(month from input_date)::smallint;

    select entry.* into existing_entry
    from public.credit_card_entries as entry
    where entry.created_by = current_user_id and entry.idempotency_key = input_key
    for update;
    if found then
      select link.* into existing_link
      from public.credit_card_recurring_expense_payments as link
      where link.credit_card_entry_id = existing_entry.id;
      if existing_entry.credit_card_id <> p_credit_card_id
        or existing_entry.entry_type <> 'consumption' or existing_entry.amount <> input_amount
        or existing_entry.category_id <> input_category_id
        or existing_entry.description is distinct from input_description
        or existing_entry.occurred_on <> input_date
        or existing_link.recurring_expense_id is distinct from input_expense_id
        or (input_expense_id is not null and (
          existing_link.year is distinct from payment_year
          or existing_link.month is distinct from payment_month
        )) then
        raise exception 'Idempotency key conflicts with an existing credit card entry' using errcode = '23505';
      end if;
      entry_id := existing_entry.id; recurring_expense_id := input_expense_id; reused := true;
      return next; continue;
    end if;

    if not exists (
      select 1 from public.categories as category
      where category.id = input_category_id and category.transaction_type = 'expense'
    ) then raise exception 'Consumption category must be an expense category' using errcode = '23514'; end if;

    if input_expense_id is not null then
      select expense.* into expense_record from public.recurring_expenses as expense where expense.id = input_expense_id;
      if not found or expense_record.space_id <> card_record.space_id then
        raise exception 'Recurring expense not found in the credit card space' using errcode = '42501';
      end if;
      if not expense_record.is_active then raise exception 'Recurring expense is not active' using errcode = '23514'; end if;
      if expense_record.starts_on is not null and make_date(payment_year, payment_month, 1) < expense_record.starts_on then
        raise exception 'Payment period cannot be before the recurring expense start month' using errcode = '23514';
      end if;
      if expense_record.amount_mode = 'fixed' and input_amount_cents <> (public.effective_recurring_planned_amount(expense_record.id, payment_year, payment_month, expense_record.planned_amount) * 100)::bigint then
        raise exception 'Fixed recurring expense amount must match its planned amount' using errcode = '23514';
      end if;
      if exists (
        select 1 from public.recurring_expense_payments as payment
        where payment.recurring_expense_id = input_expense_id
          and payment.year = payment_year and payment.month = payment_month
      ) or exists (
        select 1 from public.credit_card_recurring_expense_payments as payment
        where payment.recurring_expense_id = input_expense_id
          and payment.year = payment_year and payment.month = payment_month
      ) then raise exception 'Recurring expense is already paid for this period' using errcode = '23505'; end if;
    end if;

    insert into public.credit_card_entries (
      credit_card_id, entry_type, amount, category_id, description,
      occurred_on, created_by, idempotency_key
    ) values (
      p_credit_card_id, 'consumption', input_amount, input_category_id,
      input_description, input_date, current_user_id, input_key
    ) returning id into inserted_entry_id;

    if input_expense_id is not null then
      insert into public.credit_card_recurring_expense_payments (
        credit_card_entry_id, recurring_expense_id, year, month, linked_by
      ) values (
        inserted_entry_id, input_expense_id, payment_year, payment_month, current_user_id
      );
    end if;
    entry_id := inserted_entry_id; recurring_expense_id := input_expense_id; reused := false;
    return next;
  end loop;
end;
$$;
