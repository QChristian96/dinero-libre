import type { MealType } from './mealTypes.ts'

export type CreditCardEntryType = 'opening_balance' | 'consumption' | 'payment' | 'correction'

export type CreditCardEntry = {
  id: string
  creditCardId: string
  entryType: CreditCardEntryType
  amountCents: bigint
  categoryId: string | null
  mealType?: MealType | null
  occurredOn: string
  idempotencyKey: string
  correctsEntryId?: string | null
  correctionSign?: -1 | 1 | null
  description?: string | null
  createdBy?: string
  createdAt?: string
}

export type CreditCardRecurringPayment = {
  creditCardEntryId: string
  recurringExpenseId: string
  year: number
  month: number
}

export type CreditCardRecurringPaymentDetail = CreditCardRecurringPayment & {
  amountCents: bigint
  occurredOn: string
}

export type CreditCardPosition = {
  openingBalanceCents: bigint
  consumptionCents: bigint
  paymentCents: bigint
  pendingDebtCents: bigint
  cashChangeCents: bigint
}

export function calculateCreditCardPosition(entries: CreditCardEntry[], throughDate: string): CreditCardPosition {
  let openingBalanceCents = 0n
  let consumptionCents = 0n
  let paymentCents = 0n
  for (const entry of entries) {
    if (entry.occurredOn > throughDate) continue
    if (entry.entryType === 'opening_balance') openingBalanceCents += entry.amountCents
    else if (entry.entryType === 'consumption') consumptionCents += entry.amountCents
    else if (entry.entryType === 'correction') consumptionCents += BigInt(entry.correctionSign ?? 0) * entry.amountCents
    else paymentCents += entry.amountCents
  }
  return {
    openingBalanceCents,
    consumptionCents,
    paymentCents,
    pendingDebtCents: openingBalanceCents + consumptionCents - paymentCents,
    cashChangeCents: -paymentCents,
  }
}

export function getCreditCardEntrySignedCents(entry: CreditCardEntry) {
  if (entry.entryType === 'correction') return BigInt(entry.correctionSign ?? 0) * entry.amountCents
  if (entry.entryType === 'payment') return -entry.amountCents
  return entry.amountCents
}

export function getCreditCardCorrectedEntryIds(entries: CreditCardEntry[]) {
  return new Set(entries.flatMap((entry) => entry.correctsEntryId ? [entry.correctsEntryId] : []))
}

export function getCreditCardEntryNetCents(entry: CreditCardEntry, entries: CreditCardEntry[]) {
  const correction = entries.find((candidate) => candidate.correctsEntryId === entry.id)
  return entry.amountCents + (correction ? getCreditCardEntrySignedCents(correction) : 0n)
}

export function getCreditCardRecurringPaymentDetails(
  entries: CreditCardEntry[],
  links: CreditCardRecurringPayment[],
): CreditCardRecurringPaymentDetail[] {
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]))
  return links.flatMap((link) => {
    const entry = entriesById.get(link.creditCardEntryId)
    if (!entry) return []
    return [{ ...link, amountCents: getCreditCardEntryNetCents(entry, entries), occurredOn: entry.occurredOn }]
  })
}

export function calculateCreditCardAvailable(input: {
  cashBalanceBeforeCardPaymentsCents: bigint
  entries: CreditCardEntry[]
  throughDate: string
  pendingRecurringCents: bigint
  savingsReservedCents: bigint
  reportedBilledCents?: bigint | null
}) {
  const position = calculateCreditCardPosition(input.entries, input.throughDate)
  const cashBalanceCents = input.cashBalanceBeforeCardPaymentsCents + position.cashChangeCents
  return {
    ...position,
    cashBalanceCents,
    reportedBilledCents: input.reportedBilledCents ?? null,
    availableCents: cashBalanceCents - position.pendingDebtCents - input.pendingRecurringCents - input.savingsReservedCents,
  }
}

export function getCreditCardConsumptionsForMonth(entries: CreditCardEntry[], month: string) {
  return entries.filter((entry) => entry.entryType === 'consumption' && entry.occurredOn.startsWith(month))
}

export function aggregateCreditCardConsumptionsByCategory(entries: CreditCardEntry[], month: string) {
  const totals = new Map<string, bigint>()
  for (const entry of entries.filter((item) => (item.entryType === 'consumption' || item.entryType === 'correction') && item.occurredOn.startsWith(month))) {
    if (!entry.categoryId) continue
    const amount = entry.entryType === 'correction' ? BigInt(entry.correctionSign ?? 0) * entry.amountCents : entry.amountCents
    totals.set(entry.categoryId, (totals.get(entry.categoryId) ?? 0n) + amount)
  }
  return totals
}

export function getCreditCardPaidRecurringExpenseIds(
  links: CreditCardRecurringPayment[],
  year: number,
  month: number,
) {
  return new Set(links.filter((link) => link.year === year && link.month === month).map((link) => link.recurringExpenseId))
}

export function canApplyCreditCardPayment(pendingDebtCents: bigint, paymentCents: bigint) {
  return paymentCents > 0n && paymentCents <= pendingDebtCents
}

export function getCreditCardCorrectionDelta(originalAmountCents: bigint, correctedAmountCents: bigint) {
  if (originalAmountCents <= 0n || correctedAmountCents <= 0n || originalAmountCents === correctedAmountCents) return null
  return correctedAmountCents - originalAmountCents
}
