import type { FinancialTransaction, TransactionType } from '../hooks/useTransactions'

export type DatePreset = 'today' | 'yesterday' | 'other'

export function getLocalDateValue(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function getLocalYesterdayValue(date = new Date()) {
  return getLocalDateValue(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1, 12))
}

export function getDatePreset(value: string, today = getLocalDateValue(), yesterday = getLocalYesterdayValue()): DatePreset {
  if (value === today) return 'today'
  if (value === yesterday) return 'yesterday'
  return 'other'
}

export function parsePositiveAmount(value: string) {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const amount = Number(normalized)
  return Number.isFinite(amount) && amount > 0 ? amount : null
}

export function getRecentCategoryIds(transactions: FinancialTransaction[], transactionType: TransactionType, limit = 4) {
  const sorted = transactions
    .filter((transaction) => transaction.transaction_type === transactionType)
    .slice()
    .sort((left, right) => right.occurred_on.localeCompare(left.occurred_on) || right.created_at.localeCompare(left.created_at))
  const categoryIds: string[] = []
  for (const transaction of sorted) {
    if (categoryIds.includes(transaction.category_id)) continue
    categoryIds.push(transaction.category_id)
    if (categoryIds.length === limit) break
  }
  return categoryIds
}
