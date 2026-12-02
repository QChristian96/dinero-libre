# Dinero Libre

Dinero Libre es una PWA para administrar finanzas personales y compartidas: registra ingresos y gastos, organiza presupuestos, obligaciones recurrentes y reservas de ahorro, y muestra la disponibilidad mensual estimada de cada espacio.

**Probar la aplicación:** [https://dinero-libre.pages.dev](https://dinero-libre.pages.dev)

## Problema que resuelve

Llevar el control del dinero suele implicar separar gastos personales, gastos compartidos, pagos recurrentes, presupuestos y ahorro en varias herramientas. Dinero Libre reúne esos elementos en un mismo espacio para personas que quieren tener una lectura mensual más clara de sus ingresos, gastos y compromisos.

Está pensado como un proyecto de portafolio para personas que gestionan sus finanzas personales y para pequeños grupos que comparten un espacio financiero, como parejas o familias.

## Funciones implementadas

- Registro, inicio y cierre de sesión con correo y contraseña.
- Confirmación de correo y recuperación de sesión existente.
- Espacio personal automático por usuario.
- Espacios compartidos mediante códigos de invitación de un solo uso.
- Registro de ingresos y gastos reales en PEN.
- Categorías de ingresos y gastos.
- Historial de movimientos por espacio, con edición y eliminación limitada al autor.
- Presupuesto mensual global por espacio.
- Gastos fijos mensuales, estado pendiente/vencido/pagado y vínculo con gastos reales.
- Reserva mensual de ahorro.
- Indicador **Dinero Libre** como disponibilidad mensual estimada.
- Resumen mensual de ingresos, gastos y balance.
- MVP opcional de tarjeta de crédito con consumos, pagos, correcciones y deuda integrada, activable por bandera.
- PWA instalable en navegadores compatibles, Android y iPhone/iPad.

> Dinero Libre es una estimación mensual basada en los datos registrados; no representa un saldo bancario conectado.

## Stack

- React 19
- TypeScript
- Vite
- Tailwind CSS
- Supabase Auth
- Supabase PostgreSQL con Row Level Security (RLS)
- `vite-plugin-pwa` para manifest, iconos y service worker

## Arquitectura

```text
src/
├── components/   # Paneles y formularios de interfaz
├── hooks/        # Consultas y mutaciones a Supabase
├── lib/          # Cálculos financieros y cliente Supabase
└── App.tsx       # Composición de navegación y vistas

supabase/
├── migrations/   # Esquema, RLS, triggers y funciones SQL
└── tests/        # Pruebas SQL de seguridad transaccionales
```

Las migraciones separan perfiles, espacios, movimientos, presupuestos, obligaciones recurrentes y reservas de ahorro. Los cálculos monetarios del frontend trabajan con céntimos usando `bigint` para evitar errores de coma flotante.

## Seguridad

- Supabase Auth controla la identidad de cada usuario.
- PostgreSQL RLS aísla perfiles, espacios, movimientos, presupuestos, obligaciones y reservas por membresía de espacio.
- Los espacios compartidos permiten lectura a miembros autorizados; los movimientos solo pueden ser modificados o eliminados por su autor.
- Las invitaciones se almacenan como hash, caducan y son de un solo uso.
- El frontend utiliza únicamente la URL del proyecto y la Publishable Key de Supabase. No debe incluir claves `service_role` ni claves secretas.

## Ejecución local

### Requisitos

- Node.js 20 o superior.
- Un proyecto Supabase con las migraciones de `supabase/migrations` aplicadas.

### Instalación

```bash
npm install
```

Crea un archivo `.env.local` en la raíz del proyecto:

```env
VITE_SUPABASE_URL=https://tu-proyecto.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=tu_publishable_key
```

No publiques ese archivo ni reemplaces la Publishable Key por una clave administrativa.

El mes de inicio de obligaciones se activa solo después de aplicar
`supabase/migrations/010_recurring_expense_start_month.sql` y configurar:

```env
VITE_RECURRING_VALIDITY_ENABLED=true
```

Sin esa variable, la aplicación conserva el cálculo anterior y no consulta ni
envía `starts_on`. Con la bandera activa, una obligación antigua con inicio
desconocido (`starts_on = NULL`) mantiene exactamente la reserva precautoria
anterior: `NULL` significa fecha inicial desconocida, no obligación inexistente.
No se inventan atrasos históricos. Las obligaciones nuevas con `starts_on`
definido solo se reservan desde su mes de inicio.

Los importes previstos específicos de obligaciones variables se habilitan solo
después de aplicar `supabase/migrations/011_recurring_expense_monthly_amounts.sql`
y configurar:

```env
VITE_RECURRING_MONTHLY_AMOUNTS_ENABLED=true
```

Sin esa variable, la aplicación no consulta la tabla 011 y continúa usando
`planned_amount` como referencia para todos los meses.

La modalidad **Solo este mes** de Dinero Libre 2.0 depende de la migración
`supabase/migrations/014_recurring_expense_end_month.sql`. Esta migración agrega
`ends_on` y protege los períodos posteriores al fin de vigencia frente a pagos
con efectivo, con tarjeta y cambios de importes mensuales. No elimina ni
reescribe pagos existentes. **No habilitar antes de aplicar y probar la migración
en una base de desarrollo.**

Después de aplicar y verificar 014 (y las migraciones anteriores), configurar:

```env
VITE_RECURRING_VALIDITY_ENABLED=true
VITE_RECURRING_END_MONTH_ENABLED=true
```

Sin la nueva bandera, el frontend no consulta ni envía `ends_on`, y la opción
`Solo este mes` permanece oculta. El modelo de versionado de nombre, día de
vencimiento y otros atributos con vigencia temporal aún está pendiente; no
confundir un pago histórico inmutable con la versión histórica del formulario.

**Estado del proyecto remoto conectado (2 de diciembre de 2026):** la migración
014 ya fue aplicada con autorización del propietario en Supabase `dinero-libre`,
versión remota `20261202060224`. Se ejecutó el archivo SQL de pruebas 014
dentro de una transacción con `ROLLBACK`: los 14 registros de obligaciones y
13 vínculos históricos existentes permanecieron sin cambios; no quedaron datos
ficticios de la prueba. El despliegue público y el archivo local `.env.local`
**no** se actualizaron con esta bandera. Las migraciones previas 001–013
existen como esquema, pero no aparecen en el historial administrado del
proyecto; no ejecutar automáticamente `db push` hasta conciliar esa diferencia.

La edición histórica de nombre, importe previsto y día de vencimiento ya cuenta
con la migración `supabase/migrations/015_recurring_expense_configuration_versions.sql`,
aplicada y comprobada en el Supabase remoto conectado (`20261202063923`).
El flujo añade versiones **Solo este mes** y **Desde este mes**, sin modificar
movimientos reales anteriores. Las RPC de pagos en efectivo y TC validan el
importe fijo vigente en el período, y RLS protege los espacios compartidos.
Para mostrar esta opción en la interfaz local, además de las banderas 010/014,
configurar:

```env
VITE_RECURRING_CONFIGURATION_VERSIONS_ENABLED=true
```

Si la bandera no está activa, se mantiene la edición anterior, y la nueva tabla
no se consulta. Los valores anteriores al primer cambio fechado permanecen en
la configuración base (no se inventan versiones para meses antiguos). **La
bandera todavía no se habilitó en ningún despliegue**; verificar primero las
pruebas manuales del flujo desde Plan.

### Comprar ahora y pagar después (migración 016)

La versión 2.0 incorpora la experiencia simplificada **«¿Cómo pagaste?»**:
- **Con mi dinero:** movimiento habitual y salida de efectivo inmediata.
- **Lo pagaré después:** registra una compra con categoría e importe, y crea deuda
  sin reducir el saldo real de efectivo hasta que se abone.
- **Abonar:** se abre desde **Plan → Obligaciones → Compras pendientes**.
  Acepta pagos parciales y completos; cada abono reduce efectivo y deuda,
  pero no crea un segundo gasto estadístico.

La migración `supabase/migrations/016_deferred_purchases.sql` ya fue aplicada y
probada en el proyecto remoto autorizado `dinero-libre`, versión
`20261202080322`; las pruebas SQL `supabase/tests/016_deferred_purchases_security.sql`
terminan con `ROLLBACK`. La funcionalidad está **oculta por defecto**:
antes de validarla manualmente en entorno local, configurar:

```env
VITE_DEFERRED_PURCHASES_ENABLED=true
```

**Corregir o anular compras pendientes:** la migración
`supabase/migrations/017_deferred_purchase_corrections.sql` está aplicada en
el proyecto remoto `dinero-libre` (`20261202083157`). Esta migración permite
corregir o anular únicamente una compra que **todavía no tiene abonos**;
cada acción exige un motivo y crea un registro auditable con valores anteriores
y nuevos. Una compra anulada no suma a los gastos ni a la deuda y se puede
consultar desde «Anuladas». La interfaz está protegida por una bandera
**independiente** que debe activarse solo para pruebas locales:

```env
VITE_DEFERRED_PURCHASES_ENABLED=true
VITE_DEFERRED_CORRECTIONS_ENABLED=true
```

Las compras con pagos parciales o completos no pueden corregirse ni anularse
directamente; su futura reversión exigirá una función de contrapartida auditada.
El SQL de prueba `supabase/tests/017_deferred_purchase_corrections_security.sql`
y la comprobación de permisos entre espacios se ejecutaron con `ROLLBACK`.
No activar la corrección en producción hasta probar la experiencia real.

No habilitar esa bandera en un despliegue público hasta superar los casos de
compra, abono parcial, abono total, saldo disponible e historial mensual. Las
compras pendientes no se pueden editar ni eliminar todavía; se debe definir un
flujo de corrección auditado antes de usar datos reales. El módulo avanzado de
tarjeta de crédito y sus tablas permanecen intactos y desactivados.

La migración `supabase/migrations/012_credit_card_mvp.sql` prepara el modelo y
las operaciones seguras del MVP de tarjeta de crédito. La interfaz permanece
desactivada por defecto y se habilita solo con:

```env
VITE_CREDIT_CARD_ENABLED=true
```

Con la bandera activa aparece una pestaña **Tarjeta** dentro de Planificación
(no un quinto menú principal). Permite crear una tarjeta por espacio con nombre
y saldo pendiente inicial opcional, registrar consumos desde **Registrar gasto**
eligiendo Efectivo/débito o Tarjeta de crédito, pagar obligaciones con TC,
consultar consumos, correcciones y pagos, registrar pagos totales o parciales
y corregir consumos.

Los consumos TC afectan el gasto por categoría y la deuda, pero no reducen el
efectivo inmediatamente. Los pagos TC reducen el efectivo y la deuda sin crear
otro gasto de categoría. La corrección conserva el consumo original y agrega un
asiento compensatorio. No se solicitan números de tarjeta, CVV ni credenciales
bancarias. El MVP no incluye cuotas, intereses, conciliación bancaria automática
ni edición directa del libro de tarjeta. Una obligación solo puede pagarse una
vez por período: los flujos de efectivo y TC se bloquean entre sí, y la interfaz
verifica los vínculos TC antes de confirmar un pago en efectivo.

Sin la variable, la aplicación conserva el comportamiento anterior y no consulta
las tablas de tarjeta.

La migración `supabase/migrations/013_category_budgets_and_meal_types.sql` añade
presupuestos mensuales por categoría y un tipo opcional para gastos de
Alimentación. Después de aplicarla, habilite la interfaz con:

```env
VITE_CATEGORY_BUDGETS_ENABLED=true
```

Los presupuestos por categoría son controles informativos: no reemplazan ni
reducen el presupuesto global, el saldo acumulado o el disponible estimado. El
tipo de alimentación puede ser **Comida en casa** o **Preparada / fuera**; ambos
usan el mismo presupuesto de Alimentación y los movimientos históricos quedan
sin tipo. Sin la variable, la aplicación no consulta las columnas ni la tabla de
la migración 013. Para que los cálculos incluyan consumos TC, mantenga también
`VITE_CREDIT_CARD_ENABLED=true`.

### Desarrollo

```bash
npm run dev
```

### Validación y build

```bash
npm run lint
npm run build
node --test tests/*.test.ts
npm run preview
```

Las pruebas usan el tipado nativo de Node; requieren Node 22 o superior.

## PWA

La aplicación incluye manifest, iconos de instalación y service worker para el shell estático de la interfaz. Puede instalarse en Android, iPhone/iPad y navegadores compatibles.

Los datos financieros requieren conexión a internet: el service worker no almacena respuestas de Supabase, Auth ni datos dinámicos. Sin conexión, la aplicación muestra un aviso en lugar de presentar importes financieros posiblemente desactualizados.

## Capturas

> Pendiente: agregar capturas reales de Inicio, Movimientos, Planificación y Configuración.

## Desarrollo

Proyecto personal desarrollado para portafolio. El objetivo es demostrar una implementación de frontend financiero con autenticación, aislamiento de datos por RLS y una interfaz responsive orientada a móvil.
