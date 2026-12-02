# Validación manual — pago rápido de obligaciones (Dinero Libre 2.0)

**Ámbito:** rama `feature/ux-redesign-v2`, entorno de desarrollo, datos de prueba.  
**Ejecución:** pendiente de validación en navegador real por el propietario. No usar datos reales para esta primera prueba.

## Antes de empezar
1. `npm run build` y `npm run lint` deben concluir sin errores relacionados con el cambio.
2. Abrir Inicio en 400 × 832 y verificar que la tarjeta de obligaciones es seleccionable.
3. Utilizar un espacio de prueba. Confirmar que el mes seleccionado corresponde a los datos que se probarán.

## Casos
| Caso | Acción | Resultado esperado |
| --- | --- | --- |
| Pago fijo | Seleccionar obligación fija pendiente → **Sí, ya pagué** | Una única transacción real, un único vínculo al período, el saldo se recalcula |
| Pago variable | Seleccionar recibo de luz/agua variable → corregir monto → confirmar | El gasto registra el monto editado sin sobrescribir el importe referencial de otros períodos |
| Importe cero/inválido | Intentar `0`, texto o más de dos decimales en variable | Error visible, sin escritura |
| Confirmación doble | Pulsar dos veces o repetir mientras guarda | Solo un envío; se conserva la clave de idempotencia |
| Ya pagado con tarjeta | Abrir con estado desactualizado y preexistencia TC | Bloquear nuevo pago de efectivo; actualizar datos |
| Pago efectivo duplicado | Repetir el mismo período en dos pestañas | La RPC debe rechazar duplicación y no crear dos gastos |
| Categoría y fecha | Abrir **Fecha y categoría** y escoger valores válidos del período | Gasto con la clasificación y fecha elegidas |
| Mes histórico | Seleccionar otro mes y abrir obligación pendiente | Fecha dentro del mes seleccionado, sin alterar el mes actual |
| Error de sincronización | Simular fallo de actualización después del pago | Mensaje de pago ya registrado; reintento solo actualiza datos, no vuelve a crear gasto |
| Alternativa tarjeta | Elegir **Pagar con tarjeta o vincular un gasto anterior** | Abrir Plan → Obligaciones, conservar el flujo de pagos existente |
| UI móvil | Abrir/cerrar hoja, desplazarse, usar teclado | Control accesible, sin superposición con el FAB o la barra inferior |

## Protecciones implementadas
- Pago rápido solo para **efectivo/débito**; las alternativas avanzadas usan el flujo existente en Planificación.
- Antes de escribir, se consulta si existe vínculo con tarjeta si la función está habilitada.
- La RPC existente `record_recurring_expense_payments` registra y vincula el pago, conservando la idempotencia.
- El formulario retiene su clave durante los reintentos. Tras un éxito, cualquier reintento se limita a sincronizar datos.
- Si el usuario ya registró un movimiento del mismo pago, debe usar **vincular gasto anterior** en lugar de generar otro.

**Límite conocido:** la vista Inicio muestra pendientes del mes seleccionado, no consolida automáticamente atrasos de todos los meses anteriores. Una mejora posterior debe diseñar la gestión histórica explícita sin saltarse deudas antiguas.
