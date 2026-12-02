# Reconstrucción local de Supabase

Este proyecto se validó con Windows, Docker Desktop y Supabase CLI 3.5.0.
Todos los comandos de esta guía apuntan al stack Docker local. El repositorio
puede contener metadatos de un proyecto alojado en `supabase/.temp`; no use ese
vínculo para reconstruir la base local.

## Comandos seguros

Desde la raíz del repositorio:

```powershell
npx.cmd --yes supabase start --workdir "D:\PROYECTOS\DineroLibre"
npx.cmd --yes supabase migration list --workdir "D:\PROYECTOS\DineroLibre"
npx.cmd --yes supabase db reset --no-seed --workdir "D:\PROYECTOS\DineroLibre"
```

La salida de `migration list` y `db reset` debe indicar explícitamente:

```text
Target: local stack (127.0.0.1:54322)
```

No hay `supabase/seed.sql`; por eso la reconstrucción reproducible usa
`--no-seed`. Las pruebas SQL crean datos sintéticos dentro de transacciones y
terminan en `ROLLBACK`.

## Versiones

Consulte `supabase/MIGRATION_VERSION_MAP.md`. Los archivos `001`–`013` usan
versiones locales deterministas; `014`–`017` conservan las versiones remotas
originales suministradas. El SQL de esas 17 migraciones se conserva byte a byte.
La migración incremental `018` corrige el contrato entre `ON DELETE SET NULL` y
el CHECK de invitaciones usadas.

## Servicios locales

`analytics` está deshabilitado en `supabase/config.jsonc`. Docker Desktop 29 en
Windows no expone el endpoint TCP que Vector intenta consumir y la aplicación no
depende de la telemetría local. PostgreSQL, Auth, REST, Realtime, Storage, Studio,
Mailpit y Edge Runtime permanecen habilitados.

## Operaciones prohibidas

No ejecutar en este flujo:

```text
supabase db reset --remote
supabase db push
supabase migration repair
```

Tampoco use `--all` al detener stacks, ya que podría afectar otros proyectos
locales. Para detener solo este proyecto:

```powershell
npx.cmd --yes supabase stop --project-id DineroLibre --workdir "D:\PROYECTOS\DineroLibre"
```
