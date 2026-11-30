-- Dinero Libre: MVP de tarjeta de crédito.
-- Migración incremental y no destructiva. NO se aplica automáticamente.
-- No modifica transactions, pagos recurrentes ni datos financieros existentes.

create table public.credit_cards (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null unique references public.spaces (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  created_by uuid not null references auth.users (id) on delete restrict,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by, idempotency_key)
);

create table public.credit_card_entries (
  id uuid primary key default gen_random_uuid(),
  credit_card_id uuid not null references public.credit_cards (id) on delete cascade,
  entry_type text not null check (entry_type in ('opening_balance', 'consumption', 'payment', 'correction')),
  amount numeric(14,2) not null check (amount > 0),
  category_id text references public.categories (id) on delete restrict,
  corrects_entry_id uuid unique references public.credit_card_entries (id) on delete restrict,
  correction_sign smallint check (correction_sign in (-1, 1)),
  description text check (description is null or char_length(trim(description)) <= 500),
  occurred_on date not null check (occurred_on between date '2020-01-01' and date '2100-12-31'),
  created_by uuid not null references auth.users (id) on delete restrict,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  unique (created_by, idempotency_key),
  check ((entry_type in ('consumption', 'correction')) = (category_id is not null)),
  check (
    (entry_type = 'correction' and corrects_entry_id is not null and correction_sign is not null)
    or (entry_type <> 'correction' and corrects_entry_id is null and correction_sign is null)
  )
);

create index credit_card_entries_card_date_idx
  on public.credit_card_entries (credit_card_id, occurred_on, created_at, id);
create index credit_card_entries_category_date_idx
  on public.credit_card_entries (category_id, occurred_on)
  where entry_type = 'consumption';

create table public.credit_card_recurring_expense_payments (
  id uuid primary key default gen_random_uuid(),
  credit_card_entry_id uuid not null unique references public.credit_card_entries (id) on delete cascade,
  recurring_expense_id uuid not null references public.recurring_expenses (id) on delete restrict,
  year integer not null check (year between 2020 and 2100),
  month smallint not null check (month between 1 and 12),
  linked_by uuid not null references auth.users (id) on delete restrict,
  linked_at timestamptz not null default now(),
  unique (recurring_expense_id, year, month)
);

create index credit_card_recurring_payments_expense_period_idx
  on public.credit_card_recurring_expense_payments (recurring_expense_id, year, month);

comment on table public.credit_card_entries is
  'Libro inmutable: consumos y correcciones afectan gasto/deuda, pagos afectan deuda/efectivo y apertura solo inicializa deuda.';

revoke all on table public.credit_cards, public.credit_card_entries, public.credit_card_recurring_expense_payments
  from public, anon, authenticated;
grant select on table public.credit_cards, public.credit_card_entries, public.credit_card_recurring_expense_payments
  to authenticated;

alter table public.credit_cards enable row level security;
alter table public.credit_card_entries enable row level security;
alter table public.credit_card_recurring_expense_payments enable row level security;

create policy "Space members can read credit cards"
  on public.credit_cards for select to authenticated
  using ((select public.is_space_member(space_id)));

create policy "Space members can read credit card entries"
  on public.credit_card_entries for select to authenticated
  using (exists (
    select 1 from public.credit_cards as card
    where card.id = credit_card_id
      and (select public.is_space_member(card.space_id))
  ));

create policy "Space members can read credit card recurring payments"
  on public.credit_card_recurring_expense_payments for select to authenticated
  using (exists (
    select 1
    from public.credit_card_entries as entry
    join public.credit_cards as card on card.id = entry.credit_card_id
    where entry.id = credit_card_entry_id
      and (select public.is_space_member(card.space_id))
  ));

-- Completa la exclusión cruzada: el flujo histórico de pagos en efectivo no
-- conoce la tabla TC. Este guard usa el mismo bloqueo de obligación que ambos
-- flujos y evita que el mismo período quede atendido en las dos tablas.
create or replace function public.prevent_cash_payment_after_credit_card_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  expense_space_id uuid;
begin
  if current_user_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  select expense.space_id into expense_space_id
  from public.recurring_expenses as expense
  where expense.id = new.recurring_expense_id
  for update;
  if not found or not exists (
    select 1 from public.space_members as membership
    where membership.space_id = expense_space_id and membership.user_id = current_user_id
  ) then raise exception 'Recurring expense not found or not authorized' using errcode = '42501'; end if;
  if exists (
    select 1 from public.credit_card_recurring_expense_payments as card_payment
    where card_payment.recurring_expense_id = new.recurring_expense_id
      and card_payment.year = new.year and card_payment.month = new.month
  ) then raise exception 'Recurring expense is already paid by credit card for this period' using errcode = '23505'; end if;
  return new;
end;
$$;

revoke all on function public.prevent_cash_payment_after_credit_card_payment() from public, anon, authenticated;

create trigger before_prevent_cash_payment_after_credit_card_payment
  before insert on public.recurring_expense_payments
  for each row execute procedure public.prevent_cash_payment_after_credit_card_payment();

-- Crea la única tarjeta del espacio y, solo si se informa explícitamente,
-- registra una deuda inicial que no tiene categoría ni representa gasto.
create or replace function public.create_credit_card(
  p_space_id uuid,
  p_name text,
  p_opening_balance_cents bigint,
  p_opening_date date,
  p_idempotency_key uuid
)
returns setof public.credit_cards
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  normalized_name text := trim(coalesce(p_name, ''));
  existing_card public.credit_cards%rowtype;
  inserted_card public.credit_cards%rowtype;
begin
  if current_user_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.space_members as membership
    where membership.space_id = p_space_id and membership.user_id = current_user_id
  ) then raise exception 'Not authorized for this space' using errcode = '42501'; end if;
  if char_length(normalized_name) not between 1 and 80
    or p_opening_balance_cents is null or p_opening_balance_cents < 0
    or p_opening_balance_cents > 99999999999999
    or p_idempotency_key is null
    or (p_opening_balance_cents > 0 and (
      p_opening_date is null
      or p_opening_date not between date '2020-01-01' and date '2100-12-31'
    )) then
    raise exception 'Invalid credit card payload' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_space_id::text, 12));
  select card.* into existing_card from public.credit_cards as card where card.space_id = p_space_id;
  if found then
    if existing_card.name <> normalized_name
      or existing_card.created_by <> current_user_id
      or existing_card.idempotency_key <> p_idempotency_key
      or (p_opening_balance_cents = 0 and exists (
        select 1 from public.credit_card_entries as entry
        where entry.credit_card_id = existing_card.id
          and entry.entry_type = 'opening_balance'
      ))
      or (p_opening_balance_cents > 0 and not exists (
      select 1 from public.credit_card_entries as entry
      where entry.credit_card_id = existing_card.id
        and entry.created_by = current_user_id
        and entry.idempotency_key = p_idempotency_key
        and entry.entry_type = 'opening_balance'
        and entry.amount = p_opening_balance_cents::numeric / 100
        and entry.occurred_on = p_opening_date
      )) then raise exception 'A credit card already exists for this space' using errcode = '23505'; end if;
    return next existing_card; return;
  end if;

  insert into public.credit_cards (space_id, name, created_by, idempotency_key)
  values (p_space_id, normalized_name, current_user_id, p_idempotency_key)
  returning * into inserted_card;

  if p_opening_balance_cents > 0 then
    insert into public.credit_card_entries (
      credit_card_id, entry_type, amount, category_id, description,
      occurred_on, created_by, idempotency_key
    ) values (
      inserted_card.id, 'opening_balance', p_opening_balance_cents::numeric / 100,
      null, 'Saldo pendiente inicial informado', p_opening_date,
      current_user_id, p_idempotency_key
    );
  end if;
  return next inserted_card;
end;
$$;

-- Registra uno o varios consumos atómicamente. Cada elemento acepta:
-- amount_cents, category_id, occurred_on, idempotency_key, description? y,
-- opcionalmente, recurring_expense_id. La fecha determina año/mes del vínculo.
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
      if expense_record.amount_mode = 'fixed' and input_amount_cents <> (expense_record.planned_amount * 100)::bigint then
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

-- Corrige un consumo mediante un asiento compensatorio. El consumo original y
-- su vínculo con una obligación permanecen intactos y auditables.
create or replace function public.correct_credit_card_consumption(
  p_entry_id uuid,
  p_corrected_amount_cents bigint,
  p_occurred_on date,
  p_description text,
  p_idempotency_key uuid
)
returns setof public.credit_card_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  original_entry public.credit_card_entries%rowtype;
  card_record public.credit_cards%rowtype;
  existing_entry public.credit_card_entries%rowtype;
  inserted_entry public.credit_card_entries%rowtype;
  normalized_description text := nullif(trim(coalesce(p_description, '')), '');
  corrected_numeric numeric(14,2);
  delta_numeric numeric(14,2);
  delta_sign smallint;
  minimum_pending_numeric numeric;
begin
  if current_user_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_corrected_amount_cents is null or p_corrected_amount_cents < 1 or p_corrected_amount_cents > 99999999999999
    or p_occurred_on is null or p_occurred_on not between date '2020-01-01' and date '2100-12-31'
    or p_idempotency_key is null
    or (normalized_description is not null and char_length(normalized_description) > 500) then
    raise exception 'Invalid credit card correction payload' using errcode = '22023';
  end if;
  corrected_numeric := p_corrected_amount_cents::numeric / 100;

  select entry.* into original_entry
  from public.credit_card_entries as entry
  where entry.id = p_entry_id;
  if not found then raise exception 'Credit card consumption not found or not authorized' using errcode = '42501'; end if;
  select card.* into card_record
  from public.credit_cards as card
  where card.id = original_entry.credit_card_id
  for update;
  if not found or not exists (
    select 1 from public.space_members as membership
    where membership.space_id = card_record.space_id and membership.user_id = current_user_id
  ) then raise exception 'Credit card consumption not found or not authorized' using errcode = '42501'; end if;
  if original_entry.entry_type <> 'consumption' then
    raise exception 'Only credit card consumptions can be corrected' using errcode = '23514';
  end if;
  if p_occurred_on < original_entry.occurred_on then
    raise exception 'Correction date cannot be before the original consumption' using errcode = '23514';
  end if;
  if exists (
    select 1
    from public.credit_card_recurring_expense_payments as link
    join public.recurring_expenses as expense on expense.id = link.recurring_expense_id
    where link.credit_card_entry_id = original_entry.id
      and expense.amount_mode = 'fixed'
      and p_corrected_amount_cents <> (expense.planned_amount * 100)::bigint
  ) then
    raise exception 'A fixed recurring expense credit card payment cannot be corrected to a different amount' using errcode = '23514';
  end if;

  delta_numeric := corrected_numeric - original_entry.amount;
  if delta_numeric = 0 then raise exception 'Corrected amount must differ from original consumption' using errcode = '23514'; end if;
  delta_sign := case when delta_numeric > 0 then 1 else -1 end;

  select entry.* into existing_entry
  from public.credit_card_entries as entry
  where entry.created_by = current_user_id and entry.idempotency_key = p_idempotency_key;
  if found then
    if existing_entry.credit_card_id <> original_entry.credit_card_id
      or existing_entry.entry_type <> 'correction'
      or existing_entry.corrects_entry_id <> original_entry.id
      or existing_entry.amount <> abs(delta_numeric)
      or existing_entry.correction_sign <> delta_sign
      or existing_entry.occurred_on <> p_occurred_on
      or existing_entry.description is distinct from normalized_description then
      raise exception 'Idempotency key conflicts with an existing credit card correction' using errcode = '23505';
    end if;
    return next existing_entry; return;
  end if;

  if exists (
    select 1 from public.credit_card_entries as correction
    where correction.corrects_entry_id = original_entry.id
  ) then raise exception 'Credit card consumption was already corrected' using errcode = '23505'; end if;

  with changes as (
    select entry.occurred_on as day, case
      when entry.entry_type in ('opening_balance', 'consumption') then entry.amount
      when entry.entry_type = 'correction' then entry.correction_sign * entry.amount
      else -entry.amount end as amount
    from public.credit_card_entries as entry
    where entry.credit_card_id = original_entry.credit_card_id
    union all select p_occurred_on, delta_numeric
  ), daily as (
    select day, sum(amount) as amount from changes group by day
  ), running as (
    select sum(amount) over (order by day) as balance from daily
  ) select min(balance) into minimum_pending_numeric from running;
  if minimum_pending_numeric < 0 then
    raise exception 'Credit card correction would create negative debt' using errcode = '23514';
  end if;

  insert into public.credit_card_entries (
    credit_card_id, entry_type, amount, category_id, corrects_entry_id,
    correction_sign, description, occurred_on, created_by, idempotency_key
  ) values (
    original_entry.credit_card_id, 'correction', abs(delta_numeric), original_entry.category_id,
    original_entry.id, delta_sign, normalized_description, p_occurred_on,
    current_user_id, p_idempotency_key
  ) returning * into inserted_entry;
  return next inserted_entry;
end;
$$;

create or replace function public.record_credit_card_payment(
  p_credit_card_id uuid,
  p_amount_cents bigint,
  p_occurred_on date,
  p_description text,
  p_idempotency_key uuid
)
returns setof public.credit_card_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  card_record public.credit_cards%rowtype;
  existing_entry public.credit_card_entries%rowtype;
  inserted_entry public.credit_card_entries%rowtype;
  normalized_description text := nullif(trim(coalesce(p_description, '')), '');
  amount_numeric numeric(14,2);
  minimum_pending_numeric numeric;
begin
  if current_user_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_amount_cents is null or p_amount_cents < 1 or p_amount_cents > 99999999999999
    or p_occurred_on is null or p_occurred_on not between date '2020-01-01' and date '2100-12-31'
    or p_idempotency_key is null
    or (normalized_description is not null and char_length(normalized_description) > 500) then
    raise exception 'Invalid credit card payment payload' using errcode = '22023';
  end if;
  amount_numeric := p_amount_cents::numeric / 100;
  select card.* into card_record from public.credit_cards as card
  where card.id = p_credit_card_id;
  if not found or not exists (
    select 1 from public.space_members as membership
    where membership.space_id = card_record.space_id and membership.user_id = current_user_id
  ) then raise exception 'Credit card not found or not authorized' using errcode = '42501'; end if;

  -- Un pago afecta efectivo: comparte el bloqueo usado por transactions y conciliaciones.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(card_record.space_id::text, 0));
  select card.* into card_record from public.credit_cards as card
  where card.id = p_credit_card_id for update;
  if not found or not exists (
    select 1 from public.space_members as membership
    where membership.space_id = card_record.space_id and membership.user_id = current_user_id
  ) then raise exception 'Credit card not found or not authorized' using errcode = '42501'; end if;

  select entry.* into existing_entry from public.credit_card_entries as entry
  where entry.created_by = current_user_id and entry.idempotency_key = p_idempotency_key;
  if found then
    if existing_entry.credit_card_id <> p_credit_card_id or existing_entry.entry_type <> 'payment'
      or existing_entry.amount <> amount_numeric or existing_entry.occurred_on <> p_occurred_on
      or existing_entry.description is distinct from normalized_description then
      raise exception 'Idempotency key conflicts with an existing credit card entry' using errcode = '23505';
    end if;
    return next existing_entry; return;
  end if;

  with changes as (
    select entry.occurred_on as day, case
      when entry.entry_type in ('opening_balance', 'consumption') then entry.amount
      when entry.entry_type = 'correction' then entry.correction_sign * entry.amount
      else -entry.amount end as amount
    from public.credit_card_entries as entry
    where entry.credit_card_id = p_credit_card_id
    union all select p_occurred_on, -amount_numeric
  ), daily as (
    select day, sum(amount) as amount from changes group by day
  ), running as (
    select sum(amount) over (order by day) as balance from daily
  ) select min(balance) into minimum_pending_numeric from running;
  if minimum_pending_numeric < 0 then raise exception 'Credit card payment exceeds pending debt' using errcode = '23514'; end if;

  insert into public.credit_card_entries (
    credit_card_id, entry_type, amount, category_id, description,
    occurred_on, created_by, idempotency_key
  ) values (
    p_credit_card_id, 'payment', amount_numeric, null, normalized_description,
    p_occurred_on, current_user_id, p_idempotency_key
  ) returning * into inserted_entry;
  return next inserted_entry;
end;
$$;

create or replace function public.get_credit_card_summary(p_credit_card_id uuid, p_through_date date)
returns table (consumption_cents bigint, payment_cents bigint, opening_balance_cents bigint, pending_debt_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_through_date is null then raise exception 'A closing date is required' using errcode = '22023'; end if;
  if not exists (
    select 1 from public.credit_cards as card
    join public.space_members as membership on membership.space_id = card.space_id
      and membership.user_id = current_user_id
    where card.id = p_credit_card_id
  ) then raise exception 'Credit card not found or not authorized' using errcode = '42501'; end if;
  return query
  with totals as (
    select
      coalesce(sum(case
        when entry.entry_type = 'consumption' then entry.amount
        when entry.entry_type = 'correction' then entry.correction_sign * entry.amount
        else 0 end), 0) as consumed,
      coalesce(sum(entry.amount) filter (where entry.entry_type = 'payment'), 0) as paid,
      coalesce(sum(entry.amount) filter (where entry.entry_type = 'opening_balance'), 0) as opening
    from public.credit_card_entries as entry
    where entry.credit_card_id = p_credit_card_id and entry.occurred_on <= p_through_date
  )
  select (consumed * 100)::bigint, (paid * 100)::bigint, (opening * 100)::bigint,
         ((opening + consumed - paid) * 100)::bigint from totals;
end;
$$;

-- Conserva la firma de 009. Los pagos TC son salidas reales de efectivo;
-- consumos, apertura y correcciones no participan en este saldo.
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
  if current_user_id is null then raise exception 'Authentication is required' using errcode = '42501'; end if;
  if p_through_date is null then raise exception 'A closing date is required' using errcode = '22023'; end if;
  if not exists (
    select 1 from public.space_members as membership
    where membership.space_id = p_space_id and membership.user_id = current_user_id
  ) then raise exception 'Not authorized for this space' using errcode = '42501'; end if;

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
  ), card_payment_totals as (
    select coalesce(sum(entry.amount), 0) as payment_amount
    from public.credit_card_entries as entry
    join public.credit_cards as card on card.id = entry.credit_card_id
    where card.space_id = p_space_id
      and entry.entry_type = 'payment'
      and entry.occurred_on <= p_through_date
  ), reconciliation_totals as (
    select coalesce(sum(reconciliation.adjustment_cents), 0)::bigint as adjustment_cents
    from public.balance_reconciliations as reconciliation
    where reconciliation.space_id = p_space_id
      and reconciliation.effective_on <= p_through_date
  ), cents as (
    select
      (transaction_totals.opening_amount * 100)::bigint as opening_cents,
      (transaction_totals.ordinary_income_amount * 100)::bigint as income_cents,
      ((transaction_totals.expense_amount + card_payment_totals.payment_amount) * 100)::bigint as spent_cents,
      reconciliation_totals.adjustment_cents as adjusted_cents
    from transaction_totals cross join card_payment_totals cross join reconciliation_totals
  )
  select cents.opening_cents, cents.income_cents, cents.spent_cents, cents.adjusted_cents,
         cents.opening_cents + cents.income_cents - cents.spent_cents + cents.adjusted_cents
  from cents;
end;
$$;

revoke all on function public.create_credit_card(uuid, text, bigint, date, uuid) from public, anon, authenticated;
revoke all on function public.record_credit_card_consumptions(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.correct_credit_card_consumption(uuid, bigint, date, text, uuid) from public, anon, authenticated;
revoke all on function public.record_credit_card_payment(uuid, bigint, date, text, uuid) from public, anon, authenticated;
revoke all on function public.get_credit_card_summary(uuid, date) from public, anon, authenticated;
revoke all on function public.get_accumulated_balance(uuid, date) from public, anon, authenticated;
grant execute on function public.create_credit_card(uuid, text, bigint, date, uuid) to authenticated;
grant execute on function public.record_credit_card_consumptions(uuid, jsonb) to authenticated;
grant execute on function public.correct_credit_card_consumption(uuid, bigint, date, text, uuid) to authenticated;
grant execute on function public.record_credit_card_payment(uuid, bigint, date, text, uuid) to authenticated;
grant execute on function public.get_credit_card_summary(uuid, date) to authenticated;
grant execute on function public.get_accumulated_balance(uuid, date) to authenticated;
