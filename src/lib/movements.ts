import type { Category, FinancialTransaction } from '../hooks/useTransactions'
import type { CreditCardEntry } from './creditCard.ts'
import type { DeferredPurchase } from './deferredPurchases.ts'

export type MovementItem = FinancialTransaction & {
  source: 'transaction' | 'credit_card' | 'deferred'
  creditCardEntryType?: 'consumption' | 'correction'
  operationId?: string
}

function centsToAmount(cents: bigint) {
  const absolute = cents < 0n ? -cents : cents
  return `${cents < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`
}

export function mergeMovements(
  transactions: FinancialTransaction[],
  creditCardEntries: CreditCardEntry[],
  categories: Category[],
  spaceId: string | null,
  deferredPurchases: DeferredPurchase[] = [],
  deferredPaymentTransactionIds: Iterable<string> = [],
): MovementItem[] {
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]))
  const repaymentIds = new Set(deferredPaymentTransactionIds)
  const items: MovementItem[] = transactions.filter((transaction) => !repaymentIds.has(transaction.id)).map((transaction) => ({
    ...transaction,
    source: 'transaction',
    operationId: transaction.id,
    meal_type: transaction.meal_type ?? null,
  }))

  if (spaceId) {
    const entriesById = new Map(creditCardEntries.map((entry) => [entry.id, entry]))
    for (const entry of creditCardEntries) {
      if (entry.entryType === 'opening_balance' || entry.entryType === 'payment') continue
      const signedCents = entry.entryType === 'correction'
        ? BigInt(entry.correctionSign ?? 0) * entry.amountCents
        : entry.amountCents
      const isCorrection = entry.entryType === 'correction'
      const originalEntry = isCorrection && entry.correctsEntryId ? entriesById.get(entry.correctsEntryId) : null
      const operationId = `credit-card:${isCorrection ? entry.correctsEntryId ?? entry.id : entry.id}`
      items.push({
        id: `credit-card:${entry.id}`,
        space_id: spaceId,
        created_by: entry.createdBy ?? '',
        transaction_type: 'expense',
        amount: centsToAmount(signedCents),
        category_id: entry.categoryId ?? '',
        description: entry.description || (isCorrection ? 'Corrección de compra con tarjeta' : 'Compra con tarjeta'),
        occurred_on: entry.occurredOn,
        created_at: entry.createdAt ?? `${entry.occurredOn}T12:00:00.000Z`,
        categories: entry.categoryId ? { name: categoryNames.get(entry.categoryId) ?? entry.categoryId } : null,
        meal_type: isCorrection ? originalEntry?.mealType ?? null : entry.mealType ?? null,
        source: 'credit_card',
        creditCardEntryType: isCorrection ? 'correction' : 'consumption',
        operationId,
      })
    }
  }

  if (spaceId) {
    for (const purchase of deferredPurchases) {
      if (purchase.space_id !== spaceId || purchase.status === 'cancelled') continue
      items.push({
        id: `deferred:${purchase.id}`,
        operationId: `deferred:${purchase.id}`,
        space_id: purchase.space_id,
        created_by: purchase.created_by,
        transaction_type: 'expense',
        amount: purchase.amount,
        category_id: purchase.category_id,
        description: purchase.description || 'Compra para pagar después',
        occurred_on: purchase.occurred_on,
        created_at: purchase.created_at,
        categories: { name: categoryNames.get(purchase.category_id) ?? purchase.category_id },
        source: 'deferred',
        meal_type: null,
      })
    }
  }

  return items.sort((left, right) => right.occurred_on.localeCompare(left.occurred_on)
    || right.created_at.localeCompare(left.created_at)
    || right.id.localeCompare(left.id))
}
