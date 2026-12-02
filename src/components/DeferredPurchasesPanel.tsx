import { useState, type FormEvent } from 'react'
import { formatPen, toCents } from '../lib/financialSummary'
import { getLocalDateValue } from '../lib/transactionForm'
import { getDeferredRemainingCents, type DeferredPurchase, type DeferredPayment } from '../lib/deferredPurchases'

type Props = {
  purchases: DeferredPurchase[]
  payments: DeferredPayment[]
  isLoading: boolean
  error: string | null
  onRetry: () => void
  onPay: (purchaseId: string, amountCents: bigint, occurredOn: string, key: string) => Promise<string | null>
  onPaid: () => void
}

function DeferredPurchasesPanel({ purchases, payments, isLoading, error, onRetry, onPay, onPaid }: Props) {
  const [selected, setSelected] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(getLocalDateValue)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  // Esta lista representa lo que queda por pagar HOY, aunque la persona
  // esté consultando otro mes histórico en Plan.
  const cutoff = getLocalDateValue()
  const active = purchases.filter((purchase) => getDeferredRemainingCents(purchase, payments, cutoff) > 0n)
  const purchase = active.find((item) => item.id === selected) ?? null
  const pending = purchase ? getDeferredRemainingCents(purchase, payments, cutoff) : 0n

  const open = (item: DeferredPurchase) => {
    const remaining = getDeferredRemainingCents(item, payments, cutoff)
    setSelected(item.id)
    setAmount((Number(remaining) / 100).toFixed(2))
    setPaymentDate(getLocalDateValue())
    setKey(crypto.randomUUID())
    setMessage(null)
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!purchase || busy) return
    const value = amount.trim().replace(',', '.')
    if (!/^\d+(?:\.\d{1,2})?$/.test(value) || toCents(value) <= 0n || toCents(value) > pending) {
      setMessage('Ingresa un abono mayor que cero y que no supere la deuda pendiente.')
      return
    }
    if (paymentDate < purchase.occurred_on) {
      setMessage('La fecha del abono no puede ser anterior a la compra.')
      return
    }
    setBusy(true)
    const result = await onPay(purchase.id, toCents(value), paymentDate, key)
    setBusy(false)
    if (result) { setMessage(result); return }
    setKey(crypto.randomUUID())
    setSelected(null)
    setMessage(null)
    onPaid()
  }

  if (isLoading) return <p className="transaction-state">Cargando compras pendientes…</p>
  if (error) return <p className="transaction-state error" role="alert">{error} <button type="button" onClick={onRetry}>Reintentar</button></p>

  return <section className="deferred-purchases-panel" aria-label="Compras para pagar después">
    <div className="section-heading"><div><p className="eyebrow">POR PAGAR</p><h2>Compras pendientes</h2></div></div>
    {active.length === 0 ? <p className="transaction-state empty">No tienes compras a crédito pendientes en este período.</p>
      : <div className="deferred-purchases-list">{active.map((item) => <button type="button" key={item.id} className="ux-upcoming-item" onClick={() => open(item)}>
        <span className="ux-upcoming-symbol" aria-hidden="true">🧾</span>
        <span className="ux-upcoming-text"><strong>{item.description || 'Compra a crédito'}</strong><small>{item.due_on ? `Pagar hasta ${item.due_on}` : 'Pendiente de pago'}</small></span>
        <strong className="ux-upcoming-money">{formatPen(getDeferredRemainingCents(item, payments, cutoff))}</strong>
        <span className="ux-upcoming-arrow" aria-hidden="true">›</span>
      </button>)}</div>}
    {purchase && <div className="deferred-payment-backdrop" role="presentation" onMouseDown={() => { if (!busy) setSelected(null) }}>
      <section role="dialog" aria-modal="true" aria-labelledby="deferred-payment-title" className="deferred-payment-dialog" onMouseDown={(event) => event.stopPropagation()}>
        <div className="section-heading"><h2 id="deferred-payment-title">Abonar a esta compra</h2><button type="button" className="text-button" onClick={() => setSelected(null)} disabled={busy}>Cerrar</button></div>
        <p>{purchase.description || 'Compra a crédito'} · Falta pagar <strong>{formatPen(pending)}</strong></p>
        <form onSubmit={submit}>
          <label>¿Cuánto pagarás? <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={busy} required/></label>
          <label>¿Cuándo pagaste? <input type="date" value={paymentDate} min={purchase.occurred_on} max={getLocalDateValue()} onChange={(event) => setPaymentDate(event.target.value)} disabled={busy} required/></label>
          <small>El abono reduce tu efectivo y tu deuda. No se cuenta como otro gasto.</small>
          {message && <p className="form-error" role="alert">{message}</p>}
          <div className="ux-savings-actions">
            <button type="button" className="text-button" onClick={() => setSelected(null)} disabled={busy}>Cancelar</button>
            <button type="submit" className="ux-savings-primary" disabled={busy}>{busy ? 'Guardando…' : 'Confirmar abono'}</button>
          </div>
        </form>
      </section>
    </div>}
  </section>
}
export default DeferredPurchasesPanel
