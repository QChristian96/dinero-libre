import { useEffect, useRef, useState } from 'react'
import type { useFreeMoney } from '../hooks/useFreeMoney'
import type { BalanceReconciliation, ReconciliationReason, useAccumulatedBalance } from '../hooks/useAccumulatedBalance'
import { formatPen, type MonthlySummary } from '../lib/financialSummary'
import { calculateEstimatedFreeMoney } from '../lib/accumulatedBalance'
import { createSubmissionGuard, getMonthBounds, getReconciliationCutoff, getReconciliationState, parsePenInputToCents } from '../lib/reconciliation'

type AccumulatedBalancePanelProps = {
  accumulated: ReturnType<typeof useAccumulatedBalance>
  freeMoney: ReturnType<typeof useFreeMoney>
  summary: MonthlySummary
  month: string
  currentUserId: string
  onOpenMovement: () => void
  onRetry: () => void
  creditCardEnabled?: boolean
  creditCardDebtCents?: bigint
  deferredDebtCents?: bigint
  deferredLoading?: boolean
  onOpenCreditCard?: () => void
}

type FormReason = Exclude<ReconciliationReason, 'reversal'>

const REASON_LABELS: Record<ReconciliationReason, string> = {
  cash_count: 'Conteo de efectivo',
  bank_statement: 'Revisión de estados de cuenta',
  missing_movement: 'Movimiento faltante',
  correction: 'Corrección de saldo',
  other: 'Otro motivo',
  reversal: 'Reversión',
}

function localToday() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' })
}

function signedPen(cents: bigint) {
  return cents > 0n ? `+ ${formatPen(cents)}` : formatPen(cents)
}

function AccumulatedBalancePanel({ accumulated, freeMoney, summary, month, currentUserId, onOpenMovement, onRetry, creditCardEnabled = false, creditCardDebtCents = 0n, deferredDebtCents = 0n, deferredLoading = false, onOpenCreditCard }: AccumulatedBalancePanelProps) {
  const [showReconciliation, setShowReconciliation] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [phase, setPhase] = useState<'input' | 'review'>('input')
  const [effectiveOn, setEffectiveOn] = useState('')
  const [previewBalance, setPreviewBalance] = useState<Awaited<ReturnType<typeof accumulated.getBalanceAt>>['balance']>(null)
  const [reportedAmount, setReportedAmount] = useState('')
  const [reason, setReason] = useState<FormReason>('cash_count')
  const [note, setNote] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [reversingId, setReversingId] = useState<string | null>(null)
  const previewRequestRef = useRef(0)
  const submitGuardRef = useRef(createSubmissionGuard())
  const reverseGuardRef = useRef(createSubmissionGuard())
  const reversalKeysRef = useRef(new Map<string, string>())
  const dialogRef = useRef<HTMLElement>(null)
  const detailDialogRef = useRef<HTMLElement>(null)
  const today = localToday()
  const monthBounds = getMonthBounds(month)
  const maximumReconciliationDate = getReconciliationCutoff(month, today)
  const reportedCents = parsePenInputToCents(reportedAmount)
  const previewDifference = reportedCents !== null && previewBalance
    ? reportedCents - previewBalance.accumulatedBalanceCents
    : null
  const reversedIds = new Set(accumulated.reconciliations.flatMap((item) => item.reversalOf ? [item.reversalOf] : []))

  useEffect(() => {
    if (!showReconciliation && !showDetails) return
    document.body.classList.add('balance-dialog-open')
    if (showReconciliation) dialogRef.current?.focus()
    else detailDialogRef.current?.focus()
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (showReconciliation && !isSubmitting) setShowReconciliation(false)
      else if (showDetails) setShowDetails(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.classList.remove('balance-dialog-open')
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [isSubmitting, showDetails, showReconciliation])

  const loadPreview = async (date: string) => {
    const requestId = ++previewRequestRef.current
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < monthBounds.start || !maximumReconciliationDate || date > maximumReconciliationDate) {
      setPreviewBalance(null)
      setPreviewLoading(false)
      setFormError('Selecciona una fecha válida dentro del período disponible.')
      return
    }
    setPreviewLoading(true)
    setPreviewBalance(null)
    setFormError(null)
    const result = await accumulated.getBalanceAt(date)
    if (requestId !== previewRequestRef.current) return
    setPreviewLoading(false)
    setPreviewBalance(result.balance)
    setFormError(result.error)
  }

  const openReconciliation = () => {
    if (!maximumReconciliationDate) {
      setNotice('No se puede conciliar un período futuro.')
      return
    }
    setPhase('input')
    setEffectiveOn(maximumReconciliationDate)
    setReportedAmount('')
    setReason('cash_count')
    setNote('')
    setIdempotencyKey(crypto.randomUUID())
    setFormError(null)
    setShowReconciliation(true)
    void loadPreview(maximumReconciliationDate)
  }

  const review = () => {
    if (!previewBalance || reportedCents === null) {
      setFormError('Ingresa el dinero real comprobado, con hasta dos decimales.')
      return
    }
    if (previewDifference === 0n) {
      setFormError('El dinero real comprobado ya coincide con el saldo acumulado calculado; no se necesita un ajuste.')
      return
    }
    if (note.trim().length > 500) {
      setFormError('La observación no puede superar 500 caracteres.')
      return
    }
    setFormError(null)
    setPhase('review')
  }

  const confirm = async () => {
    if (!previewBalance || reportedCents === null || previewDifference === 0n || !idempotencyKey) return
    setIsSubmitting(true)
    let guarded: { started: true; value: Awaited<ReturnType<typeof accumulated.recordReconciliation>> } | { started: false }
    try {
      guarded = await submitGuardRef.current.run(async () => await accumulated.recordReconciliation({
        effectiveOn,
        reportedBalanceCents: reportedCents,
        reason,
        note: note.trim() || null,
        idempotencyKey,
      }))
    } catch {
      setIsSubmitting(false)
      setFormError('No pudimos confirmar la conciliación. Revisa la conexión e inténtalo nuevamente.')
      return
    }
    if (!guarded.started) return
    setIsSubmitting(false)
    const result = guarded.value
    if (result.error || !result.reconciliation) {
      setFormError(result.error ?? 'No pudimos registrar la conciliación.')
      accumulated.refresh()
      return
    }

    const changedConcurrently = result.reconciliation.calculatedBalanceCents !== previewBalance.accumulatedBalanceCents
      || result.reconciliation.adjustmentCents !== previewDifference
    setNotice(changedConcurrently
      ? `El saldo cambió antes de confirmar. El servidor registró un ajuste real de ${signedPen(result.reconciliation.adjustmentCents)}.`
      : `Conciliación registrada con un ajuste de ${signedPen(result.reconciliation.adjustmentCents)}.`)
    setShowReconciliation(false)
  }

  const reverse = async (reconciliation: BalanceReconciliation) => {
    if (!window.confirm(`¿Revertir la conciliación del ${formatDate(reconciliation.effectiveOn)}? Se creará un ajuste compensatorio y el original permanecerá visible.`)) return
    const key = reversalKeysRef.current.get(reconciliation.id) ?? crypto.randomUUID()
    reversalKeysRef.current.set(reconciliation.id, key)
    setReversingId(reconciliation.id)
    let guarded: { started: true; value: Awaited<ReturnType<typeof accumulated.reverseReconciliation>> } | { started: false }
    try {
      guarded = await reverseGuardRef.current.run(async () => await accumulated.reverseReconciliation(
        reconciliation.id,
        today,
        'Reversión solicitada desde la aplicación',
        key,
      ))
    } catch {
      setReversingId(null)
      setNotice('No pudimos revertir la conciliación. Revisa la conexión e inténtalo nuevamente.')
      return
    }
    if (!guarded.started) return
    setReversingId(null)
    if (guarded.value.error || !guarded.value.reconciliation) {
      setNotice(guarded.value.error ?? 'No pudimos revertir la conciliación.')
      accumulated.refresh()
      return
    }
    reversalKeysRef.current.delete(reconciliation.id)
    setNotice(`Reversión registrada por ${signedPen(guarded.value.reconciliation.adjustmentCents)}. El registro original se conservó.`)
  }

  const openForgottenMovement = () => {
    setShowReconciliation(false)
    onOpenMovement()
  }

  if (accumulated.isLoading || deferredLoading) return <section className="accumulated-card balance-loading"><p>Cargando saldo acumulado…</p></section>
  if (accumulated.error || !accumulated.balance) return <section className="accumulated-card balance-loading error"><p>{accumulated.error ?? 'No pudimos cargar el saldo acumulado.'}</p><button className="text-button" onClick={accumulated.refresh}>Reintentar</button></section>

  const balance = accumulated.balance
  const cardDebtCents = creditCardEnabled ? creditCardDebtCents : 0n
  const estimatedCents = freeMoney.result
    ? calculateEstimatedFreeMoney(balance.accumulatedBalanceCents, freeMoney.result.pendingRecurringCents, freeMoney.result.savingsReservedCents, cardDebtCents + deferredDebtCents)
    : null

  return <>
    <section className="accumulated-card home-financial-card" aria-labelledby="accumulated-title">
      <div className="accumulated-heading"><div><p className="eyebrow">TU DINERO</p><h2 id="accumulated-title">Disponible estimado</h2></div></div>
      <strong>{estimatedCents === null ? '—' : formatPen(estimatedCents)}</strong>
      {estimatedCents === null && <p>{freeMoney.status === 'loading' ? 'Calculando el disponible…' : 'No pudimos completar la estimación del período.'}</p>}
      {freeMoney.status === 'error' && <button className="text-button financial-retry" onClick={onRetry}>Reintentar cálculo</button>}

      <details className="ux-financial-disclosure">
        <summary>Ver cómo se calcula</summary>
        <div className="financial-key-values">
        <span><small>Saldo acumulado</small><b>{formatPen(balance.accumulatedBalanceCents)}</b></span>
        <span><small>Obligaciones pendientes del mes</small><b>{freeMoney.result ? formatPen(freeMoney.result.pendingRecurringCents) : '—'}</b></span>
        <span><small>Ahorro reservado</small><b>{freeMoney.result ? formatPen(freeMoney.result.savingsReservedCents) : '—'}</b></span>
        {creditCardEnabled && <span><small>Deuda de tarjeta de crédito</small><b>{formatPen(cardDebtCents)}</b></span>}
        {deferredDebtCents > 0n && <span><small>Compras por pagar</small><b>{formatPen(deferredDebtCents)}</b></span>}
      </div>
        <div className="ux-financial-tools">
          {creditCardEnabled && <button className="text-button credit-card-shortcut" type="button" onClick={onOpenCreditCard}>Ver tarjeta de crédito</button>}
          <button className="text-button reconcile-action" type="button" onClick={openReconciliation}>Conciliar saldo</button>
        </div>
      </details>
      <button className="availability-help" type="button" onClick={() => setShowDetails(true)}><i aria-hidden="true">i</i><span>Estimación, no saldo bancario.</span><b>Ver detalle</b></button>
    </section>

    <div className="monthly-quick-stats" aria-label="Resumen mensual">
      <div><span>Ingresos del mes</span><b className="income">{formatPen(summary.incomeCents)}</b></div>
      <div><span>Gastos del mes</span><b className="expense">{formatPen(summary.expenseCents)}</b></div>
    </div>

    {notice && !showDetails && <p className="balance-notice" role="status">{notice}</p>}

    {showDetails && <div className="balance-dialog-backdrop" role="presentation">
      <section className="balance-dialog balance-detail-dialog" ref={detailDialogRef} role="dialog" aria-modal="true" aria-labelledby="balance-detail-title" tabIndex={-1}>
        <header><div><p className="eyebrow">DETALLE FINANCIERO</p><h2 id="balance-detail-title">Cómo se calcula tu disponible</h2></div><button className="close-button" type="button" onClick={() => setShowDetails(false)} aria-label="Cerrar detalle financiero">×</button></header>
        <div className="balance-dialog-body balance-detail-body">
          <section className="balance-detail-section" aria-labelledby="availability-detail-title">
            <h3 id="availability-detail-title">Disponible estimado</h3>
            <strong className="balance-detail-primary">{estimatedCents === null ? 'No disponible' : formatPen(estimatedCents)}</strong>
            <p>Es el saldo acumulado menos las obligaciones pendientes, el ahorro reservado y las compras que aún debes pagar, incluida la deuda de tarjeta cuando corresponde. Los abonos ya reducen el efectivo y la deuda, sin contar nuevamente como gasto. Es una estimación, no un saldo bancario comprobado, y podrían existir obligaciones atrasadas todavía no identificadas.</p>
            {deferredDebtCents > 0n && <div className="balance-detail-grid"><span>Compras por pagar <b>- {formatPen(deferredDebtCents)}</b></span></div>}
            {creditCardEnabled && <div className="balance-detail-grid">
              <span>Deuda de tarjeta a descontar (una sola vez) <b>- {formatPen(cardDebtCents)}</b></span>
            </div>}
            {freeMoney.result && freeMoney.result.unknownRecurringCount > 0 && <p className="legacy-reservation-note">
              {freeMoney.result.unknownRecurringCount === 1
                ? 'Hay 1 obligación antigua sin mes de inicio. Su reserva se mantiene como antes; no necesitas asignarle una fecha histórica desconocida.'
                : `Hay ${freeMoney.result.unknownRecurringCount} obligaciones antiguas sin mes de inicio. Sus reservas se mantienen como antes; no necesitas asignarles fechas históricas desconocidas.`}
            </p>}
          </section>

          <section className="balance-detail-section" aria-labelledby="accumulated-detail-title">
            <h3 id="accumulated-detail-title">Saldo acumulado</h3>
            <p>Entradas reales menos salidas reales más ajustes, hasta la fecha de corte.</p>
            <div className="balance-detail-grid">
              {balance.openingBalanceCents !== 0n && <span>Saldo inicial clasificado <b>{formatPen(balance.openingBalanceCents)}</b></span>}
              <span>Ingresos ordinarios <b>+ {formatPen(balance.ordinaryIncomeCents)}</b></span>
              <span>Salidas reales (incluye pagos TC) <b>- {formatPen(balance.expenseCents)}</b></span>
              <span>Ajustes de conciliación <b>{signedPen(balance.reconciliationAdjustmentCents)}</b></span>
              <span className="detail-total">Saldo acumulado <b>{formatPen(balance.accumulatedBalanceCents)}</b></span>
            </div>
            {balance.openingBalanceCents !== 0n && <small>El saldo inicial todavía puede estar pendiente de clasificación completa; esto no cambia el saldo acumulado total.</small>}
          </section>

          <section className="balance-detail-section" aria-labelledby="month-result-title">
            <h3 id="month-result-title">Resultado del mes</h3>
            <strong className="month-result-value">{freeMoney.result ? formatPen(freeMoney.result.freeMoneyCents) : 'No disponible'}</strong>
            <p>Ingresos del mes menos gastos del mes, obligaciones pendientes y ahorro reservado del período. No equivale al saldo acumulado; un resultado negativo no significa por sí solo una deuda real.</p>
          </section>

          <details className="balance-history">
            <summary>Historial de conciliaciones <span>{accumulated.reconciliations.length}</span></summary>
            {accumulated.historyError ? <p className="transaction-state error">{accumulated.historyError} <button onClick={accumulated.refresh}>Reintentar</button></p> : accumulated.reconciliations.length === 0 ? <p className="transaction-state empty">Todavía no hay conciliaciones en este espacio.</p> : <div className="reconciliation-list">
              {accumulated.reconciliations.map((item) => {
                const state = getReconciliationState(item.id, item.reversalOf, reversedIds)
                return <article className={`reconciliation-row ${state}`} key={item.id}>
                  <div><strong>{signedPen(item.adjustmentCents)}</strong><span>{REASON_LABELS[item.reason]} · {formatDate(item.effectiveOn)}</span></div>
                  <span className={`reconciliation-state ${state}`}>{state === 'active' ? 'Activa' : state === 'reversed' ? 'Revertida' : 'Reversión'}</span>
                  {item.note && <p>{item.note}</p>}
                  <small>{item.createdBy === currentUserId ? 'Registrada por ti' : 'Registrada por otro integrante'}</small>
                  {state === 'active' && <button className="text-button danger" disabled={reversingId !== null} onClick={() => void reverse(item)}>{reversingId === item.id ? 'Revirtiendo…' : 'Revertir'}</button>}
                </article>
              })}
            </div>}
          </details>
          {notice && <p className="balance-notice" role="status">{notice}</p>}
        </div>
        <footer><button type="button" onClick={() => setShowDetails(false)}>Cerrar</button></footer>
      </section>
    </div>}

    {showReconciliation && <div className="balance-dialog-backdrop" role="presentation">
      <section className="balance-dialog" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="reconciliation-title" tabIndex={-1}>
        <header><div><p className="eyebrow">CONCILIACIÓN</p><h2 id="reconciliation-title">{phase === 'input' ? 'Conciliar saldo' : 'Revisar ajuste'}</h2></div><button className="close-button" onClick={() => setShowReconciliation(false)} aria-label="Cerrar conciliación" disabled={isSubmitting}>×</button></header>
        <div className="balance-dialog-body">
          {phase === 'input' ? <>
            <label>Fecha de corte<input type="date" value={effectiveOn} min={monthBounds.start} max={maximumReconciliationDate ?? today} onChange={(event) => { setEffectiveOn(event.target.value); void loadPreview(event.target.value) }} /></label>
            <div className="reconciliation-calculated"><span>Saldo acumulado calculado</span><strong>{previewLoading ? 'Calculando…' : previewBalance ? formatPen(previewBalance.accumulatedBalanceCents) : 'No disponible'}</strong></div>
            <label>Dinero real comprobado<span className="money-input"><i>S/</i><input value={reportedAmount} onChange={(event) => { setReportedAmount(event.target.value); setFormError(null) }} inputMode="decimal" placeholder="0.00" autoFocus /></span></label>
            <div className={`reconciliation-difference${previewDifference === 0n ? ' zero' : ''}`}><span>Diferencia prevista</span><strong>{previewDifference === null ? '—' : signedPen(previewDifference)}</strong></div>
            <label>Motivo<select value={reason} onChange={(event) => setReason(event.target.value as FormReason)}>{(Object.keys(REASON_LABELS) as ReconciliationReason[]).filter((value) => value !== 'reversal').map((value) => <option value={value} key={value}>{REASON_LABELS[value]}</option>)}</select></label>
            <label>Observación opcional<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} placeholder="Explica brevemente cómo verificaste el saldo" /></label>
            <button className="forgotten-movement" type="button" onClick={openForgottenMovement}>¿Conoces una transacción faltante? Registrar movimiento olvidado</button>
          </> : <div className="reconciliation-review">
            <p>Confirma los datos antes de crear un ajuste trazable.</p>
            <span>Fecha <b>{formatDate(effectiveOn)}</b></span>
            <span>Saldo acumulado calculado <b>{previewBalance ? formatPen(previewBalance.accumulatedBalanceCents) : '—'}</b></span>
            <span>Dinero real comprobado <b>{reportedCents === null ? '—' : formatPen(reportedCents)}</b></span>
            <span>Diferencia prevista <b>{previewDifference === null ? '—' : signedPen(previewDifference)}</b></span>
            <span>Motivo <b>{REASON_LABELS[reason]}</b></span>
            {note.trim() && <span>Observación <b>{note.trim()}</b></span>}
            <small>El servidor volverá a calcular el saldo al confirmar y será la autoridad sobre la diferencia final.</small>
          </div>}
          {formError && <p className="form-error" role="alert">{formError}</p>}
        </div>
        <footer>{phase === 'review' && <button type="button" onClick={() => setPhase('input')} disabled={isSubmitting}>Volver</button>}<button type="button" className="primary" disabled={isSubmitting || previewLoading || !previewBalance || reportedCents === null || previewDifference === 0n} onClick={() => phase === 'input' ? review() : void confirm()}>{isSubmitting ? 'Confirmando…' : phase === 'input' ? 'Revisar conciliación' : 'Confirmar ajuste'}</button></footer>
      </section>
    </div>}
  </>
}

export default AccumulatedBalancePanel
