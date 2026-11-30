import type { Category, FinancialTransaction } from '../hooks/useTransactions'
import { toCents } from './financialSummary.ts'

export type CategoryExpenseSummary = {
  categoryId: string
  categoryName: string
  amountCents: bigint
  percentageBasisPoints: bigint
  movementCount: number
}

export type ExpenseAnalytics = {
  totalExpenseCents: bigint
  categories: CategoryExpenseSummary[]
}

export function filterExpenseTransactions(
  transactions: FinancialTransaction[],
  spaceId: string,
  month: string,
  categoryId?: string,
) {
  return transactions.filter((transaction) => transaction.space_id === spaceId
    && transaction.transaction_type === 'expense'
    && transaction.occurred_on.startsWith(month)
    && (!categoryId || transaction.category_id === categoryId))
}

export function aggregateExpensesByCategory(
  transactions: FinancialTransaction[],
  categories: Category[],
  spaceId: string,
  month: string,
): ExpenseAnalytics {
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]))
  const totals = new Map<string, { amountCents: bigint; movementCount: number }>()
  let totalExpenseCents = 0n

  for (const transaction of filterExpenseTransactions(transactions, spaceId, month)) {
    const amountCents = toCents(transaction.amount)
    totalExpenseCents += amountCents
    const current = totals.get(transaction.category_id) ?? { amountCents: 0n, movementCount: 0 }
    totals.set(transaction.category_id, {
      amountCents: current.amountCents + amountCents,
      movementCount: current.movementCount + 1,
    })
  }

  const summaries = [...totals.entries()].map(([categoryId, value]) => ({
    categoryId,
    categoryName: categoryNames.get(categoryId) ?? categoryId,
    amountCents: value.amountCents,
    percentageBasisPoints: totalExpenseCents > 0n ? (value.amountCents * 10000n) / totalExpenseCents : 0n,
    movementCount: value.movementCount,
  }))
  summaries.sort((left, right) => {
    if (left.amountCents !== right.amountCents) return left.amountCents > right.amountCents ? -1 : 1
    return left.categoryName.localeCompare(right.categoryName, 'es')
  })

  return { totalExpenseCents, categories: summaries }
}

export function formatExpensePercentage(basisPoints: bigint) {
  const absolute = basisPoints < 0n ? -basisPoints : basisPoints
  const roundedTenths = (absolute + 5n) / 10n
  return `${basisPoints < 0n ? '-' : ''}${roundedTenths / 10n}.${roundedTenths % 10n}%`
}
