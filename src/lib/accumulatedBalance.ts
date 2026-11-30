export type BalanceEntry = {
  kind: 'opening' | 'income' | 'expense' | 'card_payment' | 'adjustment'
  amountCents: bigint
  occurredOn: string
}

export type AccumulatedBalance = {
  openingCents: bigint
  ordinaryIncomeCents: bigint
  expenseCents: bigint
  adjustmentCents: bigint
  accumulatedCents: bigint
}

export function calculateAccumulatedBalance(entries: BalanceEntry[], throughDate: string): AccumulatedBalance {
  let openingCents = 0n
  let ordinaryIncomeCents = 0n
  let expenseCents = 0n
  let adjustmentCents = 0n

  for (const entry of entries) {
    if (entry.occurredOn > throughDate) continue
    if (entry.kind === 'opening') openingCents += entry.amountCents
    else if (entry.kind === 'income') ordinaryIncomeCents += entry.amountCents
    else if (entry.kind === 'expense' || entry.kind === 'card_payment') expenseCents += entry.amountCents
    else adjustmentCents += entry.amountCents
  }

  return {
    openingCents,
    ordinaryIncomeCents,
    expenseCents,
    adjustmentCents,
    accumulatedCents: openingCents + ordinaryIncomeCents - expenseCents + adjustmentCents,
  }
}

export function calculateEstimatedFreeMoney(
  accumulatedCents: bigint,
  pendingRecurringCents: bigint,
  savingsReservedCents: bigint,
  creditCardDebtCents = 0n,
) {
  return accumulatedCents - pendingRecurringCents - savingsReservedCents - creditCardDebtCents
}
