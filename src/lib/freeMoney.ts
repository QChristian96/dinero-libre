import type { MonthlySummary } from './financialSummary'
import { toCents } from './financialSummary.ts'
import { getEffectiveRecurringAmount } from './recurringMonthlyAmounts.ts'
import { getRecurringApplicability } from './recurringValidity.ts'

export type RecurringReservation = {
  id: string
  planned_amount: string | number
  monthly_planned_amount?: string | number | null
  amount_mode?: 'fixed' | 'variable'
  is_active: boolean
  starts_on?: string | null
  ends_on?: string | null
}

export type RecurringPayment = {
  recurring_expense_id: string
  year: number
  month: number
}

export type FreeMoneyResult = {
  pendingRecurringCents: bigint
  savingsReservedCents: bigint
  freeMoneyCents: bigint
  unknownRecurringCount: number
}

export function calculateFreeMoney(
  summary: MonthlySummary,
  recurringExpenses: RecurringReservation[],
  payments: RecurringPayment[],
  monthValue: string,
  savingsAmount: string | number | null,
  validityEnabled = false,
  additionalPaidExpenseIds: Iterable<string> = [],
): FreeMoneyResult {
  const [year, month] = monthValue.split('-').map(Number)
  const paidExpenseIds = new Set(payments.filter((payment) => payment.year === year && payment.month === month).map((payment) => payment.recurring_expense_id))
  for (const expenseId of additionalPaidExpenseIds) paidExpenseIds.add(expenseId)
  let unknownRecurringCount = 0
  const pendingRecurringCents = recurringExpenses.reduce((total, expense) => {
    if (!expense.is_active || paidExpenseIds.has(expense.id)) return total
    if (validityEnabled) {
      const applicability = getRecurringApplicability(expense.starts_on, monthValue, expense.ends_on)
      if (applicability === 'not_started' || applicability === 'ended') return total
      if (applicability === 'unknown') {
        // Compatibilidad financiera: una obligación anterior sin mes de inicio
        // conserva exactamente la reserva que tenía antes de activar la bandera.
        // NULL significa inicio desconocido, no obligación inexistente.
        unknownRecurringCount += 1
      }
    }
    return total + toCents(getEffectiveRecurringAmount(expense))
  }, 0n)
  const savingsReservedCents = savingsAmount === null ? 0n : toCents(savingsAmount)
  return {
    pendingRecurringCents,
    savingsReservedCents,
    freeMoneyCents: summary.incomeCents - summary.expenseCents - pendingRecurringCents - savingsReservedCents,
    unknownRecurringCount,
  }
}
