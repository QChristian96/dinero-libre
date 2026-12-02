# Conciliación preliminar de migraciones 001–017 — 2026-12-02

Rama: `feature/ux-redesign-v2`. Estado: **auditoría parcial, solo lectura**. No autoriza `db push`, `migration repair`, despliegue ni fusión a `main`.

## Evidencia observada

- Se localizaron los **17 archivos** `supabase/migrations/001_*.sql` a `017_*.sql` en GitHub. Se inspeccionaron los trece archivos históricos 001–013 para inventariar declaraciones de tablas, funciones, políticas, índices y triggers.
- El historial remoto `supabase_migrations.schema_migrations`, consultado mediante la conexión Supabase, registra **solo cuatro versiones**: `20261202060224` (014), `20261202063923` (015), `20261202080322` (016) y `20261202083157` (017).
- En `public` hay 22 tablas de negocio/soporte, todas con RLS habilitado. Las tablas `space_invitations` y `space_invite_attempts` tienen **cero políticas RLS**, conforme al diseño en 002: acceso directo revocado, uso mediante RPC privilegiadas. La equivalencia de permisos y de definiciones debe verificarse por completo.
- Los nombres principales de tablas, políticas, funciones, índices y triggers históricos están presentes en el catálogo remoto. Esto es una **comparación de inventario**, no una prueba de equivalencia semántica ni de que las migraciones sean reproducibles desde cero.
- Las funciones `SECURITY DEFINER` operativas consultadas no son ejecutables por `anon`, salvo `public.rls_auto_enable()`. Esta última es una función `event_trigger` con `search_path=pg_catalog`, sin ACL explícita, de modo que `anon` y `authenticated` heredan `EXECUTE`; requiere tratamiento específico y una prueba de compatibilidad antes de restringir permisos.
- `public.is_space_member(uuid)` consulta `auth.uid()` y membresía dentro de una función `SECURITY DEFINER` con `search_path` vacío; solo `authenticated` tiene `EXECUTE` en la revisión actual.
- Supabase Security Advisors también advierte de la protección frente a contraseñas filtradas desactivada. La gravedad y disponibilidad de la configuración deben evaluarse antes de habilitar usuarios reales.

## Limitaciones y próximos pasos obligatorios

1. **Respaldo restaurable**: aún no se ha creado ni probado una restauración en entorno separado.
2. **Reconstrucción aislada**: aún no se ha ejecutado `001`–`017` en una base nueva. No hay rama Supabase disponible en el proyecto; crear una podría generar costes. No se creó ninguna.
3. **Diff reproducible**: falta comparar definiciones finales (`pg_get_functiondef`, `pg_get_triggerdef`, políticas con sus expresiones, restricciones, índices, grants, columnas, tipos, defaults y extensiones). Las migraciones 007/008/010/012/014/015 reemplazan comportamientos anteriores: comparar contra el estado *final*, no contra cada función histórica.
4. **Seguridad**: validar permisos mínimos, RPCs `SECURITY DEFINER`, Auth y pruebas de aislamiento mediante usuarios de prueba sobre base aislada.
5. **Decisión de conciliación**: sólo después del diff y restauración documentados puede evaluarse el historial ausente 001–013. Nunca registrar versiones antiguas como aplicadas basándose solo en presencia de objetos.
6. **No confundir** un eventual merge de código GitHub con la sincronización de esquema Supabase ni con el despliegue público.

## Pruebas funcionales confirmadas por el propietario

- Presupuestos entre períodos/espacios; ingresos y gastos sin duplicados entre períodos/espacios; compras diferidas y abonos; PWA con formulario abierto, «Más tarde» y «Actualizar» completado correctamente.
- Estas pruebas no sustituyen regresiones concurrentes con dos miembros, validación integral de políticas ni verificación de respaldo/restauración.

## Control de cambios

Durante esta auditoría solo se consultó información del esquema y configuración; **no se alteró Supabase ni `main`**.
