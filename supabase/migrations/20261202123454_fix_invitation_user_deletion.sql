-- Dinero Libre 2.0: conservar invitaciones usadas cuando se elimina localmente
-- la cuenta que las aceptó. La FK ya define ON DELETE SET NULL para used_by;
-- el CHECK original exigía contradictoriamente que used_by siguiera presente.

alter table public.space_invitations
  drop constraint if exists space_invitations_check1;

alter table public.space_invitations
  add constraint space_invitations_usage_check check (
    (used_at is null and used_by is null)
    or used_at is not null
  );
