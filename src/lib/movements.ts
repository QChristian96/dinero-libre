import type { Category, FinancialTransaction } from '../hooks/useTransactions'
import type { CreditCardEntry } from './creditCard.ts'

export type MovementItem = FinancialTransaction & {
  source: 'transaction' | 'credit_card'
  creditCardEntryType?: 'consumption' | 'correction'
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
): MovementItem[] {
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]))
  const items: MovementItem[] = transactions.map((transaction) => ({ ...transaction, source: 'transaction' }))

  if (spaceId) {
    for (const entry of creditCardEntries) {
      if (entry.entryType === 'opening_balance' || entry.entryType === 'payment') continue
      const signedCents = entry.entryType === 'correction'
        ? BigInt(entry.correctionSign ?? 0) * entry.amountCents
        : entry.amountCents
      const isCorrection = entry.entryType === 'correction'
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
        source: 'credit_card',
        creditCardEntryType: isCorrection ? 'correction' : 'consumption',
      })
    }
  }

  return items.sort((left, right) => right.occurred_on.localeCompare(left.occurred_on)
    || right.created_at.localeCompare(left.created_at)
    || right.id.localeCompare(left.id))
}
