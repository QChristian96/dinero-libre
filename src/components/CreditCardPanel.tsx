import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { useCreditCard } from '../hooks/useCreditCard'
import type { Category } from '../hooks/useTransactions'
import type { RecurringExpense } from '../hooks/useRecurringExpenses'
import {
  calculateCreditCardPosition,
  getCreditCardCorrectedEntryIds,
  getCreditCardCorrectionDelta,
  getCreditCardEntryNetCents,
  type CreditCardEntry,
} from '../lib/creditCard'
import { formatPen } from '../lib/financialSummary'
import { getMonthBounds, parsePenInputToCents } from '../lib/reconciliation'
import { getLocalDateValue } from '../lib/transactionForm'

type CreditCardPanelProps = {
  creditCard: ReturnType<typeof useCreditCard>
  categories: Category[]
  recurringExpenses: RecurringExpense[]
  month: string
  currentUserId: string
  onChanged: () => Promise<boolean>
}

type PaymentPhase = 'form' | 'review'

function formatDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' })
}

function centsToInput(cents: bigint) {
  const absolute = cents < 0n ? -cents : cents
  return `${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`
}

function entryAmountText(entry: CreditCardEntry) {
  if (entry.entryType === 'correction') {
    const signed = BigInt(entry.correctionSign ?? 0) * entry.amountCents
    return signed < 0n ? formatPen(signed) : `+ ${formatPen(signed)}`
  }
  if (entry.entryType === 'payment') return formatPen(-entry.amountCents)
  if (entry.entryType === 'consumption') return `+ ${formatPen(entry.amountCents)}`
  return formatPen(entry.amountCents)
}

function CreditCardPanel({ creditCard, categories, recurringExpenses, month, currentUserId, onChanged }: CreditCardPanelProps) {
  const [showAllEntries, setShowAllEntries] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const [createName, setCreateName] = useState('Tarjeta principal')
  const [openingAmount, setOpeningAmount] = useState('')
  const [openingDate, setOpeningDate] = useState(getLocalDateValue)
  const [createKey] = useState(() => crypto.randomUUID())
  const [createError, setCreateError] = useState<string | null>(null)
  const [isCreating, setIsCreating] = useState(false)

  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentPhase, setPaymentPhase] = useState<PaymentPhase>('form')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(getLocalDateValue)
  const [paymentDescription, setPaymentDescription] = useState('Pago de tarjeta')
  const [paymentKey, setPaymentKey] = useState('')
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [isPaying, setIsPaying] = useState(false)

  const [correctionEntry, setCorrectionEntry] = useState<CreditCardEntry | null>(null)
  const [correctedAmount, setCorrectedAmount] = useState('')
  const [correctionDate, setCorrectionDate] = useState('')
  const [correctionDescription, setCorrectionDescription] = useState('Corrección de importe')
  const [correctionKey, setCorrectionKey] = useState('')
  const [correctionError, setCorrectionError] = useState<string | null>(null)
  const [isCorrecting, setIsCorrecting] = useState(false)
  const paymentSubmitRef = useRef(false)
  const correctionSubmitRef = useRef(false)

  const monthBounds = getMonthBounds(month)
  const today = getLocalDateValue()
  const cutoffDate = monthBounds.end
  const pendingDebtCents = calculateCreditCardPosition(creditCard.entries, cutoffDate).pendingDebtCents
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]))
  const expensesById = new Map(recurringExpenses.map((expense) => [expense.id, expense]))
  const linkByEntryId = new Map(creditCard.links.map((link) => [link.creditCardEntryId, link]))
  const correctedIds = getCreditCardCorrectedEntryIds(creditCard.entries)
  const monthEntries = creditCard.entries.filter((entry) => entry.occurredOn.startsWith(month))
  const visibleEntries = (showAllEntries ? creditCard.entries : monthEntries)
    .slice()
    .sort((left, right) => right.occurredOn.localeCompare(left.occurredOn) || right.createdAt?.localeCompare(left.createdAt ?? '') || right.id.localeCompare(left.id))

  const monthConsumptionCents = monthEntries.reduce((total, entry) => {
    if (entry.entryType === 'consumption') return total + entry.amountCents
    if (entry.entryType === 'correction') return total + BigInt(entry.correctionSign ?? 0) * entry.amountCents
    return total
  }, 0n)
  const monthPaymentCents = monthEntries.reduce((total, entry) => total + (entry.entryType === 'payment' ? entry.amountCents : 0n), 0n)

  const paymentCents = parsePenInputToCents(paymentAmount)
  const debtAtPaymentDate = calculateCreditCardPosition(creditCard.entries, paymentDate).pendingDebtCents
  const remainingDebtCents = paymentCents === null ? null : debtAtPaymentDate - paymentCents
  const correctedCents = parsePenInputToCents(correctedAmount)
  const correctionDelta = correctionEntry && correctedCents !== null
    ? getCreditCardCorrectionDelta(correctionEntry.amountCents, correctedCents)
    : null
  const correctionLinkedExpense = correctionEntry ? linkByEntryId.get(correctionEntry.id) : undefined
  const correctionLinkedIsFixed = correctionLinkedExpense ? expensesById.get(correctionLinkedExpense.recurringExpenseId)?.amount_mode === 'fixed' : false

  useEffect(() => {
    if (!paymentOpen && !correctionEntry) return
    document.body.classList.add('credit-card-dialog-open')
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (paymentOpen && !isPaying) setPaymentOpen(false)
      else if (correctionEntry && !isCorrecting) setCorrectionEntry(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.classList.remove('credit-card-dialog-open')
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [correctionEntry, isCorrecting, isPaying, paymentOpen])

  const createCard = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isCreating) return
    const name = createName.trim()
    const openingCents = openingAmount.trim() === '' ? 0n : parsePenInputToCents(openingAmount)
    if (!name) {
      setCreateError('Ingresa un nombre para la tarjeta.')
      return
    }
    if (openingCents === null || openingCents < 0n) {
      setCreateError('El saldo inicial debe ser cero o un importe positivo con hasta dos decimales.')
      return
    }
    if (openingCents > 0n && !/^\d{4}-\d{2}-\d{2}$/.test(openingDate)) {
      setCreateError('Indica la fecha del saldo pendiente inicial.')
      return
    }
    setCreateError(null)
    setIsCreating(true)
    try {
      const error = await creditCard.createCard({
        name,
        openingBalanceCents: openingCents,
        openingDate: openingCents > 0n ? openingDate : null,
        idempotencyKey: createKey,
      })
      if (error) {
        setCreateError(error)
        return
      }
      setNotice('Tarjeta creada. Ya puedes registrar consumos y pagos.')
    } catch {
      setCreateError('No pudimos crear la tarjeta. Revisa la conexión e inténtalo nuevamente.')
    } finally {
      setIsCreating(false)
    }
  }

  const openPayment = () => {
    if (pendingDebtCents <= 0n) return
    const date = today <= cutoffDate ? today : cutoffDate
    setPaymentAmount(centsToInput(calculateCreditCardPosition(creditCard.entries, date).pendingDebtCents))
    setPaymentDate(date)
    setPaymentDescription('Pago de tarjeta')
    setPaymentKey(crypto.randomUUID())
    setPaymentPhase('form')
    setPaymentError(null)
    setPaymentOpen(true)
  }

  const reviewPayment = () => {
    if (paymentCents === null || paymentCents <= 0n) {
      setPaymentError('Ingresa un importe mayor que cero, con hasta dos decimales.')
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
      setPaymentError('Selecciona una fecha válida para el pago.')
      return
    }
    if (paymentCents > debtAtPaymentDate) {
      setPaymentError('El pago no puede superar la deuda pendiente a esa fecha.')
      return
    }
    setPaymentError(null)
    setPaymentPhase('review')
  }

  const confirmPayment = async () => {
    if (isPaying || paymentSubmitRef.current || paymentCents === null || paymentCents <= 0n) return
    paymentSubmitRef.current = true
    setIsPaying(true)
    setPaymentError(null)
    try {
      const error = await creditCard.recordPayment({
        amountCents: paymentCents,
        occurredOn: paymentDate,
        description: paymentDescription,
        idempotencyKey: paymentKey,
      })
      if (error) {
        setPaymentError(error)
        return
      }
      const synchronized = await onChanged()
      setPaymentOpen(false)
      setNotice(synchronized
        ? `Pago de ${formatPen(paymentCents)} registrado. La deuda pendiente se redujo.`
        : `Pago de ${formatPen(paymentCents)} registrado, pero no pudimos actualizar el resumen. Reintenta la actualización.`)
    } catch {
      setPaymentError('No pudimos registrar el pago. Revisa la conexión e inténtalo nuevamente.')
    } finally {
      paymentSubmitRef.current = false
      setIsPaying(false)
    }
  }

  const openCorrection = (entry: CreditCardEntry) => {
    setCorrectionEntry(entry)
    setCorrectedAmount(centsToInput(getCreditCardEntryNetCents(entry, creditCard.entries)))
    setCorrectionDate(entry.occurredOn)
    setCorrectionDescription('Corrección de importe')
    setCorrectionKey(crypto.randomUUID())
    setCorrectionError(null)
  }

  const confirmCorrection = async () => {
    if (!correctionEntry || isCorrecting || correctionSubmitRef.current || correctedCents === null) return
    if (correctedCents <= 0n) {
      setCorrectionError('El importe correcto debe ser mayor que cero.')
      return
    }
    if (correctionDelta === null) {
      setCorrectionError('El importe corregido debe ser distinto al original.')
      return
    }
    if (correctionDate < correctionEntry.occurredOn) {
      setCorrectionError('La fecha de corrección no puede ser anterior al consumo original.')
      return
    }
    if (correctionLinkedIsFixed) {
      setCorrectionError('El consumo está vinculado a una obligación fija y no puede corregirse a otro importe.')
      return
    }
    correctionSubmitRef.current = true
    setIsCorrecting(true)
    setCorrectionError(null)
    try {
      const error = await creditCard.correctConsumption({
        entryId: correctionEntry.id,
        correctedAmountCents: correctedCents,
        occurredOn: correctionDate,
        description: correctionDescription,
        idempotencyKey: correctionKey,
      })
      if (error) {
        setCorrectionError(error)
        return
      }
      const synchronized = await onChanged()
      setCorrectionEntry(null)
      setNotice(synchronized
        ? `Consumo corregido a ${formatPen(correctedCents)}. El registro original se conservó.`
        : `Consumo corregido a ${formatPen(correctedCents)}, pero no pudimos actualizar el resumen. Reintenta la actualización.`)
    } catch {
      setCorrectionError('No pudimos corregir el consumo. Revisa la conexión e inténtalo nuevamente.')
    } finally {
      correctionSubmitRef.current = false
      setIsCorrecting(false)
    }
  }

  if (!creditCard.enabled) return null
  if (creditCard.isLoading && !creditCard.card) return <section className="credit-card-panel"><p className="transaction-state">Cargando tarjeta de crédito…</p></section>
  if (creditCard.error) return <section className="credit-card-panel"><p className="transaction-state error">{creditCard.error} <button onClick={creditCard.refresh}>Reintentar</button></p></section>

  if (!creditCard.card) {
    return <section className="credit-card-panel" aria-labelledby="credit-card-setup-title">
      <div className="section-heading"><div><p className="eyebrow">TARJETA DE CRÉDITO</p><h2 id="credit-card-setup-title">Configura tu tarjeta</h2></div></div>
      <p className="planning-intro">Una tarjeta por espacio. Solo guardamos un nombre y, si lo indicas, el saldo pendiente inicial. No pedimos número de tarjeta, CVV ni claves bancarias.</p>
      <form className="credit-card-setup" onSubmit={(event) => void createCard(event)}>
        <label>Nombre de la tarjeta<input value={createName} onChange={(event) => { setCreateName(event.target.value); setCreateError(null) }} maxLength={80} placeholder="Ej. Visa principal" disabled={isCreating} required /></label>
        <label>Saldo pendiente inicial (opcional)<span className="credit-card-money-input"><i>S/</i><input value={openingAmount} onChange={(event) => { setOpeningAmount(event.target.value); setCreateError(null) }} inputMode="decimal" placeholder="0.00" disabled={isCreating} /></span></label>
        {openingAmount.trim() !== '' && openingAmount.trim() !== '0' && <label>Fecha del saldo inicial<input type="date" value={openingDate} onChange={(event) => setOpeningDate(event.target.value)} disabled={isCreating} required /></label>}
        <small>El saldo inicial solo representa deuda previa: no crea un gasto por categoría.</small>
        {createError && <p className="form-error" role="alert">{createError}</p>}
        <footer><button type="submit" className="primary" disabled={isCreating}>{isCreating ? 'Creando…' : 'Crear tarjeta'}</button></footer>
      </form>
    </section>
  }

  return <section className="credit-card-panel" aria-labelledby="credit-card-title">
    <div className="credit-card-hero">
      <div className="credit-card-hero-head"><div><p className="eyebrow">TARJETA DE CRÉDITO</p><h2 id="credit-card-title">{creditCard.card.name}</h2></div><span className="credit-card-badge">TC</span></div>
      <strong>{formatPen(pendingDebtCents)}</strong>
      <small>Deuda pendiente al {formatDate(cutoffDate)}</small>
      <p>La deuda total no equivale necesariamente al importe facturado por el banco.</p>
      <div className="credit-card-hero-actions">
        <button type="button" className="primary" onClick={openPayment} disabled={pendingDebtCents <= 0n}>Registrar pago</button>
        <button type="button" onClick={() => setShowAllEntries((current) => !current)}>{showAllEntries ? 'Ver solo este mes' : 'Ver historial completo'}</button>
      </div>
    </div>

    <div className="credit-card-quick-stats">
      <span><small>Consumos netos del mes</small><b>{formatPen(monthConsumptionCents)}</b></span>
      <span><small>Pagos del mes</small><b>{formatPen(monthPaymentCents)}</b></span>
    </div>

    {notice && <p className="budget-message" role="status">{notice}</p>}

    {visibleEntries.length === 0 ? <p className="transaction-state empty">Todavía no hay movimientos de tarjeta en este período.</p> : <div className="credit-card-entry-list">
      {visibleEntries.map((entry) => {
        const link = linkByEntryId.get(entry.id)
        const linkedExpense = link ? expensesById.get(link.recurringExpenseId) : null
        const corrected = correctedIds.has(entry.id)
        const fixedLinked = linkedExpense?.amount_mode === 'fixed'
        const label = entry.entryType === 'opening_balance'
          ? 'Saldo pendiente inicial'
          : entry.entryType === 'payment'
            ? entry.description || 'Pago al banco'
            : entry.entryType === 'correction'
              ? 'Corrección de consumo'
              : linkedExpense
                ? `Pago de ${linkedExpense.name}`
                : entry.description || 'Compra con tarjeta'
        const canCorrect = entry.entryType === 'consumption' && !corrected && !fixedLinked
        return <article className={`credit-card-entry ${entry.entryType}`} key={entry.id}>
          <div className="credit-card-entry-main">
            <strong>{label}</strong>
            <span>{categoryNames.get(entry.categoryId ?? '') ?? (entry.entryType === 'payment' ? 'Pago de tarjeta' : 'Sin categoría')} · {formatDate(entry.occurredOn)}</span>
            <small>{entry.createdBy === currentUserId ? 'Registrado por ti' : 'Registrado por otro integrante'}{corrected ? ' · corregido' : ''}{fixedLinked ? ' · obligación fija' : ''}</small>
          </div>
          <div className="credit-card-entry-value">
            <b className={entry.entryType === 'payment' || (entry.entryType === 'correction' && (entry.correctionSign ?? 0) < 0) ? 'reduces' : 'increases'}>{entryAmountText(entry)}</b>
            {canCorrect && <button type="button" className="text-button" onClick={() => openCorrection(entry)}>Corregir</button>}
          </div>
        </article>
      })}
    </div>}

    {paymentOpen && <div className="credit-card-dialog-backdrop" role="presentation">
      <section className="credit-card-dialog" role="dialog" aria-modal="true" aria-labelledby="credit-card-payment-title">
        <header><div><p className="eyebrow">PAGO DE TARJETA</p><h2 id="credit-card-payment-title">{paymentPhase === 'form' ? 'Registrar pago' : 'Confirmar pago'}</h2></div><button className="close-button" type="button" onClick={() => setPaymentOpen(false)} aria-label="Cerrar pago" disabled={isPaying}>×</button></header>
        <div className="credit-card-dialog-body">
          {paymentPhase === 'form' ? <>
            <label>Importe<span className="credit-card-money-input"><i>S/</i><input value={paymentAmount} onChange={(event) => { setPaymentAmount(event.target.value); setPaymentError(null) }} inputMode="decimal" placeholder="0.00" autoFocus disabled={isPaying} /></span></label>
            <label>Fecha<input type="date" value={paymentDate} onChange={(event) => { setPaymentDate(event.target.value); setPaymentError(null) }} disabled={isPaying} /></label>
            <label>Descripción (opcional)<input value={paymentDescription} onChange={(event) => setPaymentDescription(event.target.value)} maxLength={500} disabled={isPaying} /></label>
            <div className="credit-card-payment-preview">
              <span>Deuda a la fecha elegida <b>{formatPen(debtAtPaymentDate)}</b></span>
              <span>Deuda restante <b>{remainingDebtCents === null ? '—' : formatPen(remainingDebtCents)}</b></span>
            </div>
            <small>El pago reduce tu saldo de efectivo y la deuda de la tarjeta. No crea un nuevo gasto por categoría.</small>
          </> : <div className="credit-card-review">
            <p>Confirma el pago antes de registrarlo.</p>
            <span>Fecha <b>{formatDate(paymentDate)}</b></span>
            <span>Importe <b>{paymentCents === null ? '—' : formatPen(paymentCents)}</b></span>
            <span>Deuda a la fecha <b>{formatPen(debtAtPaymentDate)}</b></span>
            <span>Deuda restante <b>{remainingDebtCents === null ? '—' : formatPen(remainingDebtCents)}</b></span>
            <small>Se descontará de tu saldo de efectivo. La deuda informada por el banco puede incluir otros conceptos.</small>
          </div>}
          {paymentError && <p className="form-error" role="alert">{paymentError}</p>}
        </div>
        <footer className="credit-card-dialog-actions">
          {paymentPhase === 'review' && <button type="button" onClick={() => setPaymentPhase('form')} disabled={isPaying}>Volver</button>}
          <button type="button" className="primary" disabled={isPaying || paymentCents === null || paymentCents <= 0n || paymentCents > debtAtPaymentDate} onClick={() => paymentPhase === 'form' ? reviewPayment() : void confirmPayment()}>{isPaying ? 'Registrando…' : paymentPhase === 'form' ? 'Revisar pago' : 'Confirmar pago'}</button>
        </footer>
      </section>
    </div>}

    {correctionEntry && <div className="credit-card-dialog-backdrop" role="presentation">
      <section className="credit-card-dialog" role="dialog" aria-modal="true" aria-labelledby="credit-card-correction-title">
        <header><div><p className="eyebrow">CORRECCIÓN</p><h2 id="credit-card-correction-title">Corregir consumo</h2></div><button className="close-button" type="button" onClick={() => setCorrectionEntry(null)} aria-label="Cerrar corrección" disabled={isCorrecting}>×</button></header>
        <div className="credit-card-dialog-body">
          <div className="credit-card-correction-original"><span>Consumo original</span><b>{formatPen(correctionEntry.amountCents)}</b><small>{formatDate(correctionEntry.occurredOn)} · se conservará en el historial</small></div>
          <label>Importe correcto<span className="credit-card-money-input"><i>S/</i><input value={correctedAmount} onChange={(event) => { setCorrectedAmount(event.target.value); setCorrectionError(null) }} inputMode="decimal" autoFocus disabled={isCorrecting} /></span></label>
          <label>Fecha de la corrección<input type="date" value={correctionDate} min={correctionEntry.occurredOn} onChange={(event) => { setCorrectionDate(event.target.value); setCorrectionError(null) }} disabled={isCorrecting} /></label>
          <label>Descripción (opcional)<input value={correctionDescription} onChange={(event) => setCorrectionDescription(event.target.value)} maxLength={500} disabled={isCorrecting} /></label>
          <div className="credit-card-payment-preview"><span>Ajuste compensatorio <b>{correctionDelta === null ? '—' : correctionDelta < 0n ? formatPen(correctionDelta) : `+ ${formatPen(correctionDelta)}`}</b></span></div>
          <small>Se agregará un asiento compensatorio. El consumo original y su vínculo con una obligación no se editarán ni eliminarán.</small>
          {correctionError && <p className="form-error" role="alert">{correctionError}</p>}
        </div>
        <footer className="credit-card-dialog-actions">
          <button type="button" onClick={() => setCorrectionEntry(null)} disabled={isCorrecting}>Cancelar</button>
          <button type="button" className="primary" disabled={isCorrecting || correctionDelta === null || correctedCents === null || correctedCents <= 0n || correctionDate < correctionEntry.occurredOn || correctionLinkedIsFixed} onClick={() => void confirmCorrection()}>{isCorrecting ? 'Corrigiendo…' : 'Confirmar corrección'}</button>
        </footer>
      </section>
    </div>}
  </section>
}

export default CreditCardPanel
