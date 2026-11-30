import assert from 'node:assert/strict'
import test from 'node:test'
import { aggregateCreditCardConsumptionsByCategory, calculateCreditCardAvailable, calculateCreditCardPosition, canApplyCreditCardPayment, getCreditCardConsumptionsForMonth, getCreditCardCorrectionDelta, getCreditCardEntryNetCents, getCreditCardPaidRecurringExpenseIds, getCreditCardRecurringPaymentDetails, type CreditCardEntry } from '../src/lib/creditCard.ts'
import { calculateAccumulatedBalance, calculateEstimatedFreeMoney } from '../src/lib/accumulatedBalance.ts'
import { calculateFreeMoney } from '../src/lib/freeMoney.ts'

function entry(id: string, entryType: CreditCardEntry['entryType'], amountCents: bigint, occurredOn: string, categoryId: string | null = null): CreditCardEntry {
  return { id, creditCardId: 'card', entryType, amountCents, occurredOn, categoryId, idempotencyKey: `${id}-key` }
}

const consumptions = [
  entry('internet', 'consumption', 9_000n, '2026-11-10', 'servicios'),
  entry('luz', 'consumption', 18_550n, '2026-11-12', 'servicios'),
  entry('gpt', 'consumption', 7_990n, '2026-11-14', 'entretenimiento'),
  entry('salida', 'consumption', 18_000n, '2026-11-16', 'entretenimiento'),
  entry('supermercado', 'consumption', 12_000n, '2026-11-18', 'alimentacion'),
]

test('una compra normal con TC aumenta deuda y gasto sin reducir efectivo', () => {
  const result = calculateCreditCardAvailable({ cashBalanceBeforeCardPaymentsCents: 100_000n, entries: [entry('purchase', 'consumption', 18_000n, '2026-11-10', 'entretenimiento')], throughDate: '2026-11-30', pendingRecurringCents: 0n, savingsReservedCents: 0n })
  assert.equal(result.consumptionCents, 18_000n)
  assert.equal(result.cashBalanceCents, 100_000n)
  assert.equal(result.pendingDebtCents, 18_000n)
  assert.equal(result.availableCents, 82_000n)
})

test('el ejemplo aprobado suma S/ 655.40 de consumos', () => {
  assert.equal(calculateCreditCardPosition(consumptions, '2026-11-30').pendingDebtCents, 65_540n)
})

test('tres obligaciones atendidas con TC se identifican sin duplicar períodos', () => {
  const paid = getCreditCardPaidRecurringExpenseIds([
    { creditCardEntryId: 'internet', recurringExpenseId: 'internet', year: 2026, month: 11 },
    { creditCardEntryId: 'luz', recurringExpenseId: 'luz', year: 2026, month: 11 },
    { creditCardEntryId: 'gpt', recurringExpenseId: 'gpt', year: 2026, month: 11 },
  ], 2026, 11)
  assert.deepEqual([...paid].sort(), ['gpt', 'internet', 'luz'])
})

test('pago total reduce efectivo y deuda sin volver a reducir disponible', () => {
  const before = calculateCreditCardAvailable({ cashBalanceBeforeCardPaymentsCents: 100_000n, entries: consumptions, throughDate: '2026-11-30', pendingRecurringCents: 0n, savingsReservedCents: 0n })
  const after = calculateCreditCardAvailable({ cashBalanceBeforeCardPaymentsCents: 100_000n, entries: [...consumptions, entry('payment', 'payment', 65_540n, '2026-11-30')], throughDate: '2026-11-30', pendingRecurringCents: 0n, savingsReservedCents: 0n })
  assert.equal(after.pendingDebtCents, 0n)
  assert.equal(after.cashBalanceCents, 34_460n)
  assert.equal(after.availableCents, before.availableCents)
})

test('pago parcial S/ 400 conserva deuda S/ 255.40 y el mismo disponible', () => {
  const result = calculateCreditCardAvailable({ cashBalanceBeforeCardPaymentsCents: 100_000n, entries: [...consumptions, entry('partial', 'payment', 40_000n, '2026-11-30')], throughDate: '2026-11-30', pendingRecurringCents: 0n, savingsReservedCents: 0n })
  assert.equal(result.cashBalanceCents, 60_000n)
  assert.equal(result.pendingDebtCents, 25_540n)
  assert.equal(result.availableCents, 34_460n)
})

test('un pago del mes posterior afecta efectivo y deuda desde su propia fecha', () => {
  const entries = [...consumptions, entry('dec-payment', 'payment', 65_540n, '2026-12-05')]
  assert.equal(calculateCreditCardPosition(entries, '2026-11-30').pendingDebtCents, 65_540n)
  assert.equal(calculateCreditCardPosition(entries, '2026-12-31').pendingDebtCents, 0n)
})

test('presupuesto y estadísticas incluyen consumos por categoría pero no pagos al banco', () => {
  const entries = [...consumptions, entry('payment', 'payment', 40_000n, '2026-11-25')]
  assert.equal(getCreditCardConsumptionsForMonth(entries, '2026-11').reduce((sum, item) => sum + item.amountCents, 0n), 65_540n)
  const categories = aggregateCreditCardConsumptionsByCategory(entries, '2026-11')
  assert.equal(categories.get('servicios'), 27_550n)
  assert.equal(categories.get('entretenimiento'), 25_990n)
  assert.equal(categories.has('payment'), false)
})

test('un consumo de S/ 180 aumenta Alimentación y su pago bancario no la aumenta otra vez', () => {
  const purchase = entry('food', 'consumption', 18_000n, '2026-11-10', 'alimentacion')
  const payment = entry('food-payment', 'payment', 18_000n, '2026-12-05')
  assert.equal(aggregateCreditCardConsumptionsByCategory([purchase], '2026-11').get('alimentacion'), 18_000n)
  assert.equal(aggregateCreditCardConsumptionsByCategory([purchase, payment], '2026-11').get('alimentacion'), 18_000n)
})

test('obligaciones atendidas desaparecen de reservas y permanecen una vez en deuda', () => {
  const result = calculateFreeMoney(
    { incomeCents: 100_000n, expenseCents: 0n, balanceCents: 100_000n },
    [
      { id: 'internet', planned_amount: '90.00', is_active: true },
      { id: 'luz', planned_amount: '185.50', is_active: true },
      { id: 'gpt', planned_amount: '79.90', is_active: true },
    ],
    [],
    '2026-11',
    null,
    false,
    ['internet', 'luz', 'gpt'],
  )
  assert.equal(result.pendingRecurringCents, 0n)
  assert.equal(calculateEstimatedFreeMoney(100_000n, result.pendingRecurringCents, result.savingsReservedCents, 65_540n), 34_460n)
})

test('saldo inicial explícito crea deuda sin inventar gasto histórico', () => {
  const entries = [entry('opening', 'opening_balance', 20_000n, '2026-11-01')]
  const position = calculateCreditCardPosition(entries, '2026-11-30')
  assert.equal(position.openingBalanceCents, 20_000n)
  assert.equal(position.consumptionCents, 0n)
  assert.equal(getCreditCardConsumptionsForMonth(entries, '2026-11').length, 0)
})

test('sin operaciones de TC los cálculos anteriores permanecen sin cambios', () => {
  const result = calculateCreditCardAvailable({ cashBalanceBeforeCardPaymentsCents: 75_000n, entries: [], throughDate: '2026-11-30', pendingRecurringCents: 10_000n, savingsReservedCents: 5_000n })
  assert.equal(result.cashBalanceCents, 75_000n)
  assert.equal(result.pendingDebtCents, 0n)
  assert.equal(result.availableCents, 60_000n)
})

test('un pago excesivo o no positivo es inválido', () => {
  assert.equal(canApplyCreditCardPayment(65_540n, 65_541n), false)
  assert.equal(canApplyCreditCardPayment(65_540n, 0n), false)
  assert.equal(canApplyCreditCardPayment(65_540n, 40_000n), true)
})

test('el total facturado informado permanece separado de deuda y efectivo', () => {
  const result = calculateCreditCardAvailable({ cashBalanceBeforeCardPaymentsCents: 100_000n, entries: consumptions, throughDate: '2026-11-30', pendingRecurringCents: 0n, savingsReservedCents: 0n, reportedBilledCents: 50_000n })
  assert.equal(result.reportedBilledCents, 50_000n)
  assert.equal(result.pendingDebtCents, 65_540n)
  assert.equal(result.cashBalanceCents, 100_000n)
})

test('corregir una compra de S/ 180 a S/ 18 conserva historial y deja gasto/deuda netos en S/ 18', () => {
  const original = entry('original', 'consumption', 18_000n, '2026-11-10', 'alimentacion')
  const delta = getCreditCardCorrectionDelta(original.amountCents, 1_800n)
  assert.equal(delta, -16_200n)
  const correction: CreditCardEntry = { ...entry('correction', 'correction', 16_200n, '2026-11-10', 'alimentacion'), correctsEntryId: original.id, correctionSign: -1 }
  const entries = [original, correction]
  assert.equal(calculateCreditCardPosition(entries, '2026-11-30').pendingDebtCents, 1_800n)
  assert.equal(aggregateCreditCardConsumptionsByCategory(entries, '2026-11').get('alimentacion'), 1_800n)
  assert.equal(calculateCreditCardPosition(entries, '2026-11-30').cashChangeCents, 0n)
})

test('un pago TC reduce saldo acumulado en su fecha sin crear un segundo gasto de categoría', () => {
  const entries = [
    { kind: 'opening' as const, amountCents: 100_000n, occurredOn: '2026-11-01' },
    { kind: 'card_payment' as const, amountCents: 40_000n, occurredOn: '2026-12-05' },
  ]
  assert.equal(calculateAccumulatedBalance(entries, '2026-11-30').accumulatedCents, 100_000n)
  assert.equal(calculateAccumulatedBalance(entries, '2026-12-31').accumulatedCents, 60_000n)
})

test('pagos TC y conciliaciones se aplican por fecha sin alterar su trazabilidad', () => {
  const entries = [
    { kind: 'opening' as const, amountCents: 100_000n, occurredOn: '2026-11-01' },
    { kind: 'card_payment' as const, amountCents: 40_000n, occurredOn: '2026-11-20' },
    { kind: 'adjustment' as const, amountCents: 10_000n, occurredOn: '2026-11-30' },
  ]
  assert.equal(calculateAccumulatedBalance(entries, '2026-11-19').accumulatedCents, 100_000n)
  assert.equal(calculateAccumulatedBalance(entries, '2026-11-20').accumulatedCents, 60_000n)
  assert.equal(calculateAccumulatedBalance(entries, '2026-11-30').accumulatedCents, 70_000n)
})

test('una corrección igual, nula o negativa se rechaza en la lógica base', () => {
  assert.equal(getCreditCardCorrectionDelta(18_000n, 18_000n), null)
  assert.equal(getCreditCardCorrectionDelta(18_000n, 0n), null)
  assert.equal(getCreditCardCorrectionDelta(18_000n, -1n), null)
})

test('el importe neto de un consumo corregido conserva el original y aplica el asiento compensatorio', () => {
  const original = entry('original', 'consumption', 18_000n, '2026-11-10', 'alimentacion')
  const correction: CreditCardEntry = { ...entry('correction', 'correction', 16_200n, '2026-11-10', 'alimentacion'), correctsEntryId: original.id, correctionSign: -1 }
  assert.equal(getCreditCardEntryNetCents(original, [original, correction]), 1_800n)
  assert.equal(getCreditCardEntryNetCents(correction, [original, correction]), 16_200n)
})

test('los vínculos de obligaciones pagadas con TC muestran el importe neto y su período', () => {
  const original = entry('original', 'consumption', 18_000n, '2026-11-10', 'alimentacion')
  const correction: CreditCardEntry = { ...entry('correction', 'correction', 16_200n, '2026-11-10', 'alimentacion'), correctsEntryId: original.id, correctionSign: -1 }
  const details = getCreditCardRecurringPaymentDetails([original, correction], [
    { creditCardEntryId: 'original', recurringExpenseId: 'internet', year: 2026, month: 11 },
  ])
  assert.equal(details.length, 1)
  assert.equal(details[0].amountCents, 1_800n)
  assert.equal(details[0].occurredOn, '2026-11-10')
  assert.equal(details[0].year, 2026)
  assert.equal(details[0].month, 11)
})
