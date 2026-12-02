import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Category } from '../hooks/useTransactions'
import type { RecurringExpense, RecurringPaymentPayload } from '../hooks/useRecurringExpenses'
import { formatPen, toCents } from '../lib/financialSummary'
import { getPeruToday, getRecurringDueDate } from '../lib/recurringExpenses'
import { getEffectiveRecurringAmount } from '../lib/recurringMonthlyAmounts'
import { getRecurringApplicability } from '../lib/recurringValidity'
import '../styles/ux-v2-payment.css'

type Props = {
  obligation: RecurringExpense
  month: string
  spaceName: string
  categories: Category[]
  isAlreadyPaid: boolean
  validityEnabled: boolean
  creditCardEnabled: boolean
  onClose: () => void
  onFullOptions: () => void
  onCheckCardPaid: (ids: string[], monthValue: string) => Promise<{ paidIds: string[]; error: string | null }>
  onRecordPayments: (payments: RecurringPaymentPayload[]) => Promise<string | null>
  onPaymentsRecorded: () => Promise<boolean>
}

// Sugerencias son solo UX: el usuario puede corregir la categoría antes de guardar.
// No modificamos los catálogos ni escribimos una categoría inexistente.
const CATEGORY_HINTS: Array<[string, string[]]> = [
  ['vivienda', ['alquiler', 'renta', 'hipoteca', 'departamento', 'casa']],
  ['servicios', ['luz', 'agua', 'internet', 'telefono', 'cable', 'gas', 'electricidad']],
  ['transporte', ['transporte', 'pasaje', 'gasolina', 'combustible', 'taxi', 'metro']],
  ['educacion', ['colegio', 'universidad', 'educacion', 'matricula']],
  ['salud', ['salud', 'medico', 'farmacia', 'clinica', 'seguro']],
  ['entretenimiento', ['netflix', 'spotify', 'cine', 'entretenimiento', 'gimnasio']],
  ['alimentacion', ['comida', 'mercado', 'supermercado', 'alimento', 'restaurante']],
]

function suggestedCategory(name: string, categories: Category[]) {
  const normalized = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  for (const [id, words] of CATEGORY_HINTS) {
    if (words.some((word) => normalized.includes(word)) && categories.some((category) => category.id === id)) return id
  }
  return categories.find((category) => category.id === 'servicios')?.id ?? categories[0]?.id ?? ''
}

function centsFromInput(value: string) {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const cents = toCents(normalized)
  return cents > 0n ? cents : null
}

export default function QuickRecurringPayment({
  obligation, month, spaceName, categories, isAlreadyPaid, validityEnabled,
  creditCardEnabled, onClose, onFullOptions, onCheckCardPaid, onRecordPayments,
  onPaymentsRecorded,
}: Props) {
  const [year, monthNumber] = month.split('-').map(Number)
  const dueDate = getRecurringDueDate(year, monthNumber, obligation.due_day)
  const today = getPeruToday()
  const defaultDate = today.startsWith(month) ? today : dueDate
  const suggestedAmount = getEffectiveRecurringAmount(obligation)
  const [amount, setAmount] = useState(String(suggestedAmount))
  const expenseCategories = categories.filter((category) => category.transaction_type === 'expense')
  const [categoryId, setCategoryId] = useState(() => suggestedCategory(obligation.name, expenseCategories))
  const [date, setDate] = useState(defaultDate)
  const [showDetails, setShowDetails] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [isWorking, setIsWorking] = useState(false)
  const inFlightRef = useRef(false)
  const idempotencyKeyRef = useRef(crypto.randomUUID())
  const didSucceedRef = useRef(false)
  const paid = isAlreadyPaid || saved
  const outsideWindow = validityEnabled && ['not_started', 'ended'].includes(getRecurringApplicability(obligation.starts_on, month, obligation.ends_on))
  const canPay = obligation.is_active && !paid && !outsideWindow && expenseCategories.length > 0
  const lastDay = new Date(year, monthNumber, 0).getDate()
  const maxDate = `${month}-${String(lastDay).padStart(2, '0')}`

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !inFlightRef.current) onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (inFlightRef.current || (paid && !didSucceedRef.current)) return
    if (!didSucceedRef.current && !canPay) { setError('Esta obligación no está disponible para registrar un pago.'); return }
    const cents = obligation.amount_mode === 'fixed'
      ? toCents(obligation.planned_amount)
      : centsFromInput(amount)
    if (cents === null || cents <= 0n) { setError('Ingresa un importe válido mayor que cero.'); return }
    if (!expenseCategories.some((category) => category.id === categoryId)) { setError('Selecciona una categoría de gasto.'); return }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < `${month}-01` || date > maxDate) {
      setError('La fecha del pago debe pertenecer al mes seleccionado.')
      return
    }

    inFlightRef.current = true
    setIsWorking(true)
    setError(null)
    try {
      // El flujo original verifica explícitamente los pagos con tarjeta.
      // Conservamos esa protección y la RPC atómica de pagos en efectivo/débito.
      if (creditCardEnabled && !didSucceedRef.current) {
        const check = await onCheckCardPaid([obligation.id], month)
        if (check.error) { setError(check.error); return }
        if (check.paidIds.includes(obligation.id)) {
          setError('Esta obligación ya figura pagada con tarjeta. Actualiza el período antes de intentar otro pago.')
          await onPaymentsRecorded()
          return
        }
      }

      if (!didSucceedRef.current) {
        const payload: RecurringPaymentPayload = {
          recurring_expense_id: obligation.id,
          amount_cents: cents.toString(),
          category_id: categoryId,
          occurred_on: date,
          idempotency_key: idempotencyKeyRef.current,
          description: `Pago de ${obligation.name}`,
        }
        const result = await onRecordPayments([payload])
        if (result) { setError(result); return }
        didSucceedRef.current = true
        setSaved(true)
      }

      const synchronized = await onPaymentsRecorded()
      if (!synchronized) {
        setError('El pago fue registrado, pero no pudimos actualizar el resumen. Usa «Actualizar datos»; no registres otro pago.')
        return
      }
      onClose()
    } catch {
      setError(didSucceedRef.current
        ? 'El pago se registró, pero no pudimos actualizar el resumen. Usa «Actualizar datos».'
        : 'No se pudo confirmar el resultado. Reintenta sin cerrar este formulario; conservaremos el identificador del pago.')
    } finally {
      inFlightRef.current = false
      setIsWorking(false)
    }
  }

  return <div className="ux-payment-backdrop" role="presentation" onMouseDown={() => { if (!isWorking) onClose() }}>
    <section className="ux-payment-sheet" role="dialog" aria-modal="true" aria-labelledby="ux-payment-title" onMouseDown={(event) => event.stopPropagation()}>
      <div className="ux-sheet-handle" aria-hidden="true" />
      <div className="ux-payment-head">
        <div>
          <span className="ux-payment-eyebrow">OBLIGACIÓN MENSUAL</span>
          <h2 id="ux-payment-title">{obligation.name}</h2>
          <p>{spaceName} · {month} · Vence {new Date(`${dueDate}T12:00:00`).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}</p>
        </div>
        <button type="button" onClick={onClose} disabled={isWorking} aria-label="Cerrar">×</button>
      </div>

      <form className="ux-payment-form" onSubmit={(event) => void save(event)}>
        <div className="ux-payment-amount">
          <span>{obligation.amount_mode === 'variable' ? 'Importe de este pago' : 'Importe previsto'}</span>
          {obligation.amount_mode === 'variable'
            ? <label className="ux-payment-money-input"><span>S/</span><input inputMode="decimal" aria-label="Importe del pago" value={amount} onChange={(event) => { setAmount(event.target.value); setError(null) }} disabled={isWorking || paid} required /></label>
            : <strong>{formatPen(toCents(obligation.planned_amount))}</strong>}
          <small>{obligation.amount_mode === 'variable' ? 'Puedes ajustar este mes sin cambiar el importe de otros meses.' : 'Este importe es fijo. Para cambiarlo, edita la obligación.'}</small>
        </div>
        <button type="button" className="ux-payment-more" aria-expanded={showDetails} onClick={() => setShowDetails((current) => !current)} disabled={isWorking}>
          {showDetails ? 'Ocultar detalles' : 'Fecha y categoría (opcional)'} <span aria-hidden="true">{showDetails ? '⌃' : '⌄'}</span>
        </button>
        {showDetails && <div className="ux-payment-extra">
          <label>Fecha del pago<input type="date" value={date} min={`${month}-01`} max={maxDate} onChange={(event) => setDate(event.target.value)} disabled={isWorking || paid} /></label>
          <label>Categoría<select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} disabled={isWorking || paid}>
            <option value="">Selecciona una categoría</option>
            {expenseCategories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
          </select></label>
        </div>}
        <p className="ux-payment-note">Al confirmar, se registrará un gasto real y quedará vinculado a esta obligación. Medio de pago: efectivo o débito.</p>
        {(paid || outsideWindow || !obligation.is_active) && <p className="ux-payment-message" role="status">{paid ? 'Esta obligación ya está pagada en el período seleccionado.' : outsideWindow ? 'Esta obligación no corresponde al mes seleccionado.' : 'Esta obligación está inactiva.'}</p>}
        {error && <p className="ux-payment-error" role="alert">{error}</p>}
        {!saved && <button className="ux-payment-confirm" type="submit" disabled={isWorking || !canPay}>{isWorking ? 'Registrando…' : 'Sí, ya pagué'}</button>}
        {saved && error && <button className="ux-payment-confirm" type="submit" disabled={isWorking}>{isWorking ? 'Actualizando…' : 'Actualizar datos'}</button>}
        <button className="ux-payment-other" type="button" disabled={isWorking} onClick={onFullOptions}>{creditCardEnabled ? 'Pagar con tarjeta o vincular un gasto anterior' : 'Vincular un gasto anterior o más opciones'}</button>
      </form>
    </section>
  </div>
}
