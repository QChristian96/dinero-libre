import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveRecurringConfiguration, type RecurringConfigurationVersion } from '../src/lib/recurringConfiguration.ts'

const base = { id: 'luz', name: 'Luz', planned_amount: '80.00', due_day: 15 }
const versions: RecurringConfigurationVersion[] = [
  { id: 'a', recurring_expense_id: 'luz', effective_month: '2026-12-01', scope: 'future', name: 'Luz eléctrica', planned_amount: '95.00', due_day: 16, updated_at: '' },
  { id: 'b', recurring_expense_id: 'luz', effective_month: '2027-01-01', scope: 'month', name: 'Luz de enero', planned_amount: '120.00', due_day: 17, updated_at: '' },
  { id: 'c', recurring_expense_id: 'luz', effective_month: '2027-02-01', scope: 'future', name: 'Electricidad', planned_amount: '100.00', due_day: 18, updated_at: '' },
]

test('conserva configuración anterior a todos los cambios', () => {
  assert.deepEqual(resolveRecurringConfiguration(base, versions, '2026-11'), base)
})

test('aplica la última versión desde el mes efectivo', () => {
  assert.equal(resolveRecurringConfiguration(base, versions, '2026-12').planned_amount, '95.00')
  assert.equal(resolveRecurringConfiguration(base, versions, '2027-03').planned_amount, '100.00')
  assert.equal(resolveRecurringConfiguration(base, versions, '2027-03').name, 'Electricidad')
})

test('la excepción de un mes prevalece y luego retoma la configuración normal', () => {
  const jan = resolveRecurringConfiguration(base, versions, '2027-01')
  assert.equal(jan.planned_amount, '120.00')
  assert.equal(jan.due_day, 17)
  assert.equal(resolveRecurringConfiguration(base, versions, '2027-02').planned_amount, '100.00')
})

test('ignora versiones de otras obligaciones y no muta el registro original', () => {
  const other = { ...versions[0], recurring_expense_id: 'agua', planned_amount: '999.00' }
  const result = resolveRecurringConfiguration(base, [other], '2026-12')
  assert.deepEqual(result, base)
  assert.equal(base.planned_amount, '80.00')
})
