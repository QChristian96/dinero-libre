import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateFreeMoney } from '../src/lib/freeMoney.ts'
import { findRecurringMonthlyAmount, getEffectiveRecurringAmount, hasSpecificMonthlyAmount, type RecurringMonthlyAmount } from '../src/lib/recurringMonthlyAmounts.ts'

function monthlyAmount(recurringExpenseId: string, year: number, month: number, plannedAmount: string): RecurringMonthlyAmount {
  return {
    recurring_expense_id: recurringExpenseId,
    year,
    month,
    planned_amount: plannedAmount,
    created_by: 'user-a',
    updated_by: 'user-a',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  }
}

test('Luz conserva importes previstos independientes en noviembre y diciembre', () => {
  const amounts = [monthlyAmount('luz', 2026, 11, '347.70'), monthlyAmount('luz', 2026, 12, '185.50')]
  assert.equal(findRecurringMonthlyAmount(amounts, 'luz', '2026-11')?.planned_amount, '347.70')
  assert.equal(findRecurringMonthlyAmount(amounts, 'luz', '2026-12')?.planned_amount, '185.50')
})

test('actualizar diciembre no altera el importe previsto de noviembre', () => {
  const original = [monthlyAmount('luz', 2026, 11, '347.70'), monthlyAmount('luz', 2026, 12, '185.50')]
  const updated = original.map((amount) => amount.month === 12 ? { ...amount, planned_amount: '190.00' } : amount)
  assert.equal(findRecurringMonthlyAmount(updated, 'luz', '2026-11')?.planned_amount, '347.70')
  assert.equal(findRecurringMonthlyAmount(updated, 'luz', '2026-12')?.planned_amount, '190.00')
})

test('un mes sin importe específico usa el importe referencial', () => {
  const expense = { amount_mode: 'variable' as const, planned_amount: '220.00', monthly_planned_amount: null }
  assert.equal(getEffectiveRecurringAmount(expense), '220.00')
  assert.equal(hasSpecificMonthlyAmount(expense), false)
})

test('un importe específico se identifica y prevalece para una obligación variable', () => {
  const expense = { amount_mode: 'variable' as const, planned_amount: '220.00', monthly_planned_amount: '185.50' }
  assert.equal(getEffectiveRecurringAmount(expense), '185.50')
  assert.equal(hasSpecificMonthlyAmount(expense), true)
})

test('una obligación pagada no vuelve a reservar su importe mensual', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 19_000n, balanceCents: 81_000n },
    [{ id: 'luz', planned_amount: '220.00', monthly_planned_amount: '185.50', amount_mode: 'variable', is_active: true, starts_on: '2026-01-01' }],
    [{ recurring_expense_id: 'luz', year: 2026, month: 12 }],
    '2026-12',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 0n)
  assert.equal(result.freeMoneyCents, 81_000n)
})

test('una obligación fija ignora importes mensuales y conserva el comportamiento anterior', () => {
  const expense = { amount_mode: 'fixed' as const, planned_amount: '300.00', monthly_planned_amount: '999.00' }
  assert.equal(getEffectiveRecurringAmount(expense), '300.00')
  assert.equal(hasSpecificMonthlyAmount(expense), false)
})

test('una obligación futura no reserva un importe mensual antes de starts_on', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [{ id: 'future', planned_amount: '200.00', monthly_planned_amount: '185.50', amount_mode: 'variable', is_active: true, starts_on: '2027-01-01' }],
    [],
    '2026-12',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 0n)
})

test('una obligación antigua conserva compatibilidad usando su importe mensual si existe', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [{ id: 'legacy', planned_amount: '220.00', monthly_planned_amount: '185.50', amount_mode: 'variable', is_active: true, starts_on: null }],
    [],
    '2026-12',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 18_550n)
  assert.equal(result.unknownRecurringCount, 1)
})

test('obligaciones distintas, incluidas las de otros espacios, no comparten importes', () => {
  const amounts = [monthlyAmount('space-a-luz', 2026, 12, '185.50'), monthlyAmount('space-b-luz', 2026, 12, '90.00')]
  assert.equal(findRecurringMonthlyAmount(amounts, 'space-a-luz', '2026-12')?.planned_amount, '185.50')
  assert.equal(findRecurringMonthlyAmount(amounts, 'space-b-luz', '2026-12')?.planned_amount, '90.00')
})

test('un período sin registros mensuales conserva el comportamiento existente', () => {
  assert.equal(findRecurringMonthlyAmount([], 'luz', '2026-12'), null)
  assert.equal(getEffectiveRecurringAmount({ amount_mode: 'variable', planned_amount: '220.00' }), '220.00')
})
