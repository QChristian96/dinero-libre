import assert from 'node:assert/strict'
import test from 'node:test'
import type { Category, FinancialTransaction } from '../src/hooks/useTransactions.ts'
import type { CreditCardEntry } from '../src/lib/creditCard.ts'
import { aggregateExpensesByCategory } from '../src/lib/expenseAnalytics.ts'
import { summarizeMonth } from '../src/lib/financialSummary.ts'
import { mergeMovements } from '../src/lib/movements.ts'

const categories: Category[] = [
  { id: 'alimentacion', name: 'Alimentación', transaction_type: 'expense' },
  { id: 'servicios', name: 'Servicios', transaction_type: 'expense' },
  { id: 'sueldo', name: 'Sueldo', transaction_type: 'income' },
]

function transaction(id: string, overrides: Partial<FinancialTransaction> = {}): FinancialTransaction {
  return {
    id,
    space_id: 'space-a',
    created_by: 'user-a',
    transaction_type: 'expense',
    amount: '50.00',
    category_id: 'servicios',
    description: null,
    occurred_on: '2026-11-05',
    created_at: '2026-11-05T12:00:00Z',
    categories: { name: 'Servicios' },
    ...overrides,
  }
}

function entry(id: string, entryType: CreditCardEntry['entryType'], amountCents: bigint, occurredOn: string, categoryId: string | null = null): CreditCardEntry {
  return { id, creditCardId: 'card', entryType, amountCents, occurredOn, categoryId, idempotencyKey: `${id}-key`, createdBy: 'user-b', createdAt: `${occurredOn}T13:00:00Z` }
}

test('fusiona movimientos de efectivo y TC sin duplicar consumos ni incluir pagos al banco', () => {
  const cash = transaction('cash', { amount: '50.00', category_id: 'servicios', occurred_on: '2026-11-05' })
  const purchase: CreditCardEntry = { ...entry('purchase', 'consumption', 18_000n, '2026-11-10', 'alimentacion'), mealType: 'prepared' }
  const correction: CreditCardEntry = { ...entry('correction', 'correction', 16_200n, '2026-11-10', 'alimentacion'), correctsEntryId: purchase.id, correctionSign: -1 }
  const payment = entry('payment', 'payment', 40_000n, '2026-11-12')
  const opening = entry('opening', 'opening_balance', 20_000n, '2026-11-01')

  const merged = mergeMovements([cash], [purchase, correction, payment, opening], categories, 'space-a')

  assert.equal(merged.length, 3)
  assert.equal(merged.filter((item) => item.source === 'credit_card').length, 2)
  assert.equal(merged.some((item) => item.id.includes('payment')), false)
  assert.equal(merged.some((item) => item.id.includes('opening')), false)

  const mergedPurchase = merged.find((item) => item.id === 'credit-card:purchase')
  const mergedCorrection = merged.find((item) => item.id === 'credit-card:correction')
  assert.equal(mergedPurchase?.source, 'credit_card')
  assert.equal(mergedPurchase?.transaction_type, 'expense')
  assert.equal(mergedPurchase?.amount, '180.00')
  assert.equal(mergedPurchase?.categories?.name, 'Alimentación')
  assert.equal(mergedPurchase?.meal_type, 'prepared')
  assert.equal(mergedCorrection?.creditCardEntryType, 'correction')
  assert.equal(mergedCorrection?.amount, '-162.00')
  assert.equal(mergedCorrection?.meal_type, 'prepared')
  assert.equal(mergedCorrection?.operationId, mergedPurchase?.operationId)
})

test('el resumen y las estadísticas netean correcciones TC y excluyen pagos bancarios', () => {
  const cash = transaction('cash', { amount: '50.00', category_id: 'servicios', occurred_on: '2026-11-05' })
  const purchase = entry('purchase', 'consumption', 18_000n, '2026-11-10', 'alimentacion')
  const correction: CreditCardEntry = { ...entry('correction', 'correction', 16_200n, '2026-11-10', 'alimentacion'), correctsEntryId: purchase.id, correctionSign: -1 }
  const payment = entry('payment', 'payment', 40_000n, '2026-11-12')
  const movements = mergeMovements([cash], [purchase, correction, payment], categories, 'space-a')

  const summary = summarizeMonth(movements, '2026-11')
  assert.equal(summary.expenseCents, 6_800n)

  const analytics = aggregateExpensesByCategory(movements, categories, 'space-a', '2026-11')
  assert.equal(analytics.totalExpenseCents, 6_800n)
  assert.equal(analytics.categories.find((category) => category.categoryId === 'alimentacion')?.amountCents, 1_800n)
  assert.equal(analytics.categories.find((category) => category.categoryId === 'servicios')?.amountCents, 5_000n)
  assert.equal(analytics.categories.some((category) => category.categoryId === 'payment'), false)
})

test('un consumo o corrección de otro espacio no se mezcla con el espacio activo', () => {
  const movements = mergeMovements([], [
    entry('purchase', 'consumption', 18_000n, '2026-11-10', 'alimentacion'),
  ], categories, null)
  assert.equal(movements.length, 0)
})
