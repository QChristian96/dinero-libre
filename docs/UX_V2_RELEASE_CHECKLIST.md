# Dinero Libre 2.0 — criterio de cierre (diciembre de 2026)

Rama: `feature/ux-redesign-v2` · principal estable: `main`.  
Estado: **candidato a validación**, NO se considera publicado ni completamente probado.

## Qué ya está implementado
- [x] Inicio simplificado (disponible estimado, pendientes, gastos por categoría y movimientos).
- [x] Navegación móvil Inicio / Movimientos / Plan, con FAB inferior derecho.
- [x] FAB abre solo **Gasto** e **Ingreso** (operaciones frecuentes).
- [x] Plan > Obligaciones: **Pagar** abre hoja de pago rápido. **Nueva** usa alta compacta. Pago por lotes queda como opción secundaria.
- [x] Plan > Ahorro: reserva mensual con vista de importe y un formulario corto.
- [x] Obligaciones: advertencia de nombre parecido, filtro **Archivadas**, reactivación, y eliminación protegida por FK de pagos.
- [x] Código de **Solo este mes** bajo `VITE_RECURRING_END_MONTH_ENABLED` y migración SQL 014 preparada, sin aplicar.
- [x] Cálculo de reserva deja de considerar obligaciones fuera de su vigencia cuando está habilitada la bandera.
- [x] GitHub Actions: lint, build, tests financieros automáticos en la rama.

## Bloqueos para cerrar o fusionar a main
- [x] GitHub Actions validó lint, build y tests financieros en el commit `65524c5` (run 46819505438). **Los commits posteriores requieren su propio resultado verde**.
- [ ] Probar mobile (400 × 832 y 360 × 740) y desktop. Revisar FAB, formularios, cierre de modal, navegación al cambiar de mes y espacio.
- [ ] Validar **Gasto/Ingreso**: efectivo/débito y tarjeta (si habilitada), categorización, edición, duplicados, y resultados de saldo.
- [ ] Validar obligaciones en espacio de prueba: alta, pago fijo y variable, histórico, bloqueo de pago duplicado, archivado y eliminación sin historial.
- [ ] Confirmar que el flujo de **Ahorro** modifica solo la reserva del mes y que nunca crea gasto real.
- [ ] Ejecutar pruebas SQL de seguridad de migraciones 001–013 **en base de prueba** y 014 **solo después de aplicarla en desarrollo**; las pruebas SQL no se ejecutan con `npm run build`.
- [ ] Probar 014 con obligación única diciembre 2026, enero 2027, cierre desde el próximo mes y vínculos efectivo / tarjeta. Cualquier error bloquea activar la bandera.
- [ ] Validar PWA, carga sin conexión, recarga y rutas en entorno de prueba, sin comprometer la versión estable.
- [ ] Revisar rendimiento en red móvil y refrescos redundantes de Supabase (captura DevTools mostró múltiples consultas y una respuesta 409 durante una operación anterior; investigar antes de release si se repite).
- [ ] Revisar el historial entre meses: los pagos reales no deben reescribirse ni mostrarse como deuda nueva.

## Pendientes de producto que NO deben pasar inadvertidos
1. **Versionado efectivo de nombre, monto base y día de vencimiento**: pendiente; el estado actual de `recurring_expenses` puede proyectarse retrospectivamente sobre meses anteriores. Nunca prometer historial de configuración totalmente inmutable mientras esto siga así.
2. **Finalización de obligación «Desde el próximo mes»**: preparada en la UI con `ends_on` y bandera 014; pendiente de pruebas y despliegue. `is_active` sigue sin reconstruir las desactivaciones antiguas.
3. **Metas de ahorro individuales**: pendiente, distinto de la reserva global `monthly_savings`. No llamarlas metas en la UI hasta modelar su relación con el saldo y las reservas.
4. **Atrasos de meses anteriores**: Inicio presenta los pendientes del mes seleccionado; no consolida una cartera de deudas históricas. No perderlos silenciosamente al cambiar el mes.
5. **Pantalla de obligaciones**: mejoras visuales adicionales expresamente pospuestas por el propietario; funcionalidad e integridad tienen prioridad.

## Seguridad de migraciones
- La migración `014_recurring_expense_end_month.sql` exige que 010, 011 y 012 estén aplicadas, ya que referencia tablas de pagos en efectivo, importes mensuales y tarjeta.
- En la rama, el frontend tiene **desactivada** la función mientras `VITE_RECURRING_END_MONTH_ENABLED` no sea `true`.
- Después de validar 014 en base de prueba, confirmar historial migratorio, rollback/restore y entorno correcto antes de habilitar la bandera.
- Nunca ejecutar pruebas de rollback contra producción, y no limpiar datos al validar sin aprobación explícita.
- Las migraciones no fueron aplicadas en esta entrega; `main` y las credenciales permanecen intactas.
- Inspección **de solo lectura** del proyecto Supabase `dinero-libre`: existen las cuatro tablas de obligaciones/pagos/importes, pero `recurring_expenses.ends_on` aún **no existe**. Tampoco existe `supabase_migrations.schema_migrations` ni se listan migraciones administradas por Supabase, aunque el esquema 001–013 está parcialmente presente. **No usar `db push` ni asumir el historial migratorio correcto** sin reconciliar el estado previo y contar con un respaldo.
- No existe rama de desarrollo Supabase conectada al proyecto. Una nueva rama puede tener costo; no crearla automáticamente sin autorización. Validar 014 en un ambiente de prueba aislado antes de aplicar a la base actual.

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
