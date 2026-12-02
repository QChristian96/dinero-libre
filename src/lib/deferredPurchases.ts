import { toCents } from './financialSummary.ts'

/** Una compra a crédito reconoce el gasto en la compra, no al pagar la deuda. */
export type DeferredPurchase = {
  id: string
  space_id: string
  amount: string | number
  category_id: string
  description: string | null
  occurred_on: string
  due_on: string | null
  created_by: string
  created_at: string
  status?: 'active' | 'cancelled'
  updated_at?: string
}

export type DeferredPurchaseChange = {
  id: string
  deferred_purchase_id: string
  action: 'correct' | 'cancel'
  reason: string
  changed_at: string
  changed_by: string
  before_data: Record<string, unknown>
  after_data: Record<string, unknown>
}

export type DeferredPayment = {
  id: string
  deferred_purchase_id: string
  transaction_id: string
  amount: string | number
  occurred_on: string
}

export function getDeferredRemainingCents(
  purchase: DeferredPurchase,
  payments: DeferredPayment[],
  throughDate: string,
) {
  const principal = purchase.status !== 'cancelled' && purchase.occurred_on <= throughDate ? toCents(purchase.amount) : 0n
  if (principal === 0n) return 0n
  const paid = payments.reduce((sum, payment) =>
    payment.deferred_purchase_id === purchase.id && payment.occurred_on <= throughDate
      ? sum + toCents(payment.amount)
      : sum, 0n)
  return principal - paid
}

export function totalDeferredDebtCents(purchases: DeferredPurchase[], payments: DeferredPayment[], throughDate: string) {
  return purchases.reduce((sum, purchase) => sum + getDeferredRemainingCents(purchase, payments, throughDate), 0n)
}

/** Los abonos son salidas de efectivo, pero NO gastos nuevamente. */
export function toDeferredSpending(purchases: DeferredPurchase[], spaceId: string) {
  return purchases.filter((purchase) => purchase.space_id === spaceId && purchase.status !== 'cancelled')
    .map((purchase) => ({
      id: `deferred:${purchase.id}`,
      occurred_on: purchase.occurred_on,
      amount: purchase.amount,
      category_id: purchase.category_id,
      description: purchase.description,
    }))
}
