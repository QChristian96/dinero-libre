import { useState, type FormEvent } from 'react'
import type { Category } from '../hooks/useTransactions'
import { formatPen, toCents } from '../lib/financialSummary'
import { getLocalDateValue } from '../lib/transactionForm'
import { getDeferredRemainingCents, type DeferredPurchase, type DeferredPayment, type DeferredPurchaseChange } from '../lib/deferredPurchases'

type Props = {
  purchases: DeferredPurchase[]
  payments: DeferredPayment[]
  changes: DeferredPurchaseChange[]
  categories: Category[]
  correctionsEnabled: boolean
  onChangePurchase: (input: { id: string; action: 'correct' | 'cancel'; reason: string; amountCents?: bigint; categoryId?: string; description?: string | null; occurredOn?: string; dueOn?: string | null }) => Promise<string | null>
  isLoading: boolean
  error: string | null
  onRetry: () => void
  onPay: (purchaseId: string, amountCents: bigint, occurredOn: string, key: string) => Promise<string | null>
  onPaid: () => void
}

function DeferredPurchasesPanel({ purchases, payments, changes, categories, correctionsEnabled, onChangePurchase, isLoading, error, onRetry, onPay, onPaid }: Props) {
  const [selected, setSelected] = useState<string | null>(null)
  const [action, setAction] = useState<'pay' | 'correct' | 'cancel' | 'history'>('pay')
  const [reason, setReason] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [description, setDescription] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [occurredOn, setOccurredOn] = useState('')
  const [amount, setAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(getLocalDateValue)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  // Esta lista representa lo que queda por pagar HOY, aunque la persona
  // esté consultando otro mes histórico en Plan.
  const cutoff = getLocalDateValue()
  const active = purchases.filter((purchase) => getDeferredRemainingCents(purchase, payments, cutoff) > 0n)
  const cancelled = correctionsEnabled ? purchases.filter((item) => item.status === 'cancelled') : []
  const purchase = purchases.find((item) => item.id === selected) ?? null
  const purchaseChanges = changes.filter((change) => change.deferred_purchase_id === selected)
  const pending = purchase ? getDeferredRemainingCents(purchase, payments, cutoff) : 0n

  const open = (item: DeferredPurchase) => {
    const remaining = getDeferredRemainingCents(item, payments, cutoff)
    setSelected(item.id)
    setAction(item.status === 'cancelled' ? 'history' : 'pay')
    setReason('')
    setCategoryId(item.category_id)
    setDescription(item.description ?? '')
    setDueOn(item.due_on ?? '')
    setOccurredOn(item.occurred_on)
    setAmount((Number(remaining) / 100).toFixed(2))
    setPaymentDate(getLocalDateValue())
    setKey(crypto.randomUUID())
    setMessage(null)
  }
  const hasPayments = Boolean(purchase && payments.some((payment) => payment.deferred_purchase_id === purchase.id))
  const submitChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!purchase || busy || hasPayments || !correctionsEnabled || action === 'pay' || action === 'history') return
    if (reason.trim().length < 3) { setMessage('Escribe brevemente el motivo de la corrección.'); return }
    const parsed = amount.trim().replace(',', '.')
    if (action === 'correct' && (!/^\d+(?:\.\d{1,2})?$/.test(parsed) || toCents(parsed) <= 0n || !categoryId || occurredOn > getLocalDateValue() || (dueOn && dueOn < occurredOn))) {
      setMessage('Revisa el importe, la categoría y las fechas de la compra.')
      return
    }
    setBusy(true)
    let response: string | null
    try {
      response = await onChangePurchase({
        id: purchase.id, action, reason: reason.trim(),
        ...(action === 'correct' ? { amountCents: toCents(parsed), categoryId, description: description.trim() || null, occurredOn, dueOn: dueOn || null } : {}),
      })
    } catch { response = 'No se pudo guardar la corrección. Revisa tu conexión.' }
    setBusy(false)
    if (response) { setMessage(response); return }
    setSelected(null)
    setMessage(null)
    onPaid()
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
    {correctionsEnabled && cancelled.length > 0 && <details className="deferred-cancelled-list"><summary>Anuladas ({cancelled.length})</summary>{cancelled.map((item) => <button type="button" className="ux-upcoming-item" key={item.id} onClick={() => open(item)}><span className="ux-upcoming-text"><strong>{item.description || 'Compra anulada'}</strong><small>Consultar historial</small></span><span className="ux-upcoming-arrow" aria-hidden="true">›</span></button>)}</details>}
    {purchase && <div className="deferred-payment-backdrop" role="presentation" onMouseDown={() => { if (!busy) setSelected(null) }}>
      <section role="dialog" aria-modal="true" aria-labelledby="deferred-payment-title" className="deferred-payment-dialog" onMouseDown={(event) => event.stopPropagation()}>
        <div className="section-heading"><h2 id="deferred-payment-title">{action === 'pay' ? 'Abonar a esta compra' : action === 'correct' ? 'Corregir compra' : action === 'cancel' ? 'Anular compra' : 'Compra anulada'}</h2><button type="button" className="text-button" onClick={() => setSelected(null)} disabled={busy}>Cerrar</button></div>
        <p>{purchase.description || 'Compra a crédito'} · Falta pagar <strong>{formatPen(pending)}</strong></p>
        {action === 'pay' && correctionsEnabled && !hasPayments && <div className="deferred-management-actions">
          <button type="button" className="text-button" onClick={() => { setAction('correct'); setMessage(null) }}>Corregir compra</button>
          <button type="button" className="text-button" onClick={() => { setAction('cancel'); setMessage(null) }}>Anular compra</button>
        </div>}
        {action === 'history' && <p>Esta compra fue anulada. Se conserva el historial para su consulta, pero ya no suma gasto ni deuda.</p>}
        {(action === 'correct' || action === 'cancel') && <form onSubmit={submitChange} className="deferred-change-form">
          {action === 'correct' && <>
            <label>Importe correcto (S/) <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={busy} required /></label>
            <label>Categoría <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} disabled={busy} required>{categories.filter((cat) => cat.transaction_type === 'expense').map((cat) => <option value={cat.id} key={cat.id}>{cat.name}</option>)}</select></label>
            <label>Descripción (opcional) <input value={description} onChange={(event) => setDescription(event.target.value)} disabled={busy}/></label>
            <label>Fecha de compra <input type="date" value={occurredOn} max={getLocalDateValue()} onChange={(event) => setOccurredOn(event.target.value)} disabled={busy} required /></label>
            <label>Fecha prevista de pago (opcional) <input type="date" value={dueOn} min={occurredOn} onChange={(event) => setDueOn(event.target.value)} disabled={busy} /></label>
          </>}
          {action === 'cancel' && <p>La compra dejará de contar en tus gastos y deudas. Su historial de cambios quedará registrado.</p>}
          <label>¿Por qué necesitas {action === 'cancel' ? 'anularla' : 'corregirla'}? <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ej. Me equivoqué al registrar" maxLength={500} disabled={busy} required /></label>
          {message && <p className="form-error" role="alert">{message}</p>}
          <div className="deferred-management-actions">
            <button type="button" className="text-button" onClick={() => { setAction('pay'); setMessage(null) }} disabled={busy}>Volver</button>
            <button type="submit" className="ux-savings-primary" disabled={busy}>{busy ? 'Guardando…' : action === 'cancel' ? 'Confirmar anulación' : 'Guardar corrección'}</button>
          </div>
        </form>}
        {correctionsEnabled && purchaseChanges.length > 0 && <details className="deferred-purchase-history"><summary>Historial de cambios ({purchaseChanges.length})</summary>{purchaseChanges.map((change) => <p key={change.id}><strong>{change.action === 'cancel' ? 'Anulación' : 'Corrección'}</strong> · {new Date(change.changed_at).toLocaleDateString('es-PE')} · {change.reason}</p>)}</details>}
        {action === 'pay' && <form onSubmit={submit}>
          <label>¿Cuánto pagarás? <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={busy} required/></label>
          <label>¿Cuándo pagaste? <input type="date" value={paymentDate} min={purchase.occurred_on} max={getLocalDateValue()} onChange={(event) => setPaymentDate(event.target.value)} disabled={busy} required/></label>
          <small>El abono reduce tu efectivo y tu deuda. No se cuenta como otro gasto.</small>
          {message && <p className="form-error" role="alert">{message}</p>}
          <div className="ux-savings-actions">
            <button type="button" className="text-button" onClick={() => setSelected(null)} disabled={busy}>Cancelar</button>
            <button type="submit" className="ux-savings-primary" disabled={busy}>{busy ? 'Guardando…' : 'Confirmar abono'}</button>
          </div>
        </form>}
      </section>
    </div>}
  </section>
}
export default DeferredPurchasesPanel
