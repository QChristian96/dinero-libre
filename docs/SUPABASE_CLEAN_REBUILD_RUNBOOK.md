# Dinero Libre 2.0 — procedimiento de reconstrucción limpia de Supabase

Fecha: 2026-12-02 · Rama: `feature/ux-redesign-v2` · Estado: **preparación, SIN autorización de ejecutar eliminaciones**.

## Alcance y autorización recibida

El propietario ha declarado que los datos actuales son de prueba y acepta perder cuentas, espacios, movimientos, presupuestos y demás registros. Ha autorizado **preparar y presentar** la reconstrucción, **no ejecutar todavía** eliminaciones. No se debe interpretar la tolerancia a la pérdida como permiso para borrar el proyecto, ejecutar `DROP SCHEMA`, borrar usuarios de Auth ni reiniciar el historial de migraciones.

## Evidencia verificada

- Proyecto Supabase actual: `dinero-libre`, ref `inkosbmzpxkzkdahwxjx`, PostgreSQL 17; mantenerlo intacto mientras se realiza la reconstrucción.
- En GitHub existen **17 migraciones SQL numeradas** desde `001_initial_spaces.sql` hasta `017_deferred_purchase_corrections.sql`.
- En `supabase/tests` se localizaron **16 archivos de pruebas SQL** numerados; **no existe prueba independiente con prefijo 010**, aunque puede existir cobertura indirecta en otras pruebas.
- La tabla remota de historial de migraciones registra únicamente cuatro versiones: `20261202060224` (014), `20261202063923` (015), `20261202080322` (016) y `20261202083157` (017).
- Existe el esquema `public` con 22 tablas protegidas mediante RLS. Presencia no demuestra igualdad exacta con el resultado de ejecutar las migraciones desde cero.
- Advertencias: `public.rls_auto_enable()` con ejecución heredada por `anon`/`authenticated`; protección de contraseñas filtradas desactivada. No revocar ni editar sin prueba.

## Riesgo técnico de las migraciones actuales

Los nombres con prefijos `001_` a `017_` **no cumplen** el patrón requerido por Supabase CLI: `<timestamp>_<name>.sql`. Renombrarlos no es una operación cosmética: cambia la identidad de las versiones. Además, las migraciones 014–017 ya tienen versiones reales registradas en el proyecto antiguo. **No renombrar ni subir migraciones en el remoto hasta validar una estrategia de versionado para el entorno limpio**.

Las migraciones incluyen referencias a `auth.users`, `auth.uid()` y `extensions.pgcrypto`; una base PostgreSQL genérica no equivale a un stack Supabase completo. Ejecutar SQL en una sesión remota existente no sustituye una reconstrucción aislada.

## Procedimiento por fases (con puntos de parada)

### Fase A — inventario y preparación (no destructiva)
1. Confirmar el SHA actual de `feature/ux-redesign-v2` y congelar cambios funcionales.
2. Registrar archivos 001–017 y checksums de sus contenidos en un manifiesto; inspeccionar dependencias de extensión, Auth, funciones, políticas y triggers.
3. Planear versiones de migración **anteriores o compatibles** con el orden requerido por 014–017 en el destino nuevo, sin alterar el historial del proyecto antiguo. No inventar versiones que aparenten haber sido aplicadas en el remoto. Generar los archivos nuevos mediante la CLI y validar la correspondencia de contenido.
4. Completar o justificar expresamente cobertura de seguridad para 010; revisar pruebas existentes 001–017.
5. Exportar un inventario de configuración (Auth, redirect URLs, API, RLS, funciones y extensiones), sin almacenar secretos en GitHub. Los datos de prueba no necesitan conservarse, pero el esquema y configuración sí deben poder reproducirse.

**Salida A:** manifiesto de versiones y dependencias revisado, sin cambios remotos.

### Fase B — entorno aislado y ejecución
1. Preferencia: stack Supabase local (Docker + CLI verificada mediante `--help`) o proyecto nuevo *solo tras confirmar coste*. Una rama Supabase del proyecto existente podría heredar un estado no limpio y no es necesariamente sustituto.
2. Aplicar 001–017 en orden sobre una base nueva **con Auth y extensiones compatibles**.
3. Ejecutar tests SQL sobre datos sintéticos y cubrir 010 si procede.
4. Comparar catálogos finales de tablas, columnas, restricciones, índices, funciones, triggers, policies, grants y extensiones con el remoto. Explicar diferencias intencionales, incluida la función `rls_auto_enable`.
5. Validar tablas de migraciones y que un nuevo arranque/replay sea reproducible.

**Salida B:** instalación limpia probada, reporte de diff y tests, sin modificar el remoto.

### Fase C — elección del destino y aprobación explícita antes de borrar
1. Recomendar mantener el proyecto antiguo intacto hasta verificar el destino. Si el destino es proyecto nuevo, obtener precio real y consentimiento ante posibles cargos.
2. Documentar cómo actualizar `VITE_SUPABASE_URL` y la **clave pública**, y cualquier redirect/Auth; nunca guardar secretos.
3. Confirmar un plan de retorno: conservar configuración y fuente de SQL; si se quiere descartar todos los datos de prueba no es obligatorio importarlos, pero documentar la pérdida irreversible.
4. Presentar listado exacto de operaciones destructivas, recursos afectados y validaciones previas. Pedir aprobación específica para esas operaciones.

**Punto de parada:** sin consentimiento final, no borrar datos ni usuarios ni historial.

### Fase D — regresión final
- Crear dos usuarios ficticios y comprobar creación de perfiles y espacios.
- Invitaciones de un solo uso, expiración y limitación de intentos.
- RLS con usuarios distintos, aislamiento de movimientos, presupuestos y compras; probar miembros de espacio compartido.
- Obligaciones, ahorros, compras diferidas, abonos, auditoría, idempotencia y cierres mensuales.
- Supabase Advisors: revisar `SECURITY DEFINER`/permisos y Auth, resolver advertencias relevantes.
- GitHub Actions exitoso en commit final, PWA probada y banderas de funciones explícitas.

### Fase E — integración
- Solo si A–D concluyen satisfactoriamente, preparar PR `feature/ux-redesign-v2` → `main`.
- El merge de código **no** sincroniza por sí mismo el esquema de Supabase.
- La publicación a usuarios reales y eliminación del entorno viejo son decisiones separadas.

## Acciones prohibidas hasta concluir fase B y obtener aprobación específica
- `supabase db reset --linked`, `supabase db push --linked`, `supabase migration repair`, borrar `auth.users`, `DROP SCHEMA`, borrar proyecto, o editar `supabase_migrations.schema_migrations`.
- Cambiar directamente en `main` o escribir claves de servicio en el repositorio.
- Confundir un `BEGIN/ROLLBACK` de pruebas con una restauración verificada.

## Referencias oficiales
- https://supabase.com/docs/reference/cli/supabase-migration-new
- https://supabase.com/docs/reference/cli/supabase-db-reset
- https://supabase.com/docs/guides/local-development/cli-workflows
- https://supabase.com/docs/guides/platform/backups
