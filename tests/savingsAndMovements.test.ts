import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateFreeMoney } from '../src/lib/freeMoney.ts'
import { summarizeMonth } from '../src/lib/financialSummary.ts'
import type { FinancialTransaction } from '../src/hooks/useTransactions.ts'

const summary = { incomeCents: 100_000n, expenseCents: 20_000n, balanceCents: 80_000n }

test('reservar ahorro disminuye únicamente el disponible, no los gastos reales', () => {
  const result = calculateFreeMoney(summary, [], [], '2026-12', '150.00')
  assert.equal(result.savingsReservedCents, 15_000n)
  assert.equal(result.freeMoneyCents, 65_000n)
  assert.equal(summary.expenseCents, 20_000n)
  assert.equal(summary.balanceCents, 80_000n)
})

test('ahorro del mes no se arrastra automáticamente al período siguiente', () => {
  const december = calculateFreeMoney(summary, [], [], '2026-12', '150.00')
  const january = calculateFreeMoney(summary, [], [], '2027-01', null)
  assert.equal(december.freeMoneyCents, 65_000n)
  assert.equal(january.freeMoneyCents, 80_000n)
  assert.equal(january.savingsReservedCents, 0n)
})

test('pago vinculado reduce gastos una vez y evita volver a reservar esa obligación', () => {
  const expenses = [{ id: 'internet', planned_amount: '90.00', amount_mode: 'fixed' as const, is_active: true }]
  const before = calculateFreeMoney(summary, expenses, [], '2026-12', null)
  const afterPayment = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 29_000n, balanceCents: 71_000n },
    expenses,
    [{ recurring_expense_id: 'internet', year: 2026, month: 12 }],
    '2026-12',
    null,
  )
  assert.equal(before.freeMoneyCents, 71_000n)
  assert.equal(afterPayment.freeMoneyCents, 71_000n)
  assert.equal(afterPayment.pendingRecurringCents, 0n)
})

test('separa ingresos y gastos por mes y conserva signo de correcciones', () => {
  const transactions = [
    { occurred_on: '2026-12-01', transaction_type: 'income', amount: '120.00' },
    { occurred_on: '2026-12-05', transaction_type: 'expense', amount: '40.00' },
    { occurred_on: '2026-12-07', transaction_type: 'expense', amount: '-10.00' },
    { occurred_on: '2027-01-01', transaction_type: 'expense', amount: '500.00' },
  ] as FinancialTransaction[]
  const december = summarizeMonth(transactions, '2026-12')
  assert.deepEqual(december, { incomeCents: 12_000n, expenseCents: 3_000n, balanceCents: 9_000n })
  const january = summarizeMonth(transactions, '2027-01')
  assert.equal(january.expenseCents, 50_000n)
  assert.equal(january.incomeCents, 0n)
})
