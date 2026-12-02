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
       or exists(select 1 from public.credit_card_recurring_expense_payments cp where cp.recurring_expense_id=old.id))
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
