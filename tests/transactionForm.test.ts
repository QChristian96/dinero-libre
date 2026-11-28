import assert from 'node:assert/strict'
import test from 'node:test'
import type { FinancialTransaction } from '../src/hooks/useTransactions.ts'
import { getDatePreset, getLocalDateValue, getLocalYesterdayValue, getRecentCategoryIds, parsePositiveAmount } from '../src/lib/transactionForm.ts'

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

test('calcula hoy y ayer con calendario local, incluso al cambiar de mes', () => {
  const localDate = new Date(2026, 2, 1, 9, 30)
  assert.equal(getLocalDateValue(localDate), '2026-03-01')
  assert.equal(getLocalYesterdayValue(localDate), '2026-02-28')
  assert.equal(getDatePreset('2026-03-01', '2026-03-01', '2026-02-28'), 'today')
  assert.equal(getDatePreset('2026-02-28', '2026-03-01', '2026-02-28'), 'yesterday')
  assert.equal(getDatePreset('2025-12-15', '2026-03-01', '2026-02-28'), 'other')
})

test('acepta importes positivos con máximo dos decimales', () => {
  assert.equal(parsePositiveAmount('100'), 100)
  assert.equal(parsePositiveAmount('15,25'), 15.25)
  assert.equal(parsePositiveAmount('0.01'), 0.01)
  assert.equal(parsePositiveAmount('1.234'), null)
  assert.equal(parsePositiveAmount('0'), null)
  assert.equal(parsePositiveAmount('-5'), null)
})

test('sugiere categorías recientes compatibles sin repetirlas', () => {
  const transactions = [
    transaction('old', { category_id: 'vivienda', occurred_on: '2026-11-01' }),
    transaction('new', { category_id: 'transporte', occurred_on: '2026-11-20' }),
    transaction('duplicate', { category_id: 'transporte', occurred_on: '2026-11-19' }),
    transaction('income', { transaction_type: 'income', category_id: 'sueldo', occurred_on: '2026-11-30' }),
    transaction('middle', { category_id: 'alimentacion', occurred_on: '2026-11-10' }),
  ]
  assert.deepEqual(getRecentCategoryIds(transactions, 'expense'), ['transporte', 'alimentacion', 'vivienda'])
  assert.deepEqual(getRecentCategoryIds(transactions, 'income'), ['sueldo'])
})
