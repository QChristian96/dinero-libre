import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createSubmissionGuard,
  getMonthBounds,
  getReconciliationCutoff,
  getReconciliationState,
  parseIntegerCents,
  parsePenInputToCents,
} from '../src/lib/reconciliation.ts'

test('convierte céntimos enteros sin perder precisión', () => {
  assert.equal(parseIntegerCents('1419434'), 1_419_434n)
  assert.equal(parseIntegerCents(-125), -125n)
  assert.throws(() => parseIntegerCents(Number.MAX_SAFE_INTEGER + 1))
  assert.equal(parsePenInputToCents('14194,34'), 1_419_434n)
  assert.equal(parsePenInputToCents('-20.5'), -2_050n)
  assert.equal(parsePenInputToCents('1.234'), null)
})

test('calcula fin de mes y limita conciliación a hoy', () => {
  assert.deepEqual(getMonthBounds('2028-02'), { start: '2028-02-01', end: '2028-02-29' })
  assert.equal(getReconciliationCutoff('2026-10', '2026-11-28'), '2026-10-31')
  assert.equal(getReconciliationCutoff('2026-11', '2026-11-28'), '2026-11-28')
  assert.equal(getReconciliationCutoff('2026-12', '2026-11-28'), null)
})

test('distingue conciliaciones activas, revertidas y reversiones', () => {
  const reversedIds = new Set(['original'])
  assert.equal(getReconciliationState('active', null, reversedIds), 'active')
  assert.equal(getReconciliationState('original', null, reversedIds), 'reversed')
  assert.equal(getReconciliationState('reversal', 'original', reversedIds), 'reversal')
})

test('impide iniciar dos envíos mientras el primero sigue pendiente', async () => {
  const guard = createSubmissionGuard()
  let release: (() => void) | null = null
  const pending = guard.run(async () => await new Promise<string>((resolve) => { release = () => resolve('ok') }))
  const duplicate = await guard.run(async () => 'duplicado')

  assert.deepEqual(duplicate, { started: false })
  assert.ok(release)
  release()
  assert.deepEqual(await pending, { started: true, value: 'ok' })
  assert.deepEqual(await guard.run(async () => 'reintento'), { started: true, value: 'reintento' })
})
