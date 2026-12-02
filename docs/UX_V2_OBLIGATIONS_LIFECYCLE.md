# Dinero Libre 2.0 — obligaciones fáciles, historial inmutable

Estado (diciembre de 2026): **decisiones UX y diseño propuesto**. El borrado protegido, el filtro Archivadas y los avisos de nombre duplicado ya están en la rama de UX. La modalidad de **un solo mes** quedó implementada en código bajo bandera, pendiente de aplicar y verificar la migración 014. El versionado histórico de nombre/importe previsto/día de vencimiento ya está implementado tras la migración 015 y la fecha de finalización tras la 014; ambos flujos deben validarse desde la interfaz antes de considerarlos finalizados.

## Casos cotidianos
1. **Internet S/ 90 todos los meses:** crear una vez con nombre, monto y día. Después pagar desde Inicio.
2. **Luz S/ 85 noviembre, S/ 104 diciembre:** elegir **importe variable** y cambiar solo el monto del período. No actualizar el importe original por cada factura.
3. **Pago extraordinario de diciembre:** registrar una obligación **Solo este mes**; no debe reaparecer en enero.
4. **Suscripción cancelada desde enero:** elegir **Dejar de usar** con mes efectivo de cierre, sin borrar el historial del año anterior.
5. **Obligación errónea sin pagos:** permitir **Eliminar definitivamente** mediante confirmación. Si existen vínculos de efectivo o tarjeta, la base debe rechazar la eliminación.
6. **Dos obligaciones «Internet»:** mostrar advertencia discreta; permitir continuar porque podrían ser direcciones o espacios distintos.
7. **Cientos de obligaciones archivadas:** ocultarlas de Pendientes, Pagadas y Todas; verlas solo en el filtro **Archivadas**. Mantener búsqueda posterior por nombre.

## Regla de integridad temporal
- **Pago real**: immutable historical transaction/credit-card entry + enlace al período. Cambiar el referencial nunca reescribe ese pago.
- **Importe previsto por período**: `recurring_expense_monthly_amounts` (migración 011) ya soporta una cifra específica de un mes para obligaciones variables. No se altera después de enlazar un pago.
- **Configuración recurrente actual**: `recurring_expenses` tiene `name`, `planned_amount`, `due_day`, `amount_mode`, `starts_on` e `is_active`. Hoy un cambio del nombre, día o monto base puede proyectarse retrospectivamente en vistas de meses pasados aunque los pagos reales permanezcan intactos.
- Para preservar **configuración histórica** se requiere versionado por intervalo efectivo o eventos mensuales con fecha de vigencia. **No editar ni recalcular meses cerrados usando solo el estado actual**.

## Diseño pendiente (antes de migrar)
- Alta compacta: **Qué pagar**, **importe**, **fecha**. Conmutador por defecto **Cada mes**; alternativa **Solo este mes** en opciones de presentación, sin formulario distinto.
- Una obligación mensual debería tener `starts_on` y `ends_on` (fin del último mes vigente) u ocurrencias efectivas. `is_active` solo expresa el estado actual y no debe utilizarse para reconstruir estados históricos.
- Para obligaciones de un mes, un registro específico de período —o un intervalo con inicio y fin iguales— debe indicar que **no** hay generación de meses futuros.
- Edición: **Solo este mes** o **Desde el próximo mes**. La primera utiliza un override por mes; la segunda crea una nueva versión de configuración efectiva, sin sobrescribir la anterior.
- Para anular una obligación **Dejar de usar** pedirá confirmación con efecto futuro; los meses con pagos y la configuración anterior deben seguir consultables.
- No borrar ni reescribir pagos, vínculos, conciliaciones o consumos de tarjeta asociados.
- Las políticas RLS y funciones SECURITY DEFINER deben exigir membresía del espacio y preservar idempotencia/serialización de operaciones.

## Riesgos que deben resolverse antes de crear migración
- El enlace de tarjeta `credit_card_recurring_expense_payments` y el de efectivo `recurring_expense_payments` restringen el borrado padre. Una eliminación solo debe completar si no hay vínculos históricos.
- Las reservas de `useFreeMoney` deben distinguir mensual, extraordinario, inactivo y fecha efectiva sin descontar dos veces.
- El pago hecho en un período pasado debe conservar importe, fecha y categoría reales.
- Cambios concurrentes de espacio compartido necesitan bloqueo/validación en DB, no solo avisos del cliente.
- Una obligación archivada con pagos del pasado debe seguir apareciendo en su historial, aunque no ocupe espacio en las listas de gestión cotidiana.
- Probar enero/diciembre, día 29/30/31, cambio de mes, cierre de año y meses sin factura.

## Aceptación de la primera entrega
- [x] Filtro **Archivadas** separado de las vistas de uso cotidiano.
- [x] Acción **Dejar de usar / Volver a usar** conservando el comportamiento actual de `is_active`; *aún no es fin de vigencia histórico*.
- [x] **Eliminar definitivamente** intenta borrar solo la configuración; FK protege obligaciones con pagos vinculados y reporta la restricción.
- [x] Aviso no bloqueante en alta rápida y formulario completo por nombre equivalente.
- [x] UI de obligación **Solo este mes** con bandera `VITE_RECURRING_END_MONTH_ENABLED=true` (requiere migración 014 aplicada y probada).
- [x] Límite de vigencia `ends_on` para nuevas obligaciones de un mes y protección de pagos posteriores; migración preparada, no aplicada.
- [x] Versionado por período de nombre/día/importe base con 015; disponible en el código con bandera y pendiente de pruebas de interfaz.
- [ ] Verificar en la UI los cambios **Solo este mes / Desde este mes** junto con pagos fijos en efectivo y TC.
- [x] Prueba SQL transaccional 014/015 con rollback en el remoto; la segunda incluye pagos fijos en efectivo y TC y la prohibición de cambios en meses pagados.
- [ ] Validación manual de la UI móvil y escritorio; GitHub Actions ejecuta build, lint y tests financieros.

## Validación manual de la entrega
1. Crear dos obligaciones con igual nombre y comprobar aviso antes de guardar (sin prohibición artificial).
2. Crear una obligación de prueba **sin pagos**, elegir ⋯ → Eliminar definitivamente → confirmar. Debe desaparecer sin eliminar transacciones ajenas.
3. Crear otra, pagarla mediante el flujo de prueba, elegir eliminar: debe mostrar que no se puede borrar por su historial. Usar **Dejar de usar**, verificar que solo aparece en Archivadas.
4. Reactivar desde Archivadas; vuelve a las vistas normales según el filtro.
5. Crear luz variable, definir importe mensual en mes A y en mes B, comparar ambos; tras pagar mes A no modificar su importe histórico.
6. Revisar los mensajes y estados en un espacio compartido con permiso adecuado.
