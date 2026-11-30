import assert from 'node:assert/strict'
import test from 'node:test'
import type { Category, FinancialTransaction } from '../src/hooks/useTransactions.ts'
import { aggregateExpensesByCategory, filterExpenseTransactions, formatExpensePercentage } from '../src/lib/expenseAnalytics.ts'
import { fetchAllTransactionPages } from '../src/lib/transactionPagination.ts'
import { summarizeMonth } from '../src/lib/financialSummary.ts'

const categories: Category[] = [
  { id: 'alimentacion', name: 'Alimentación', transaction_type: 'expense' },
  { id: 'transporte', name: 'Transporte', transaction_type: 'expense' },
  { id: 'sueldo', name: 'Sueldo', transaction_type: 'income' },
]

function transaction(id: string, overrides: Partial<FinancialTransaction> = {}): FinancialTransaction {
  return {
    id,
    space_id: 'space-a',
    created_by: 'user-a',
    transaction_type: 'expense',
    amount: '10.00',
    category_id: 'alimentacion',
    description: null,
    occurred_on: '2026-11-10',
    created_at: '2026-11-10T12:00:00Z',
    categories: { name: 'Alimentación' },
    ...overrides,
  }
}

test('agrega gastos por categoría y los ordena de mayor a menor', () => {
  const transactions = [
    transaction('1', { amount: '25.25', category_id: 'alimentacion' }),
    transaction('2', { amount: '14.75', category_id: 'alimentacion' }),
    transaction('3', { amount: '60.00', category_id: 'transporte' }),
  ]
  const result = aggregateExpensesByCategory(transactions, categories, 'space-a', '2026-11')

  assert.equal(result.totalExpenseCents, 10_000n)
  assert.equal(result.totalExpenseCents, summarizeMonth(transactions, '2026-11').expenseCents)
  assert.deepEqual(result.categories.map((item) => [item.categoryId, item.amountCents, item.percentageBasisPoints]), [
    ['transporte', 6_000n, 6_000n],
    ['alimentacion', 4_000n, 4_000n],
  ])
  assert.equal(formatExpensePercentage(result.categories[0].percentageBasisPoints), '60.0%')
})

test('excluye ingresos, otros meses y otros espacios', () => {
  const transactions = [
    transaction('valid'),
    transaction('income', { transaction_type: 'income', category_id: 'sueldo', amount: '1000.00' }),
    transaction('other-month', { occurred_on: '2026-10-31', amount: '20.00' }),
    transaction('other-space', { space_id: 'space-b', amount: '30.00' }),
  ]
  const result = aggregateExpensesByCategory(transactions, categories, 'space-a', '2026-11')

  assert.equal(result.totalExpenseCents, 1_000n)
  assert.equal(result.categories.length, 1)
  assert.deepEqual(filterExpenseTransactions(transactions, 'space-a', '2026-11', 'alimentacion').map((item) => item.id), ['valid'])
  assert.deepEqual(filterExpenseTransactions(transactions, 'space-a', '2026-11', 'transporte'), [])
})

test('incluye todos los registros recuperados de múltiples páginas', async () => {
  const transactions = Array.from({ length: 1_205 }, (_, index) => transaction(String(index), {
    amount: '0.01',
    category_id: index % 2 === 0 ? 'alimentacion' : 'transporte',
  }))
  let pageCalls = 0
  const allTransactions = await fetchAllTransactionPages<FinancialTransaction>(async (from, to, includeCount) => {
    pageCalls += 1
    return {
      data: transactions.slice(from, to + 1),
      count: includeCount ? transactions.length : null,
      error: null,
    }
  }, () => true, 500)
  assert.ok(allTransactions)
  const result = aggregateExpensesByCategory(allTransactions, categories, 'space-a', '2026-11')

  assert.equal(pageCalls, 3)
  assert.equal(result.totalExpenseCents, 1_205n)
  assert.equal(result.categories.reduce((total, item) => total + item.movementCount, 0), 1_205)
  assert.equal(result.categories.reduce((total, item) => total + item.amountCents, 0n), result.totalExpenseCents)
})

test('devuelve un estado vacío cuando no existen gastos del período', () => {
  const result = aggregateExpensesByCategory([], categories, 'space-a', '2026-11')
  assert.equal(result.totalExpenseCents, 0n)
  assert.deepEqual(result.categories, [])
})

test('formatea porcentajes negativos de correcciones sin romper los decimales', () => {
  assert.equal(formatExpensePercentage(-100n), '-1.0%')
  assert.equal(formatExpensePercentage(-15n), '-0.2%')
  assert.equal(formatExpensePercentage(0n), '0.0%')
})
