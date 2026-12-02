-- Prueba reversible para 018. Reemplace USER_A_UUID y USER_B_UUID por usuarios
-- sintéticos locales. Verifica el contrato ON DELETE SET NULL sin perder used_at.

begin;
select public.bootstrap_existing_users();

set local role authenticated;
select set_config('request.jwt.claim.sub', 'USER_A_UUID', true);
select set_config('app.audit_space', public.create_shared_space('Auditoría borrado invitado')::text, true);
select set_config('app.audit_code', public.create_space_invitation(current_setting('app.audit_space')::uuid), true);

-- Estado inicial: código emitido, todavía sin utilizar.
reset role;
do $$
begin
  if not exists (
    select 1 from public.space_invitations
    where space_id = current_setting('app.audit_space')::uuid
      and used_at is null and used_by is null
  ) then
    raise exception 'La invitación nueva no está en estado no utilizado';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'USER_B_UUID', true);
select public.join_shared_space(current_setting('app.audit_code'));

reset role;
select set_config('app.audit_invitation', id::text, true)
from public.space_invitations
where space_id = current_setting('app.audit_space')::uuid and used_by = 'USER_B_UUID'::uuid;

-- Una invitación no puede tener usuario consumidor sin fecha de uso.
-- La excepción maneja solo la actualización inválida, preservando la fila original.
do $$
declare
  rejected boolean := false;
  failed_constraint text;
begin
  begin
    update public.space_invitations
       set used_at = null
     where id = current_setting('app.audit_invitation')::uuid;
  exception when check_violation then
    get stacked diagnostics failed_constraint = CONSTRAINT_NAME;
    if failed_constraint <> 'space_invitations_usage_check' then
      raise exception 'Falló un CHECK diferente: %', failed_constraint;
    end if;
    rejected := true;
  end;
  if not rejected then
    raise exception 'Se permitió used_by con used_at NULL';
  end if;
end;
$$;

delete from auth.users where id = 'USER_B_UUID'::uuid;

do $$
begin
  if not exists (
    select 1 from public.space_invitations
    where id = current_setting('app.audit_invitation')::uuid
      and used_at is not null
      and used_by is null
  ) then
    raise exception 'La invitación usada no sobrevivió al borrado del usuario';
  end if;
end;
$$;

rollback;
