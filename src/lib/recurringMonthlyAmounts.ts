export type RecurringMonthlyAmount = {
  recurring_expense_id: string
  year: number
  month: number
  planned_amount: string | number
  created_by: string
  updated_by: string
  created_at: string
  updated_at: string
}

type RecurringAmountSource = {
  planned_amount: string | number
  amount_mode?: 'fixed' | 'variable'
  monthly_planned_amount?: string | number | null
}

export function findRecurringMonthlyAmount(
  amounts: RecurringMonthlyAmount[],
  recurringExpenseId: string,
  monthValue: string,
) {
  const [year, month] = monthValue.split('-').map(Number)
  return amounts.find((amount) => amount.recurring_expense_id === recurringExpenseId && amount.year === year && amount.month === month) ?? null
}

export function getEffectiveRecurringAmount(expense: RecurringAmountSource) {
  return expense.amount_mode === 'variable' && expense.monthly_planned_amount !== null && expense.monthly_planned_amount !== undefined
    ? expense.monthly_planned_amount
    : expense.planned_amount
}

export function hasSpecificMonthlyAmount(expense: RecurringAmountSource) {
  return expense.amount_mode === 'variable' && expense.monthly_planned_amount !== null && expense.monthly_planned_amount !== undefined
}
