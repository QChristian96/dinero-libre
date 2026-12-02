# Auditoría previa a publicación — Dinero Libre 2.0

Fecha de revisión: 2026-12-02. Rama: `feature/ux-redesign-v2`.
No fusionar a `main` ni activar banderas públicas por el resultado de esta revisión.
Proyecto Supabase inspeccionado: `inkosbmzpxkzkdahwxjx` (`dinero-libre`).

## 1. Cambios implementados en esta revisión
- Los hooks `useBudget` y `useCategoryBudgets` ahora almacenan explícitamente
  la selección `espacio:mes`, no exponen valores de otra selección mientras cargan,
  y rechazan guardar/eliminar si el estado cargado está desactualizado o tiene error.
- El formulario `BudgetPanel` se reinicia al cambiar espacio o mes, como ya
  ocurría con ahorro y presupuestos por categoría.
- Se amplían pruebas automáticas para compras a crédito entre meses y espacios,
  abonos de diciembre y enero, y separación de gastos por espacio.

## 2. Auditoría de aislamiento
- Estado remoto al revisar: **2 espacios personales, 1 espacio compartido,
  4 membresías**.
- 9 de 9 tablas del conjunto financiero/identidad auditado tienen RLS habilitado:
  `budgets`, `category_budgets`, `monthly_savings`, `transactions`,
  `deferred_purchases`, `deferred_purchase_payments`,
  `deferred_purchase_changes`, `recurring_expenses` y `space_members`.
- Prueba temporal `BEGIN / SET LOCAL ROLE authenticated / ROLLBACK` con
  ambos usuarios de prueba: ninguno pudo consultar el espacio personal ajeno,
  sus movimientos, presupuestos globales ni presupuestos por categoría.
- Esta comprobación no reemplaza pruebas manuales en el **espacio compartido**,
  especialmente edición concurrente, retiro de miembros y cambio rápido de selección.

## 3. Migraciones de Supabase
- Historial remoto observado:
  - `20261202060224` — `recurring_expense_end_month` (014)
  - `20261202063923` — `recurring_expense_configuration_versions` (015)
  - `20261202080322` — `deferred_purchases` (016)
  - `20261202083157` — `deferred_purchase_corrections` (017)
- Los archivos históricos 001–013 existen en el repositorio, pero **no aparecen
  como versiones aplicadas** en el historial remoto.
- Consulta de catálogo de solo lectura: **29/29** objetos principales
  seleccionados de 001–013 presentes (tablas y funciones). Esto NO comprueba
  igualdad de definiciones SQL, triggers, políticas, constraints, índices ni
  contenido de las migraciones antiguas.
- **No se ejecutó `db push`, `db reset`, `migration repair` ni se insertó
  ninguna versión manualmente en `supabase_migrations.schema_migrations`.**
- Antes de normalizar historial: confirmar respaldo restaurable, reconstruir
  ambiente local/aislado con migraciones 001–017, comparar esquema y seguridad
  con remoto, revisar diferencias y seleccionar estrategia de conciliación
  revisada y explícitamente aprobada. No marcar migraciones antiguas como
  aplicadas basándose solamente en la presencia de objetos.

## 4. Observaciones de seguridad que requieren revisión
- Advisors señalan una advertencia sobre `public.rls_auto_enable` como
  SECURITY DEFINER con EXECUTE para `anon`. La función es un **event trigger**
  que activa RLS ante CREATE TABLE; confirmar necesidad y exposición real,
  sin asumir explotación ni retirar permisos a ciegas.
- Advisors también señalan funciones SECURITY DEFINER ejecutables por
  `authenticated`. Las RPCs financieras usan validación de `auth.uid()`
  y membresía; verificar cada ruta autorizada en la regresión de seguridad.
- Protección frente a contraseñas filtradas aparece como advertencia de Auth;
  revisar configuración según plan/entorno.
- Las tablas `space_invitations` y `space_invite_attempts` tienen RLS
  habilitado pero sin políticas: revisar si esto es intencional por el acceso
  exclusivamente mediante RPCs privilegiadas.

## 5. Aceptación de lanzamiento pendiente
- [ ] Prueba manual: presupuesto global y por categoría, cambiando
  **espacio personal → compartido → personal**, y **diciembre → enero**.
  Intentar editar un formulario, cambiar de selección y guardar:
  no debe modificarse la selección anterior.
- [ ] Prueba manual: ingresos/gastos normales en cada espacio, y ausencia
  de duplicados en disponible y estadísticas.
- [ ] Prueba manual: «Lo pagaré después» y corrección en espacio compartido;
  verificar que un usuario sin membresía no puede abrir datos ajenos.
- [ ] Prueba manual: revisar vencimiento y deuda al cambiar entre meses
  y en compras de Alimentación.
- [ ] PWA: dos versiones en el mismo origen, actualización diferida y
  borradores sin pérdida.
- [ ] Regresión SQL 001–013 completa en entorno **aislado**.
- [ ] Conciliación de historial de migraciones 001–013 tras comparación
  de esquemas, con respaldo verificable.
- [ ] Definir procedimiento auditado para corregir una compra con abonos:
  no se permiten cambios destructivos; una reversión debe preservar
  movimientos de efectivo y trazabilidad.
- [ ] Revisión de hallazgos de seguridad y pruebas de rendimiento/red móvil.
- [ ] Decisión explícita de publicación y revisión final de `main`.

## 6. Qué se preservó
No se modificó ninguna tabla de negocio ni el historial de migraciones
durante esta revisión; solo se realizaron consultas de lectura y una prueba
de acceso con ROLLBACK. Se mantiene desactivado el módulo avanzado de tarjeta.
Los datos actuales del proyecto siguen siendo de prueba, pero no se limpiaron.
