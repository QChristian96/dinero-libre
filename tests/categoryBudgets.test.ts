import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateAccumulatedBalance, calculateEstimatedFreeMoney } from '../src/lib/accumulatedBalance.ts'
import { calculateCategoryBudgetProgress, getMealTypeBreakdown, sumCategoryExpenseCents, summarizeSmallExpenses } from '../src/lib/categoryBudgets.ts'
import type { MovementItem } from '../src/lib/movements.ts'

function movement(id: string, amount: string, overrides: Partial<MovementItem> = {}): MovementItem {
  return {
    id,
    space_id: 'space-a',
    created_by: 'user-a',
    transaction_type: 'expense',
    amount,
    category_id: 'alimentacion',
    description: null,
    occurred_on: '2026-11-10',
    created_at: '2026-11-10T12:00:00Z',
    categories: { name: 'Alimentación' },
    source: 'transaction',
    operationId: id,
    meal_type: null,
    ...overrides,
  }
}

test('presupuesto Alimentación S/ 800 resta S/ 120 en efectivo y S/ 60 con TC', () => {
  const movements = [
    movement('cash-food', '120.00', { meal_type: 'home' }),
    movement('credit-food', '60.00', { source: 'credit_card', operationId: 'credit-card:broaster', meal_type: 'prepared' }),
  ]
  const spent = sumCategoryExpenseCents(movements, 'space-a', '2026-11', 'alimentacion')
  const progress = calculateCategoryBudgetProgress('800.00', spent)

  assert.equal(spent, 18000n)
  assert.equal(progress.budgetCents, 80000n)
  assert.equal(progress.remainingCents, 62000n)
  assert.equal(progress.percentageBasisPoints, 2250n)
})

test('las correcciones TC ajustan el gasto de categoría sin contar pagos bancarios', () => {
  const movements = [
    movement('credit-card:purchase', '60.00', { source: 'credit_card', operationId: 'credit-card:purchase', creditCardEntryType: 'consumption' }),
    movement('credit-card:correction', '-20.00', { source: 'credit_card', operationId: 'credit-card:purchase', creditCardEntryType: 'correction' }),
  ]
  assert.equal(sumCategoryExpenseCents(movements, 'space-a', '2026-11', 'alimentacion'), 4000n)
  assert.deepEqual(summarizeSmallExpenses(movements, 'space-a', '2026-11'), { count: 0, totalCents: 0n, maxCents: 1000n })
})

test('presupuestos permanecen independientes por espacio y mes', () => {
  const movements = [
    movement('space-a-nov', '120.00'),
    movement('space-b-nov', '70.00', { space_id: 'space-b' }),
    movement('space-a-dec', '40.00', { occurred_on: '2026-12-02' }),
  ]
  assert.equal(sumCategoryExpenseCents(movements, 'space-a', '2026-11', 'alimentacion'), 12000n)
  assert.equal(sumCategoryExpenseCents(movements, 'space-b', '2026-11', 'alimentacion'), 7000n)
  assert.equal(sumCategoryExpenseCents(movements, 'space-a', '2026-12', 'alimentacion'), 4000n)
})

test('permite exceso y lo informa sin bloquear gastos', () => {
  const progress = calculateCategoryBudgetProgress('800.00', 85000n)
  assert.equal(progress.remainingCents, -5000n)
  assert.equal(progress.exceededCents, 5000n)
  assert.equal(progress.percentageBasisPoints, 10625n)
})

test('gastos históricos de Alimentación permanecen sin tipo inventado', () => {
  const breakdown = getMealTypeBreakdown([
    movement('historical', '25.00'),
    movement('home', '30.00', { meal_type: 'home' }),
    movement('prepared', '15.00', { meal_type: 'prepared' }),
  ], 'space-a', '2026-11')
  assert.deepEqual(breakdown, {
    homeCents: 3000n,
    preparedCents: 1500n,
    unclassifiedCents: 2500n,
    totalCents: 7000n,
  })
})

test('resume gastos pequeños de S/ 1, S/ 3 y S/ 5 con sus categorías originales', () => {
  const movements = [movement('one', '1.00'), movement('three', '3.00', { category_id: 'transporte' }), movement('five', '5.00')]
  const summary = summarizeSmallExpenses(movements, 'space-a', '2026-11')
  assert.equal(summary.count, 3)
  assert.equal(summary.totalCents, 900n)
})

test('gastos pequeños usan el importe neto después de una corrección TC', () => {
  const movements = [
    movement('credit-card:small-original', '12.00', { source: 'credit_card', operationId: 'credit-card:small', creditCardEntryType: 'consumption' }),
    movement('credit-card:small-correction', '-5.00', { source: 'credit_card', operationId: 'credit-card:small', creditCardEntryType: 'correction' }),
  ]
  const summary = summarizeSmallExpenses(movements, 'space-a', '2026-11')
  assert.equal(summary.count, 1)
  assert.equal(summary.totalCents, 700n)
})

test('una obligación pagada con TC se cuenta una vez como consumo y no como pago bancario', () => {
  const movements = [movement('linked-consumption', '60.00', {
    source: 'credit_card',
    operationId: 'credit-card:linked-consumption',
    creditCardEntryType: 'consumption',
  })]
  assert.equal(sumCategoryExpenseCents(movements, 'space-a', '2026-11', 'alimentacion'), 6000n)
})

test('el presupuesto por categoría no altera saldo acumulado ni disponible', () => {
  const balance = calculateAccumulatedBalance([
    { kind: 'opening', amountCents: 100000n, occurredOn: '2026-11-01' },
    { kind: 'expense', amountCents: 12000n, occurredOn: '2026-11-10' },
  ], '2026-11-30')
  const availableBefore = calculateEstimatedFreeMoney(balance.accumulatedCents, 10000n, 5000n)
  calculateCategoryBudgetProgress('800.00', 12000n)
  const availableAfter = calculateEstimatedFreeMoney(balance.accumulatedCents, 10000n, 5000n)
  assert.equal(balance.accumulatedCents, 88000n)
  assert.equal(availableBefore, availableAfter)
})
