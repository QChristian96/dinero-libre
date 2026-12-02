# Dinero Libre 2.0 — contrato de experiencia (UX)
  
Estado: **prototipo visual interactivo aprobado por el propietario del proyecto** (diciembre de 2026).  
Rama de integración: `feature/ux-redesign-v2`. La rama `main` permanece como versión estable.

## Dirección del producto
- **Visual:** reproducir el segundo mockup aprobado: fondo `#f7f9fe`, tarjeta principal azul marino `#15283e`, acentos menta, tarjetas blancas redondeadas, jerarquía de importes y pequeños iconos pastel.
- **Interacción:** preservar la facilidad de Plata: navegación inferior con tres destinos (**Inicio**, **Movimientos**, **Plan**) y botón flotante **+** abajo a la derecha, hojas inferiores deslizantes, gestos táctiles y retroalimentación breve.
- **Móvil primero**, controles cómodos de tocar, soporte de zonas seguras y desplazamiento natural. Escritorio conserva un ancho legible; no obliga a reproducir un marco de teléfono.
- **Revelación progresiva:** los campos raros viven bajo «Más opciones»; la primera visita no exige aprender sobre categorías, RLS, presupuesto o conciliación.
- **Accesibilidad:** foco visible, botones con nombres claros, contraste y `prefers-reduced-motion`. Ninguna acción depende exclusivamente de animaciones.

## Recorridos aprobados

| Caso | Recorrido mínimo esperado | Condición funcional |
| --- | --- | --- |
| Gasto diario | `+` → **Gasto** → importe, categoría sugerida → **Guardar** | registrar solo una transacción real; edición/autoría existentes se respetan |
| Ingreso | `+` → **Ingreso** → importe y categoría sugerida → **Guardar** | contabilizar ingreso en el espacio seleccionado |
| Nueva obligación | Plan → **Obligaciones** → **+ Nueva** → nombre, monto, día → **Agregar** | modalidad mensual por defecto; variable y vigencia en opciones; **no** crea gasto aún |
| Pagar obligación | Inicio o Plan → **Pagar** → **Sí, ya pagué** | usar el flujo existente, idempotencia y controles de duplicados; tarjeta/vínculo manual sigue en opciones |
| Importe variable | obligación de luz/agua → ajustar solo monto del período al pagar | no reescribir el importe de referencia de meses posteriores |
| Ahorro | Plan → **Ahorro** → configurar/modificar reserva mensual | no contabilizar la reserva como gasto; **metas individuales todavía pendientes** |
| Presupuesto | Plan → **Presupuesto** → guardar importe mensual | no alterar saldo acumulado ni duplicar reservas |
| Espacios compartidos | perfil/ajustes → espacio actual / seleccionar / invitar | mantener membresías y permisos RLS sin mostrar esta complejidad en Inicio |

## Correspondencia con implementación actual
- `src/App.tsx`: composición, navegación, Inicio, movimientos y modal rápido.
- `src/components/RecurringExpensesPanel.tsx`: creación de obligaciones y pagos; reutilizar `useRecurringExpenses`.
- `src/components/MonthlySavingsPanel.tsx`, `src/components/BudgetPanel.tsx`, `src/components/CategoryBudgetsPanel.tsx`: mantener comportamiento real; reorganizar bajo Plan.
- `src/components/SpacesPanel.tsx`: mover a menú de perfil, sin perder gestión del espacio.
- `src/hooks/*`, `src/lib/*`, `supabase/migrations/*`: **sin reemplazo por la lógica del prototipo**. La UI debe usar los servicios reales existentes.
- La pantalla de inicio aprobada muestra «Te queda este mes», pero antes de enlazar datos reales hay que decidir y etiquetar correctamente si el importe es **presupuesto restante**, **dinero libre estimado** o **saldo acumulado**. No son equivalentes.

## Reglas innegociables
1. Jamás crear gastos reales automáticamente al *crear* una obligación. Solo al confirmar un pago.
2. No duplicar gasto si un movimiento ya se vinculó al pago; el pago de tarjeta y el de efectivo son excluyentes por período.
3. Mantener separación por espacio, autoría, RLS y datos históricos.
4. Los importes se calculan en céntimos; evitar operaciones financieras con float.
5. Los estados vencidos/pendientes deben persistir al pasar de mes; no hacer desaparecer deuda histórica por usar la próxima fecha de vencimiento.
6. La interfaz debe explicar qué se descuenta y por qué. Nunca presentar una estimación como saldo bancario real.
7. Migraciones y cambios de datos, solo si una nueva necesidad comprobada lo exige.

## Fases de integración (sin sustituir el funcionamiento actual)
1. **Preparación:** rama separada, contrato UX y tokens compartidos (este commit).
2. **Navegación y apariencia:** composición móvil + Inicio, conservando rutas y carga de datos actuales.
3. **Registro rápido:** el FAB contiene solo Gasto e Ingreso; formularios conectados a los hooks actuales, con pruebas.
4. **Obligaciones:** alta en una pantalla, pago simplificado, variable y control de duplicados.
5. **Planificación:** metas/ahorro y presupuestos presentados con la jerarquía aprobada.
6. **Validación:** móvil, escritorio, accesibilidad, regresión financiera y conciliación.

## Criterios de aceptación inicial
- El usuario puede registrar una obligación nueva con nombre, monto y vencimiento desde Plan → Obligaciones → **+ Nueva**, en un formulario breve.
- El inicio muestra próximos pagos accionables, no solo un importe agregado.
- Las acciones frecuentes requieren como máximo dos pantallas principales (excluyendo la entrada de datos).
- Los estados de carga/errores son explícitos; la UI no simula guardados.
- Animaciones cortas y coherentes; reducción de movimiento cuando el sistema lo solicita.
- Todas las pruebas financieras y de seguridad existentes continúan pasando.

## Referencias visuales
- Mockup aprobado: segundo diseño de Dinero Libre 2.0 (con Inicio, registro rápido, nueva obligación, detalle/pago, Plan, Movimientos).
- Prototipo interactivo aprobado: `Dinero_Libre_2_0_Prototipo_Visual_Interactivo.html`, entregado y probado en la conversación del diseño.
- Es una referencia de aspecto e interacción, **no** una fuente de lógica financiera ni credenciales.
