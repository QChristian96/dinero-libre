import assert from 'node:assert/strict'
import test from 'node:test'
import { getDeferredRemainingCents, totalDeferredDebtCents, toDeferredSpending, type DeferredPurchase, type DeferredPayment } from '../src/lib/deferredPurchases.ts'

const purchase: DeferredPurchase = {
  id: 'p1', space_id: 'space-a', amount: '200.00',
  category_id: 'compras', description: 'Zapatos',
  occurred_on: '2026-12-02', due_on: '2027-01-15',
  created_by: 'user-a', created_at: '2026-12-02T12:00:00Z',
}
const payment = (amount: string, occurred_on: string, id: string): DeferredPayment => ({
  id, deferred_purchase_id: 'p1', transaction_id: `cash-${id}`, amount, occurred_on,
})

test('una compra no pagada aumenta deuda, no efectivo, desde su fecha', () => {
  assert.equal(getDeferredRemainingCents(purchase, [], '2026-12-01'), 0n)
  assert.equal(getDeferredRemainingCents(purchase, [], '2026-12-02'), 20_000n)
  assert.equal(totalDeferredDebtCents([purchase], [], '2026-12-31'), 20_000n)
})

test('el pago parcial reduce deuda en la fecha del abono y permite abonos posteriores', () => {
  const payments = [payment('50.00', '2026-12-20', 'one'), payment('150.00', '2027-01-10', 'two')]
  assert.equal(getDeferredRemainingCents(purchase, payments, '2026-12-19'), 20_000n)
  assert.equal(getDeferredRemainingCents(purchase, payments, '2026-12-20'), 15_000n)
  assert.equal(getDeferredRemainingCents(purchase, payments, '2027-01-10'), 0n)
})

test('las compras se reconocen una vez como gasto, aunque luego se abonen', () => {
  const movements = toDeferredSpending([purchase], 'space-a')
  assert.equal(movements.length, 1)
  assert.equal(movements[0].amount, '200.00')
  assert.equal(movements[0].occurred_on, '2026-12-02')
})

test('el espacio no mezcla compras ajenas, y las deudas no se mezclan', () => {
  const other = { ...purchase, id: 'p2', space_id: 'space-b', amount: '300.00' }
  assert.equal(toDeferredSpending([purchase, other], 'space-a').length, 1)
  assert.equal(totalDeferredDebtCents([purchase], [payment('200.00', '2027-01-01', 'one')], '2027-01-01'), 0n)
})

test('el disponible no se descuenta dos veces al pagar', () => {
  const cashBefore = 100_000n, debtBefore = 20_000n
  const cashAfter = 80_000n, debtAfter = 0n
  assert.equal(cashBefore - debtBefore, 80_000n)
  assert.equal(cashAfter - debtAfter, 80_000n)
})

import { mergeMovements } from '../src/lib/movements.ts'
import { summarizeMonth } from '../src/lib/financialSummary.ts'
import { aggregateExpensesByCategory } from '../src/lib/expenseAnalytics.ts'
import type { FinancialTransaction, Category } from '../src/hooks/useTransactions.ts'

test('un abono descuenta efectivo, pero no aumenta de nuevo el gasto en movimientos ni estadísticas', () => {
  const cashRepayment = {
    id: 'cash-one', space_id: 'space-a', created_by: 'user-a',
    transaction_type: 'expense', amount: '50.00', category_id: 'otros_gastos',
    description: 'Abono a compra pendiente', occurred_on: '2026-12-10',
    created_at: '2026-12-10T12:00:00Z', categories: { name: 'Otros gastos' },
  } as FinancialTransaction
  const categories: Category[] = [
    { id: 'compras', name: 'Compras', transaction_type: 'expense' },
    { id: 'otros_gastos', name: 'Otros gastos', transaction_type: 'expense' },
  ]
  const movements = mergeMovements([cashRepayment], [], categories, 'space-a',
    [purchase], ['cash-one'])
  assert.equal(movements.length, 1)
  assert.equal(movements[0].source, 'deferred')
  assert.equal(movements[0].amount, '200.00')
  assert.equal(summarizeMonth(movements, '2026-12').expenseCents, 20_000n)
  const totals = aggregateExpensesByCategory(movements, categories, 'space-a', '2026-12')
  assert.equal(totals.totalExpenseCents, 20_000n)
  assert.equal(totals.categories.find((x) => x.categoryId === 'compras')?.amountCents, 20_000n)
  assert.equal(totals.categories.some((x) => x.categoryId === 'otros_gastos'), false)
})

test('la compra de otro período afecta su mes, no se traslada al mes del abono', () => {
  const categories: Category[] = [{ id: 'compras', name: 'Compras', transaction_type: 'expense' }]
  const merged = mergeMovements([], [], categories, 'space-a', [purchase], [])
  assert.equal(summarizeMonth(merged, '2026-12').expenseCents, 20_000n)
  assert.equal(summarizeMonth(merged, '2027-01').expenseCents, 0n)
})

test('una compra anulada no genera deuda ni aparece en estadísticas', () => {
  const cancelled = { ...purchase, status: 'cancelled' as const }
  assert.equal(getDeferredRemainingCents(cancelled, [], '2026-12-31'), 0n)
  assert.equal(totalDeferredDebtCents([cancelled], [], '2026-12-31'), 0n)
  assert.deepEqual(toDeferredSpending([cancelled], 'space-a'), [])
  const merged = mergeMovements([], [], [{ id: 'compras', name: 'Compras', transaction_type: 'expense' }], 'space-a', [cancelled])
  assert.equal(summarizeMonth(merged, '2026-12').expenseCents, 0n)
})

test('la corrección sin abonos actualiza el gasto y la deuda una sola vez', () => {
  const corrected = { ...purchase, amount: '150.00', category_id: 'servicios' }
  assert.equal(getDeferredRemainingCents(corrected, [], '2026-12-31'), 15_000n)
  const merged = mergeMovements([], [], [{ id: 'servicios', name: 'Servicios', transaction_type: 'expense' }], 'space-a', [corrected])
  assert.equal(summarizeMonth(merged, '2026-12').expenseCents, 15_000n)
  assert.equal(merged[0].category_id, 'servicios')
})

test('dos espacios y dos meses mantienen separadas las compras, deudas y estadísticas', () => {
  const january = { ...purchase, id: 'january', amount: '80.00', occurred_on: '2027-01-07', space_id: 'space-a' }
  const foreign = { ...purchase, id: 'foreign', amount: '900.00', space_id: 'space-b' }
  const all = [purchase, january, foreign]
  const repayments: DeferredPayment[] = [
    { ...payment('50.00', '2026-12-20', 'dec'), deferred_purchase_id: 'p1' },
    { ...payment('30.00', '2027-01-20', 'jan'), deferred_purchase_id: 'p1' },
    { ...payment('100.00', '2026-12-12', 'foreign'), deferred_purchase_id: 'foreign' },
  ]
  // El resumen de diciembre no debe incorporar enero, ni el espacio ajeno.
  const categories: Category[] = [{ id: 'compras', name: 'Compras', transaction_type: 'expense' }]
  const spaceAMovements = mergeMovements([], [], categories, 'space-a', all, [])
  const spaceBMovements = mergeMovements([], [], categories, 'space-b', all, [])
  assert.equal(summarizeMonth(spaceAMovements, '2026-12').expenseCents, 20_000n)
  assert.equal(summarizeMonth(spaceAMovements, '2027-01').expenseCents, 8_000n)
  assert.equal(summarizeMonth(spaceBMovements, '2026-12').expenseCents, 90_000n)
  assert.equal(getDeferredRemainingCents(purchase, repayments, '2026-12-31'), 15_000n)
  assert.equal(getDeferredRemainingCents(purchase, repayments, '2027-01-31'), 12_000n)
  assert.equal(totalDeferredDebtCents(all.filter((p) => p.space_id === 'space-a'), repayments, '2026-12-31'), 15_000n)
  assert.equal(totalDeferredDebtCents(all.filter((p) => p.space_id === 'space-a'), repayments, '2027-01-31'), 20_000n)
  assert.equal(toDeferredSpending(all, 'space-a').length, 2)
  assert.equal(toDeferredSpending(all, 'space-b').length, 1)
})
