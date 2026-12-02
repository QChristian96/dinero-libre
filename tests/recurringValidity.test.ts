import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateFreeMoney } from '../src/lib/freeMoney.ts'
import { getRecurringDueDate } from '../src/lib/recurringExpenses.ts'
import { getEarliestPaymentMonth, getRecurringApplicability, monthToStartDate, startDateToMonth } from '../src/lib/recurringValidity.ts'

test('normaliza el mes de inicio al primer día sin inventar fechas', () => {
  assert.equal(monthToStartDate('2026-11'), '2026-11-01')
  assert.equal(monthToStartDate('2026-13'), null)
  assert.equal(startDateToMonth('2026-11-01'), '2026-11')
  assert.equal(startDateToMonth(null), null)
})

test('distingue meses anteriores, vigentes e inicio desconocido', () => {
  assert.equal(getRecurringApplicability('2026-11-01', '2026-10'), 'not_started')
  assert.equal(getRecurringApplicability('2026-11-01', '2026-11'), 'applies')
  assert.equal(getRecurringApplicability('2026-11-01', '2027-01'), 'applies')
  assert.equal(getRecurringApplicability(null, '2026-11'), 'unknown')
})

test('obtiene el primer pago vinculado para no mover el inicio después de él', () => {
  assert.equal(getEarliestPaymentMonth([]), null)
  assert.equal(getEarliestPaymentMonth([{ year: 2026, month: 11 }, { year: 2025, month: 12 }, { year: 2026, month: 1 }]), '2025-12')
})

test('ajusta el vencimiento al último día de meses cortos', () => {
  assert.equal(getRecurringDueDate(2026, 2, 31), '2026-02-28')
  assert.equal(getRecurringDueDate(2028, 2, 31), '2028-02-29')
  assert.equal(getRecurringDueDate(2026, 4, 31), '2026-04-30')
})

test('con vigencia activa respeta el inicio definido y conserva la reserva de obligaciones antiguas', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [
      { id: 'future', planned_amount: '200.00', is_active: true, starts_on: '2026-12-01' },
      { id: 'known', planned_amount: '100.00', is_active: true, starts_on: '2026-11-01' },
      { id: 'legacy', planned_amount: '300.00', is_active: true, starts_on: null },
    ],
    [],
    '2026-11',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 40_000n)
  assert.equal(result.unknownRecurringCount, 1)
  assert.equal(result.freeMoneyCents, 60_000n)
})

test('con todas las obligaciones antiguas, la bandera no altera el resultado financiero', () => {
  const expenses = [
    { id: 'legacy-active', planned_amount: '300.00', is_active: true, starts_on: null },
    { id: 'legacy-inactive', planned_amount: '50.00', is_active: false, starts_on: null },
    { id: 'legacy-paid', planned_amount: '80.00', is_active: true, starts_on: null },
  ]
  const payments = [{ recurring_expense_id: 'legacy-paid', year: 2026, month: 11 }]
  const summary = { incomeCents: 100_000n, expenseCents: 20_000n, balanceCents: 80_000n }
  const withoutValidity = calculateFreeMoney(summary, expenses, payments, '2026-11', '10.00', false)
  const withValidity = calculateFreeMoney(summary, expenses, payments, '2026-11', '10.00', true)

  assert.equal(withValidity.pendingRecurringCents, withoutValidity.pendingRecurringCents)
  assert.equal(withValidity.savingsReservedCents, withoutValidity.savingsReservedCents)
  assert.equal(withValidity.freeMoneyCents, withoutValidity.freeMoneyCents)
  assert.equal(withoutValidity.pendingRecurringCents, 30_000n)
  assert.equal(withoutValidity.freeMoneyCents, 49_000n)
  assert.equal(withoutValidity.unknownRecurringCount, 0)
  assert.equal(withValidity.unknownRecurringCount, 1)
})

test('una obligación antigua activa e impaga conserva su reserva', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [{ id: 'legacy', planned_amount: '300.00', is_active: true, starts_on: null }],
    [],
    '2026-11',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 30_000n)
  assert.equal(result.unknownRecurringCount, 1)
  assert.equal(result.freeMoneyCents, 70_000n)
})

test('una obligación antigua pagada no se reserva ni se cuenta como inicio desconocido', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [{ id: 'legacy', planned_amount: '300.00', is_active: true, starts_on: null }],
    [{ recurring_expense_id: 'legacy', year: 2026, month: 11 }],
    '2026-11',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 0n)
  assert.equal(result.unknownRecurringCount, 0)
  assert.equal(result.freeMoneyCents, 100_000n)
})

test('una obligación nueva con inicio posterior al mes consultado no se reserva', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [{ id: 'future', planned_amount: '200.00', is_active: true, starts_on: '2026-12-01' }],
    [],
    '2026-11',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 0n)
  assert.equal(result.unknownRecurringCount, 0)
  assert.equal(result.freeMoneyCents, 100_000n)
})

test('una obligación nueva aplicable al mes se reserva desde su mes de inicio', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [{ id: 'known', planned_amount: '100.00', is_active: true, starts_on: '2026-11-01' }],
    [],
    '2026-11',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 10_000n)
  assert.equal(result.unknownRecurringCount, 0)
  assert.equal(result.freeMoneyCents, 90_000n)
})

test('el historial de pagos evita duplicar la reserva solo en el mes pagado', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [
      { id: 'paid-now', planned_amount: '100.00', is_active: true, starts_on: '2026-01-01' },
      { id: 'paid-before', planned_amount: '200.00', is_active: true, starts_on: '2026-01-01' },
    ],
    [
      { recurring_expense_id: 'paid-now', year: 2026, month: 11 },
      { recurring_expense_id: 'paid-before', year: 2026, month: 10 },
    ],
    '2026-11',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 20_000n)
  assert.equal(result.unknownRecurringCount, 0)
  assert.equal(result.freeMoneyCents, 80_000n)
})

test('un pago vinculado del mes evita reservar una obligación con inicio desconocido', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [{ id: 'legacy', planned_amount: '300.00', is_active: true, starts_on: null }],
    [{ recurring_expense_id: 'legacy', year: 2026, month: 11 }],
    '2026-11',
    null,
    true,
  )
  assert.equal(result.pendingRecurringCents, 0n)
  assert.equal(result.unknownRecurringCount, 0)
})

test('sin activar la migración conserva el cálculo anterior', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [{ id: 'legacy', planned_amount: '300.00', is_active: true, starts_on: null }],
    [],
    '2026-10',
    null,
  )
  assert.equal(result.pendingRecurringCents, 30_000n)
  assert.equal(result.unknownRecurringCount, 0)
})

test('una obligación de un solo mes aplica exclusivamente a ese período', () => {
  assert.equal(getRecurringApplicability('2026-12-01', '2026-11', '2026-12-01'), 'not_started')
  assert.equal(getRecurringApplicability('2026-12-01', '2026-12', '2026-12-01'), 'applies')
  assert.equal(getRecurringApplicability('2026-12-01', '2027-01', '2026-12-01'), 'ended')
})

test('los importes puntuales no generan reservas en meses posteriores', () => {
  const summary = { incomeCents: 50_000n, expenseCents: 0n, balanceCents: 50_000n }
  const expenses = [{ id: 'once', planned_amount: '120.00', is_active: true, starts_on: '2026-12-01', ends_on: '2026-12-01' }]
  assert.equal(calculateFreeMoney(summary, expenses, [], '2026-11', null, true).pendingRecurringCents, 0n)
  assert.equal(calculateFreeMoney(summary, expenses, [], '2026-12', null, true).pendingRecurringCents, 12_000n)
  assert.equal(calculateFreeMoney(summary, expenses, [], '2027-01', null, true).pendingRecurringCents, 0n)
})

test('una obligación recurrente con fin conserva meses anteriores', () => {
  const summary = { incomeCents: 50_000n, expenseCents: 0n, balanceCents: 50_000n }
  const expenses = [{ id: 'internet', planned_amount: '90.00', is_active: true, starts_on: '2026-10-01', ends_on: '2026-12-01' }]
  assert.equal(calculateFreeMoney(summary, expenses, [], '2026-11', null, true).pendingRecurringCents, 9_000n)
  assert.equal(calculateFreeMoney(summary, expenses, [{ recurring_expense_id: 'internet', year: 2026, month: 11 }], '2026-11', null, true).pendingRecurringCents, 0n)
  assert.equal(calculateFreeMoney(summary, expenses, [], '2027-01', null, true).pendingRecurringCents, 0n)
})
