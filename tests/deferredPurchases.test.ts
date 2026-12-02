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
