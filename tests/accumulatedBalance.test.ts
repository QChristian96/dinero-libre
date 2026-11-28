import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateAccumulatedBalance, calculateEstimatedFreeMoney, type BalanceEntry } from '../src/lib/accumulatedBalance.ts'

const openingAndNovember: BalanceEntry[] = [
  { kind: 'opening', amountCents: 1_000_000n, occurredOn: '2026-11-01' },
  { kind: 'opening', amountCents: 419_434n, occurredOn: '2026-11-02' },
  { kind: 'expense', amountCents: 200_000n, occurredOn: '2026-11-20' },
]

test('arrastra varias fuentes de apertura a un mes vacío sin duplicar sus importes', () => {
  const november = calculateAccumulatedBalance(openingAndNovember, '2026-11-30')
  const december = calculateAccumulatedBalance(openingAndNovember, '2026-12-31')

  assert.equal(november.accumulatedCents, 1_219_434n)
  assert.equal(december.accumulatedCents, november.accumulatedCents)
  assert.equal(december.openingCents, 1_419_434n)
})

test('conserva saldos acumulados negativos', () => {
  const result = calculateAccumulatedBalance([
    { kind: 'income', amountCents: 50_000n, occurredOn: '2026-01-05' },
    { kind: 'expense', amountCents: 75_000n, occurredOn: '2026-01-06' },
  ], '2026-02-28')

  assert.equal(result.accumulatedCents, -25_000n)
})

test('un movimiento histórico modifica coherentemente todos los cierres posteriores', () => {
  const entries: BalanceEntry[] = [
    ...openingAndNovember,
    { kind: 'income', amountCents: 30_000n, occurredOn: '2026-11-15' },
  ]

  assert.equal(calculateAccumulatedBalance(entries, '2026-10-31').accumulatedCents, 0n)
  assert.equal(calculateAccumulatedBalance(entries, '2026-12-31').accumulatedCents, 1_249_434n)
})

test('aplica conciliaciones positivas, negativas y su reversión como ajustes trazables', () => {
  const entries: BalanceEntry[] = [
    { kind: 'income', amountCents: 100_000n, occurredOn: '2026-01-01' },
    { kind: 'adjustment', amountCents: 5_000n, occurredOn: '2026-01-31' },
    { kind: 'adjustment', amountCents: -2_000n, occurredOn: '2026-02-28' },
    { kind: 'adjustment', amountCents: -5_000n, occurredOn: '2026-03-01' },
  ]

  assert.equal(calculateAccumulatedBalance(entries, '2026-01-31').accumulatedCents, 105_000n)
  assert.equal(calculateAccumulatedBalance(entries, '2026-02-28').accumulatedCents, 103_000n)
  assert.equal(calculateAccumulatedBalance(entries, '2026-03-31').adjustmentCents, -2_000n)
})

test('no vuelve a reservar una obligación ya pagada cuyo gasto está en el saldo', () => {
  const balanceAfterLinkedExpense = calculateAccumulatedBalance([
    { kind: 'opening', amountCents: 100_000n, occurredOn: '2026-01-01' },
    { kind: 'expense', amountCents: 20_000n, occurredOn: '2026-01-15' },
  ], '2026-01-31')

  const onlyUnpaidObligations = 10_000n
  assert.equal(balanceAfterLinkedExpense.accumulatedCents, 80_000n)
  assert.equal(calculateEstimatedFreeMoney(balanceAfterLinkedExpense.accumulatedCents, onlyUnpaidObligations, 5_000n), 65_000n)
})
