# Dinero Libre 2.0 — criterio de cierre (diciembre de 2026)

Rama: `feature/ux-redesign-v2` · principal estable: `main`.  
Estado: **candidato a validación**, NO se considera publicado ni completamente probado.

## Qué ya está implementado
- [x] Inicio simplificado (disponible estimado, pendientes, gastos por categoría y movimientos).
- [x] «Gastos del mes» simplificado a «¿En qué gastaste?»: total e importes en soles como información principal; una sola categoría se explica sin un 100% ambiguo. No se alteraron consultas ni cálculos financieros.
- [x] Navegación móvil Inicio / Movimientos / Plan, con FAB inferior derecho.
- [x] FAB abre solo **Gasto** e **Ingreso** (operaciones frecuentes).
- [x] Plan > Obligaciones: **Pagar** abre hoja de pago rápido. **Nueva** usa alta compacta. Pago por lotes queda como opción secundaria.
- [x] Plan > Ahorro: reserva mensual con vista de importe y un formulario corto.
- [x] Obligaciones: advertencia de nombre parecido, filtro **Archivadas**, reactivación, y eliminación protegida por FK de pagos.
- [x] Código de **Solo este mes** bajo `VITE_RECURRING_END_MONTH_ENABLED`; la migración 014 está aplicada, aún pendiente de validar en la interfaz.
- [x] Cálculo de reserva deja de considerar obligaciones fuera de su vigencia cuando está habilitada la bandera.
- [x] GitHub Actions: lint, build, tests financieros automáticos en la rama.
- [x] Versionado de nombre, importe base y vencimiento por **solo este mes** o **desde este mes** preparado en código detrás de `VITE_RECURRING_CONFIGURATION_VERSIONS_ENABLED`. Migración 015 aplicada y SQL de pagos en efectivo/TC verificado con ROLLBACK.

## Auditoría de cierre — 02/12/2026
- [x] Inspección remota sin mutación: 2 espacios personales, 1 compartido y 4 membresías; RLS habilitado en las 9 tablas auditadas.
- [x] Prueba de permisos con ambas identidades de prueba: los espacios personales, sus presupuestos y sus movimientos no son visibles desde la otra cuenta (BEGIN/ROLLBACK).
- [x] Corrección de presupuesto global y por categoría: validan la selección `espacio:mes`, bloquean escrituras desde estado anterior y limpian datos al cambiar período. El formulario global se reinicia al cambiar de selección.
- [x] Revisados 29 objetos principales relacionados con migraciones 001–013: todos existen en remoto; **la equivalencia completa del esquema sigue sin demostrarse**.
- [ ] Reconciliar historia 001–013 **solo después** de comparar el esquema completo y verificar un respaldo restaurable. No usar `db push` ni reparar el historial a ciegas.
- [ ] Revisar advertencias de Supabase Security Advisors (función de evento `rls_auto_enable`, SECURITY DEFINER, configuración Auth) antes de publicación.
- [x] **Prueba manual confirmada por el propietario:** presupuestos globales y por categoría al cambiar entre diciembre y enero, espacio personal y compartido, y protección frente a guardados desde formularios del período anterior (02/12/2026).
- [ ] Regresión manual completa de movimientos entre espacios: alta, edición, eliminación y saldo con dos miembros; no queda cubierta por la prueba de presupuestos.
- [ ] Definir correcciones de compras que ya tienen abonos, preservando movimientos de efectivo.
- [x] Informe consolidado: `docs/UX_V2_PRE_RELEASE_AUDIT.md`.

## Bloqueos para cerrar o fusionar a main
- [x] GitHub Actions validó lint, build y tests financieros también en la evolución con 015 (run 46826266430, commit e1861cc). **Comprobar nuevamente los últimos commits documentales y del hook antes de fusionar**.
- [ ] Probar mobile (400 × 832 y 360 × 740) y desktop. Revisar FAB, formularios, cierre de modal, navegación al cambiar de mes y espacio.
- [x] Pruebas unitarias de movimientos separan ingresos/gastos por mes y conservan correcciones de gastos de tarjeta con signo.
- [ ] Validar **Gasto/Ingreso** manualmente: efectivo/débito y tarjeta (si habilitada), categorización, edición, duplicados y resultados de saldo.
- [ ] Validar obligaciones en espacio de prueba: alta, pago fijo y variable, histórico, bloqueo de pago duplicado, archivado y eliminación sin historial.
- [x] Pruebas unitarias de **Ahorro**: reservar reduce disponible sin crear gasto, no se arrastra a otro mes y un pago de obligación no se cuenta dos veces (GitHub Actions, sujeto a último run verde).
- [ ] Confirmar manualmente en la aplicación que crear/modificar/eliminar reserva solo altera el mes seleccionado y nunca genera movimiento real.
- [ ] Ejecutar la regresión SQL completa de seguridad de migraciones 001–013 **en un entorno de pruebas**; no se ejecuta con `npm run build`.
- [x] Se aplicó la migración 014 directamente al Supabase remoto **dinero-libre** con autorización explícita del propietario (versión remota `20261202060224`). Se ejecutó la prueba SQL transaccional 014 terminando en `ROLLBACK`, sin errores; recuentos de datos sin variación.
- [ ] Probar desde la aplicación con `VITE_RECURRING_END_MONTH_ENABLED=true`, especialmente alta y pago de una obligación de un mes, sin confundirla con la migración de base.
- [ ] Validar el flujo completo desde la UI para una obligación de diciembre 2026, ausencia en enero 2027, cierre desde el próximo mes y un pago con tarjeta. La prueba SQL 014 cubrió efectivo, fechas y rechazo fuera de vigencia; todavía falta la validación TC y de interfaz.
- [x] El propietario confirmó la prueba funcional exitosa del versionado temporal de obligaciones con banderas locales activadas. Las pruebas SQL 015 de efectivo/TC siguen verdes.
- [x] PWA: build validado automáticamente (manifiesto, íconos PNG y maskable, precache, y política de actualizaciones manuales) en run 46832503940.
- [x] El propietario confirmó la instalación, el funcionamiento sin conexión y la reconexión de la PWA, así como el registro de gasto/ingreso tras volver en línea.
- [ ] **Aún falta** probar la actualización de versión en el mismo origen con formulario abierto (Actualizar / Más tarde), y la navegación en varios tamaños de pantalla; ver `docs/PWA_RELEASE_VALIDATION.md`.
- [ ] Revisar rendimiento en red móvil y refrescos redundantes de Supabase (captura DevTools mostró múltiples consultas y una respuesta 409 durante una operación anterior; investigar antes de release si se repite).
- [ ] Revisar el historial entre meses: los pagos reales no deben reescribirse ni mostrarse como deuda nueva.

## Revisión de movimientos y tarjeta
- [x] Inspección de la ruta de ingresos/gastos: normalización por mes, correcciones de tarjeta, movimientos con categoría y exclusión de pagos al banco en estadísticas. Existen pruebas automatizadas en `tests/movements.test.ts` y `tests/creditCard.test.ts`.
- [x] Corregido el manejo de `23505` al insertar un movimiento: solo un reintento idéntico cuenta como éxito; una clave reutilizada con información distinta muestra un error.
- [ ] Regresión de usuario en interfaz: nuevo ingreso, nuevo gasto, editar, repetir envío y cambiar de espacio. Confirmar que el resumen y el disponible no duplican importes.
- [ ] Regresión de tarjeta desde interfaz con datos de prueba: consumo, corrección, pago parcial, deuda y saldos; las pruebas unitarias/SQL no sustituyen esta comprobación.

## Correcciones del cierre posterior a 015
- [x] El formulario de Ahorro se reinicia cuando cambia el mes o espacio; el hook rechaza cambios si el período cargado no coincide con la selección activa.
- [x] Añadida regresión unitaria para ahorros, resumen mensual y pagos vinculados (archivo `tests/savingsAndMovements.test.ts`).
- [ ] Prueba manual de Ahorro: cambiar de mes durante edición, reservar, modificar, quitar y comprobar movimiento real nulo.
- [ ] Prueba manual de alta/edición de movimientos con otro miembro del espacio.
- [x] Actualizaciones de PWA cambiadas de `autoUpdate` a `prompt`: aviso discreto «Actualizar / Más tarde» para no perder formularios financieros.
- [ ] Validación real de PWA en móvil/escritorio, instalación, actualización y aviso sin conexión.

## Compras «Lo pagaré después» (migración 016)
- [x] Modelo separado de tarjeta avanzada: `deferred_purchases` + `deferred_purchase_payments`, con RLS, pagos parciales atómicos e idempotencia.
- [x] Migración 016 aplicada directamente al proyecto Supabase conectado `dinero-libre` con autorización previa. Versión remota `20261202080322`.
- [x] SQL de seguridad 016 probado con transacciones `BEGIN/ROLLBACK` antes y después de aplicar: pagos parciales, total, sobrepago, pagos futuros, reintentos, inmovilidad de abonos, y acceso denegado a otros espacios. Sin datos ficticios persistentes.
- [x] React: «Con mi dinero» / «Lo pagaré después» dentro del formulario actual; lista de compras pendientes en Plan → Obligaciones, con abonos desde una única ventana; operaciones ocultas bajo `VITE_DEFERRED_PURCHASES_ENABLED`.
- [x] El gasto a crédito se reconoce en la fecha de compra, mientras que el abono afecta efectivo y deuda. Los abonos se excluyen de la vista estadística para no contabilizarlos dos veces.
- [x] **Prueba local confirmada por el propietario**: flujo «Lo pagaré después» con alta, abono parcial, abono completo y verificación de que el gasto no se duplica (02/12/2026).
- [ ] **Despliegue público pendiente**: confirmar además cambio de mes/espacio, compra en Alimentación, correcciones y disponible tras cada paso. No activar la bandera pública hasta completar estas verificaciones.
- [x] Corrección y anulación **solo para compras sin abonos**, con razón obligatoria, auditoría de antes/después y estado anulado (migración 017). Compras con abonos siguen bloqueadas para evitar distorsionar efectivo/deuda.
- [x] Migración 017 aplicada al Supabase autorizado `dinero-libre`, versión `20261202083157`. Pruebas SQL con ROLLBACK realizadas antes y después: corrección, anulación, auditoría inmutable, prohibición si existen pagos y permisos entre espacios.
- [x] React muestra opciones únicamente dentro del detalle, no en las filas. Incluye historial consultable y apartado secundario de anuladas, bajo `VITE_DEFERRED_CORRECTIONS_ENABLED`.
- [x] **Prueba funcional confirmada por el propietario (02/12/2026):** corregir S/ 200 a S/ 150, cambiar categoría, revisar saldo y gastos, anular una compra sin abonos, consultar historial y comprobar el bloqueo de corrección con abonos.
- [ ] Definir recuperación segura de errores en compras que ya tienen abonos (reversiones), sin cancelar directamente movimientos de efectivo.
- [ ] El módulo avanzado de tarjeta permanece desactivado; no eliminar tablas ni código de tarjeta.
- [ ] No ejecutar `db push` indiscriminadamente: el historial remoto registra 014–017, pero falta conciliar 001–013.

## Pendientes de producto que NO deben pasar inadvertidos
1. **Versionado efectivo de nombre, monto base y día de vencimiento**: incorporado en la migración 015 y conectado al frontend bajo bandera, pendiente de validación manual de pantalla. Las ediciones históricas anteriores a 015 no pueden reconstruirse; `is_active` tampoco tiene historial retroactivo.
2. **Finalización de obligación «Desde el próximo mes»**: preparada en la UI con `ends_on` y bandera 014; pendiente de pruebas y despliegue. `is_active` sigue sin reconstruir las desactivaciones antiguas.
3. **Metas de ahorro individuales**: pendiente, distinto de la reserva global `monthly_savings`. No llamarlas metas en la UI hasta modelar su relación con el saldo y las reservas.
4. **Atrasos de meses anteriores**: Inicio presenta los pendientes del mes seleccionado; no consolida una cartera de deudas históricas. No perderlos silenciosamente al cambiar el mes.
5. **Pantalla de obligaciones**: mejoras visuales adicionales expresamente pospuestas por el propietario; funcionalidad e integridad tienen prioridad.

## Seguridad de migraciones
- La migración `014_recurring_expense_end_month.sql` exige 010, 011 y 012. **Confirmado: aplicada en el proyecto conectado `dinero-libre`**. Sus tablas dependientes existen; la migración se registró en el historial del servidor, pero el historial previo 001–013 sigue sin aparecer como migraciones administradas.
- En la rama, el frontend tiene **desactivada** la función mientras `VITE_RECURRING_END_MONTH_ENABLED` no sea `true`. La base ya admite `ends_on`, pero debe probarse la interfaz antes de llevar la nueva bandera al despliegue público.
- 014 y 015 están aplicadas directamente al proyecto remoto con autorización. Sus pruebas SQL pasaron bajo BEGIN/ROLLBACK y verificaciones posteriores, pero siguen pendientes las pruebas funcionales de la interfaz.
- Nunca ejecutar pruebas de rollback contra producción, y no limpiar datos al validar sin aprobación explícita.
- Las migraciones 014 y 015 se aplicaron con autorización previa para trabajar directamente en el proyecto remoto `dinero-libre`; `main` y las credenciales no se modificaron. Versiones registradas: `20261202060224` y `20261202063923`.
- **Historial remoto**: `supabase_migrations.schema_migrations` muestra 014 y 015, pero **no 001–013**. No ejecutar `db push` sin reconciliar esta diferencia. No se generó ni verificó un backup restaurable con las herramientas conectadas.
- No existe rama de desarrollo Supabase conectada al proyecto. Las pruebas 014/015 se ejecutaron en transacciones con ROLLBACK sobre la base remota bajo autorización, y se revisó la conservación de datos; no existe sustituto de una prueba integral con cliente y respaldo.

## Comandos locales (Git Bash)

```bash
cd /d/PROYECTOS/DineroLibre
git switch feature/ux-redesign-v2
git pull --ff-only origin feature/ux-redesign-v2
npm ci
npm run lint
npm run build
node --test tests/*.test.ts
npm run dev
```

## Criterio de aceptación final
No fusionar ni desplegar hasta que **todos los bloqueos obligatorios** estén confirmados. 
Si se decide publicar un alcance menor, marcar los puntos no incluidos explícitamente como diferidos y no activar funciones dependientes de migraciones no verificadas.


## Actualización de aceptación manual — 02/12/2026 (confirmación posterior)
- [x] Presupuestos globales y por categoría: cambio de diciembre/enero y personal/compartido sin guardar datos del período anterior.
- [x] Ingresos y gastos: pruebas de separación por espacios y meses, sin duplicados ni mezclas en estadísticas, confirmadas por el propietario. Esta prueba no sustituye una regresión específica de edición/eliminación concurrente con dos usuarios.
- [x] «Lo pagaré después»: pruebas manuales de compra, abonos, meses y aislamiento entre espacios, confirmadas por el propietario. La corrección de compras con abonos sigue bloqueada por diseño y requiere procedimiento futuro de reversión segura.
- [x] PWA: aviso de nueva versión en el mismo origen, formulario sin guardar conservado, «Más tarde» sin recarga y «Actualizar» con nueva versión funcionando; confirmado por el propietario. El resto de pruebas de responsividad/rendimiento y caché en dispositivos reales permanece sujeto al checklist específico.
- [ ] Bloqueantes técnicos todavía sin cerrar: comparación reproducible del esquema 001–017 en entorno aislado, respaldo restaurable y conciliación 001–013; revisión de permisos de `public.rls_auto_enable()` y advertencias de Auth; regresiones de seguridad pendientes. No ejecutar `db push` ni `migration repair` remotamente sin aprobación.
- [ ] Decisión final de merge y publicación, tras actualizar CI sobre el commit definitivo.
