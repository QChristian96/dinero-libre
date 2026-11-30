import type { MovementItem } from './movements.ts'
import { calculateBudgetProgress, toCents, type BudgetProgress } from './financialSummary.ts'

export type CategoryBudgetSpend = {
  categoryId: string
  spentCents: bigint
}

export type MealTypeBreakdown = {
  homeCents: bigint
  preparedCents: bigint
  unclassifiedCents: bigint
  totalCents: bigint
}

export type SmallExpenseSummary = {
  count: number
  totalCents: bigint
  maxCents: bigint
}

function isExpenseInScope(movement: MovementItem, spaceId: string, month: string, categoryId?: string) {
  return movement.space_id === spaceId
    && movement.transaction_type === 'expense'
    && movement.occurred_on.startsWith(month)
    && (!categoryId || movement.category_id === categoryId)
}

export function sumCategoryExpenseCents(
  movements: MovementItem[],
  spaceId: string,
  month: string,
  categoryId: string,
) {
  return movements.reduce((total, movement) => {
    if (!isExpenseInScope(movement, spaceId, month, categoryId)) return total
    return total + toCents(movement.amount)
  }, 0n)
}

export function calculateCategoryBudgetProgress(budgetAmount: string | number, spentCents: bigint): BudgetProgress {
  return calculateBudgetProgress(budgetAmount, spentCents)
}

export function getMealTypeBreakdown(
  movements: MovementItem[],
  spaceId: string,
  month: string,
  categoryId = 'alimentacion',
): MealTypeBreakdown {
  let homeCents = 0n
  let preparedCents = 0n
  let unclassifiedCents = 0n

  for (const movement of movements) {
    if (!isExpenseInScope(movement, spaceId, month, categoryId)) continue
    const amount = toCents(movement.amount)
    if (movement.meal_type === 'home') homeCents += amount
    else if (movement.meal_type === 'prepared') preparedCents += amount
    else unclassifiedCents += amount
  }

  return {
    homeCents,
    preparedCents,
    unclassifiedCents,
    totalCents: homeCents + preparedCents + unclassifiedCents,
  }
}

/**
 * Agrupa consumos TC con sus correcciones para evaluar el importe neto real de
 * cada operación. Cada operación se cuenta en el mes de su gasto original; las
 * correcciones posteriores ajustan ese importe sin crear una operación nueva.
 */
export function summarizeSmallExpenses(
  movements: MovementItem[],
  spaceId: string,
  month: string,
  maxCents = 1000n,
): SmallExpenseSummary {
  const operations = new Map<string, MovementItem[]>()

  for (const movement of movements) {
    if (movement.space_id !== spaceId || movement.transaction_type !== 'expense') continue
    const operationId = movement.operationId ?? movement.id
    const current = operations.get(operationId) ?? []
    current.push(movement)
    operations.set(operationId, current)
  }

  let count = 0
  let totalCents = 0n
  for (const operation of operations.values()) {
    const original = operation.find((movement) => movement.creditCardEntryType !== 'correction') ?? operation[0]
    if (!original?.occurred_on.startsWith(month)) continue
    const netCents = operation.reduce((total, movement) => total + toCents(movement.amount), 0n)
    if (netCents <= 0n || netCents > maxCents) continue
    count += 1
    totalCents += netCents
  }

  return { count, totalCents, maxCents }
}
