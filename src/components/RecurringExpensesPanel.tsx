import { useEffect, useRef, useState, type FormEvent } from 'react'
import { formatPen, getLocalMonthValue, toCents } from '../lib/financialSummary'
import { getRecurringDueDate, getRecurringStatus } from '../lib/recurringExpenses'
import { getEffectiveRecurringAmount, hasSpecificMonthlyAmount } from '../lib/recurringMonthlyAmounts'
import { formatStartMonth, getEarliestPaymentMonth, getRecurringApplicability, monthToStartDate, startDateToMonth } from '../lib/recurringValidity'
import type { RecurringExpense, RecurringExpensePayment, RecurringPaymentPayload } from '../hooks/useRecurringExpenses'
import type { CreditCardConsumptionInput } from '../hooks/useCreditCard'
import type { CreditCardRecurringPaymentDetail } from '../lib/creditCard'
import type { Category, FinancialTransaction } from '../hooks/useTransactions'

type AmountMode = 'fixed' | 'variable'
type RecurringFilter = 'pending' | 'paid' | 'all' | 'archived'
type PaymentMethod = 'cash' | 'credit_card'

type PaymentDraft = {
  amount: string
  categoryId: string
  occurredOn: string
  idempotencyKey: string
  description: string
  paymentMethod: PaymentMethod
}

type ExpenseInput = {
  name: string
  planned_amount: number
  due_day: number
  is_active: boolean
  amount_mode: AmountMode
  starts_on: string | null
  ends_on?: string | null
  edit_scope?: 'month' | 'future'
}

type RecurringExpensesPanelProps = {
  expenses: RecurringExpense[]
  payments: RecurringExpensePayment[]
  transactions: FinancialTransaction[]
  categories: Category[]
  month: string
  spaceName?: string | null
  validityEnabled?: boolean
  endMonthEnabled?: boolean
  monthlyAmountsEnabled?: boolean
  configurationVersionsEnabled?: boolean
  isLoading: boolean
  error: string | null
  isRecordingPayments: boolean
  isActiveView?: boolean
  creditCardEnabled?: boolean
  hasCreditCard?: boolean
  creditCardPayments?: CreditCardRecurringPaymentDetail[]
  onRetry: () => void
  onCreate: (input: ExpenseInput) => Promise<string | null>
  onUpdate: (id: string, input: ExpenseInput) => Promise<string | null>
  onSaveConfiguration: (id: string, scope: 'month' | 'future', effectiveMonth: string, input: Pick<ExpenseInput, 'name' | 'planned_amount' | 'due_day'>) => Promise<string | null>
  onDelete: (id: string) => Promise<string | null>
  onSaveMonthlyAmount: (expenseId: string, amount: number | null) => Promise<string | null>
  onLink: (expenseId: string, transactionId: string) => Promise<string | null>
  onUnlink: (paymentId: string) => Promise<string | null>
  onRecordPayments: (payments: RecurringPaymentPayload[]) => Promise<string | null>
  onRecordCardPayments: (payments: CreditCardConsumptionInput[]) => Promise<string | null>
  onCheckCardPaidExpenses: (expenseIds: string[], monthValue: string) => Promise<{ paidIds: string[]; error: string | null }>
  onPaymentsRecorded: () => Promise<boolean>
  onQuickCreate: () => void
  onQuickPay: (expenseId: string) => void
}

const CATEGORY_HINTS: Array<[string, string[]]> = [
  ['vivienda', ['alquiler', 'renta', 'hipoteca', 'departamento', 'casa']],
  ['servicios', ['luz', 'agua', 'internet', 'telefono', 'cable', 'gas', 'electricidad']],
  ['transporte', ['transporte', 'pasaje', 'gasolina', 'combustible', 'taxi', 'bus', 'metro']],
  ['salud', ['salud', 'medico', 'farmacia', 'clinica', 'seguro']],
  ['educacion', ['colegio', 'universidad', 'curso', 'educacion', 'matricula']],
  ['entretenimiento', ['netflix', 'spotify', 'cine', 'juego', 'entretenimiento', 'gimnasio']],
  ['alimentacion', ['comida', 'mercado', 'supermercado', 'alimento', 'restaurante']],
]

function normalizeText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function guessCategoryId(name: string, categories: Category[]) {
  const normalized = normalizeText(name)
  for (const [categoryId, keywords] of CATEGORY_HINTS) {
    if (keywords.some((keyword) => normalized.includes(keyword)) && categories.some((category) => category.id === categoryId)) {
      return categoryId
    }
  }
  return categories.find((category) => category.id === 'servicios')?.id ?? categories[0]?.id ?? ''
}

function parseCents(value: string) {
  const normalized = value.trim().replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null
  const cents = toCents(normalized)
  return cents > 0n ? cents.toString() : null
}

function getMonthBounds(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  const lastDay = new Date(year, monthNumber, 0).getDate()
  return {
    min: `${month}-01`,
    max: `${month}-${String(lastDay).padStart(2, '0')}`,
  }
}

function RecurringExpensesPanel({
  expenses,
  payments,
  transactions,
  categories,
  month,
  spaceName = null,
  validityEnabled = false,
  endMonthEnabled = false,
  monthlyAmountsEnabled = false,
  configurationVersionsEnabled = false,
  isLoading,
  error,
  isRecordingPayments,
  isActiveView = true,
  creditCardEnabled = false,
  hasCreditCard = false,
  creditCardPayments = [],
  onRetry,
  onCreate,
  onUpdate,
  onSaveConfiguration,
  onDelete,
  onSaveMonthlyAmount,
  onLink,
  onUnlink,
  onRecordPayments,
  onRecordCardPayments,
  onCheckCardPaidExpenses,
  onPaymentsRecorded,
  onQuickCreate,
  onQuickPay,
}: RecurringExpensesPanelProps) {
  const [showCreate, setShowCreate] = useState(false)
  const [showBatch, setShowBatch] = useState(false)
  const [editing, setEditing] = useState<RecurringExpense | null>(null)
  const [linkingId, setLinkingId] = useState<string | null>(null)
  const [monthlyAmountEditingId, setMonthlyAmountEditingId] = useState<string | null>(null)
  const [monthlyAmountValue, setMonthlyAmountValue] = useState('')
  const [selectedTransactionId, setSelectedTransactionId] = useState('')
  const [selectedExpenseIds, setSelectedExpenseIds] = useState<string[]>([])
  const [drafts, setDrafts] = useState<Record<string, PaymentDraft>>({})
  const [isReviewing, setIsReviewing] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [isWorking, setIsWorking] = useState(false)
  const [filter, setFilter] = useState<RecurringFilter>('pending')
  const [batchPaymentMethod, setBatchPaymentMethod] = useState<PaymentMethod>('cash')
  const submitRef = useRef(false)
  const reviewRef = useRef<HTMLElement>(null)

  const [year, monthNumber] = month.split('-').map(Number)
  const isBusy = isWorking || isRecordingPayments
  const paymentByExpense = new Map(payments.map((payment) => [payment.recurring_expense_id, payment]))
  const cardPaymentByExpense = new Map(creditCardPayments
    .filter((payment) => payment.year === year && payment.month === monthNumber)
    .map((payment) => [payment.recurringExpenseId, payment]))
  const paidExpenseIds = new Set<string>([
    ...payments.filter((payment) => payment.year === year && payment.month === monthNumber).map((payment) => payment.recurring_expense_id),
    ...cardPaymentByExpense.keys(),
  ])
  const linkedTransactionIds = new Set(payments.map((payment) => payment.transaction_id))
  const eligibleTransactions = transactions.filter(
    (transaction) => transaction.transaction_type === 'expense' && transaction.occurred_on.startsWith(month) && !linkedTransactionIds.has(transaction.id),
  )
  const expenseCategories = categories.filter((category) => category.transaction_type === 'expense')
  const monthBounds = getMonthBounds(month)
  const selectedExpenses = expenses.filter((expense) => selectedExpenseIds.includes(expense.id) && !paidExpenseIds.has(expense.id))
  const showReview = isReviewing && selectedExpenses.length > 0
  const selectedTotal = selectedExpenses.reduce((total, expense) => {
    const draft = drafts[expense.id]
    if (!draft) return total + toCents(getEffectiveRecurringAmount(expense))
    return total + toCents(draft.amount)
  }, 0n)
  const expenseRows = expenses.map((expense) => {
    const payment = paymentByExpense.get(expense.id) ?? null
    const cardPayment = cardPaymentByExpense.get(expense.id) ?? null
    const paidTransaction = payment ? transactions.find((transaction) => transaction.id === payment.transaction_id) ?? null : null
    const paidCents = payment
      ? paidTransaction ? toCents(paidTransaction.amount) : null
      : cardPayment?.amountCents ?? null
    const plannedCents = toCents(getEffectiveRecurringAmount(expense))
    const referenceCents = toCents(expense.planned_amount)
    const hasMonthlyAmount = hasSpecificMonthlyAmount(expense)
    const dueDate = getRecurringDueDate(year, monthNumber, expense.due_day)
    const isPaid = Boolean(payment || cardPayment)
    const status = getRecurringStatus(expense.is_active, isPaid, dueDate)
    const applicability = validityEnabled ? getRecurringApplicability(expense.starts_on, month, expense.ends_on) : 'applies'
    const startMonth = startDateToMonth(expense.starts_on)
    const statusLabel = cardPayment ? 'pagado TC' : isPaid ? 'pagado' : !expense.is_active ? 'archivada' : applicability === 'not_started' ? 'aún no inicia' : applicability === 'ended' ? 'finalizada' : status
    const statusClass = isPaid ? 'pagado' : !expense.is_active ? 'inactivo' : applicability === 'not_started' ? 'programada' : applicability === 'ended' ? 'inactivo' : status
    return { expense, payment, cardPayment, paidCents, plannedCents, referenceCents, hasMonthlyAmount, dueDate, status, applicability, startMonth, statusLabel, statusClass }
  })
  const visibleExpenseRows = expenseRows
    .filter(({ expense, payment, cardPayment, applicability }) => filter === 'archived' ? (!expense.is_active || applicability === 'ended') : filter === 'paid' ? Boolean(payment || cardPayment) : filter === 'all' ? ((expense.is_active && applicability !== 'ended') || Boolean(payment || cardPayment)) : expense.is_active && !payment && !cardPayment && applicability !== 'not_started' && applicability !== 'ended')
    .sort((left, right) => {
      const rank = (row: typeof left) => {
        if (!row.expense.is_active) return 5
        if (row.payment || row.cardPayment) return 4
        if (row.applicability === 'not_started') return 2
        if (row.applicability === 'unknown') return 3
        return row.status === 'vencido' ? 0 : 1
      }
      return rank(left) - rank(right) || left.dueDate.localeCompare(right.dueDate) || left.expense.name.localeCompare(right.expense.name, 'es')
    })
  const hasUnknownStarts = validityEnabled && expenseRows.some(({ applicability }) => applicability === 'unknown')
  const hasSelectableVisibleExpenses = visibleExpenseRows.some(({ expense, payment, cardPayment, applicability }) => expense.is_active && !payment && !cardPayment && applicability !== 'not_started' && applicability !== 'ended')

  useEffect(() => {
    if (selectedExpenseIds.length === 0 || !isActiveView) return
    document.body.classList.add('recurring-payment-active')
    return () => document.body.classList.remove('recurring-payment-active')
  }, [isActiveView, selectedExpenseIds.length])

  useEffect(() => {
    if (!showReview || !isActiveView) return
    document.body.classList.add('recurring-review-open')
    reviewRef.current?.focus()
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) setIsReviewing(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.classList.remove('recurring-review-open')
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [isActiveView, isBusy, showReview])

  const run = async (operation: () => Promise<string | null>) => {
    if (isBusy) return 'Hay otra operación en curso. Espera un momento.'
    setIsWorking(true)
    setMessage(null)
    let result: string | null
    try {
      result = await operation()
    } catch {
      result = 'No pudimos guardar los cambios. Inténtalo nuevamente.'
    } finally {
      setIsWorking(false)
    }
    setMessage(result ?? 'Cambios guardados correctamente.')
    return result
  }

  const toggleExpense = (expense: RecurringExpense) => {
    if (isBusy) return
    if (validityEnabled && ['not_started', 'ended'].includes(getRecurringApplicability(expense.starts_on, month, expense.ends_on))) return
    setReviewError(null)
    if (selectedExpenseIds.includes(expense.id)) {
      const remaining = selectedExpenseIds.filter((id) => id !== expense.id)
      setSelectedExpenseIds(remaining)
      if (!remaining.some((id) => !paidExpenseIds.has(id))) setIsReviewing(false)
      setDrafts((current) => {
        const next = { ...current }
        delete next[expense.id]
        return next
      })
      return
    }

    setIsReviewing(false)
    setSelectedExpenseIds((current) => [...current, expense.id])
    setDrafts((current) => ({
      ...current,
      [expense.id]: {
        amount: String(getEffectiveRecurringAmount(expense)),
        categoryId: guessCategoryId(expense.name, expenseCategories),
        occurredOn: getRecurringDueDate(year, monthNumber, expense.due_day),
        idempotencyKey: crypto.randomUUID(),
        description: `Pago de ${expense.name}`,
        paymentMethod: creditCardEnabled && hasCreditCard ? batchPaymentMethod : 'cash',
      },
    }))
  }

  const updateDraft = (expenseId: string, changes: Partial<PaymentDraft>) => {
    setReviewError(null)
    setDrafts((current) => ({ ...current, [expenseId]: { ...current[expenseId], ...changes } }))
  }

  const updateBatchPaymentMethod = (method: PaymentMethod) => {
    if (method === 'credit_card' && (!creditCardEnabled || !hasCreditCard)) return
    setBatchPaymentMethod(method)
    setReviewError(null)
    setDrafts((current) => Object.fromEntries(Object.entries(current).map(([id, draft]) => [id, { ...draft, paymentMethod: method }])))
  }

  const saveMonthlyAmount = async (event: FormEvent<HTMLFormElement>, expense: RecurringExpense) => {
    event.preventDefault()
    const cents = parseCents(monthlyAmountValue)
    if (!cents) {
      setMessage('Ingresa un importe para este mes mayor que cero, con hasta dos decimales.')
      return
    }
    const amount = Number(cents) / 100
    const error = await run(() => onSaveMonthlyAmount(expense.id, amount))
    if (error) return
    setDrafts((current) => current[expense.id] ? { ...current, [expense.id]: { ...current[expense.id], amount: String(amount) } } : current)
    setMonthlyAmountEditingId(null)
  }

  const resetToReferenceAmount = async (expense: RecurringExpense) => {
    const error = await run(() => onSaveMonthlyAmount(expense.id, null))
    if (error) return
    setDrafts((current) => current[expense.id] ? { ...current, [expense.id]: { ...current[expense.id], amount: String(expense.planned_amount) } } : current)
    setMonthlyAmountEditingId(null)
  }

  const confirmBatch = async () => {
    if (isBusy || submitRef.current || !isReviewing) return
    const cashPayload: RecurringPaymentPayload[] = []
    const cardPayload: CreditCardConsumptionInput[] = []

    for (const expense of selectedExpenses) {
      if (validityEnabled && ['not_started', 'ended'].includes(getRecurringApplicability(expense.starts_on, month, expense.ends_on))) {
        setReviewError(`${expense.name} todavía no inicia en este mes. Revisa su mes de inicio.`)
        return
      }
      const draft = drafts[expense.id]
      const fixed = expense.amount_mode === 'fixed'
      const cents = fixed ? toCents(expense.planned_amount).toString() : draft ? parseCents(draft.amount) : null
      if (!draft || !cents || !draft.categoryId || !draft.occurredOn.startsWith(month)) {
        setReviewError('Revisa importe, categoría y fecha. Cada pago debe pertenecer al mes seleccionado.')
        return
      }
      if (draft.paymentMethod === 'credit_card') {
        if (!creditCardEnabled || !hasCreditCard) {
          setReviewError('Configura una tarjeta de crédito antes de usarla como medio de pago.')
          return
        }
        cardPayload.push({
          recurring_expense_id: expense.id,
          amount_cents: cents,
          category_id: draft.categoryId,
          occurred_on: draft.occurredOn,
          idempotency_key: draft.idempotencyKey,
          description: draft.description.trim() || undefined,
        })
      } else {
        cashPayload.push({
          recurring_expense_id: expense.id,
          amount_cents: cents,
          category_id: draft.categoryId,
          occurred_on: draft.occurredOn,
          idempotency_key: draft.idempotencyKey,
          description: draft.description.trim() || undefined,
        })
      }
    }

    const total = cashPayload.length + cardPayload.length
    if (total === 0) {
      setReviewError('Selecciona al menos una obligación para registrar el pago.')
      return
    }

    // Las claves se conservan en el estado del lote: un reintento tras un error
    // reutiliza las mismas claves y las RPC responden de forma idempotente.
    const keys = [...cashPayload, ...cardPayload].map((item) => item.idempotency_key)
    if (new Set(keys).size !== keys.length) {
      setReviewError('El lote contiene claves de idempotencia duplicadas. Vuelve a seleccionar las obligaciones.')
      return
    }

    submitRef.current = true
    setIsWorking(true)
    setReviewError(null)
    try {
      if (creditCardEnabled && cashPayload.length > 0) {
        const check = await onCheckCardPaidExpenses(cashPayload.map((payment) => payment.recurring_expense_id), month)
        if (check.error) {
          setReviewError(check.error)
          return
        }
        if (check.paidIds.length > 0) {
          setReviewError('Algunas obligaciones ya fueron pagadas con tarjeta. Actualizamos la lista; revisa antes de reintentar.')
          await onPaymentsRecorded()
          return
        }
      }

      let cashError: string | null = null
      let cardError: string | null = null
      if (cashPayload.length > 0) cashError = await onRecordPayments(cashPayload)
      if (cardPayload.length > 0) cardError = await onRecordCardPayments(cardPayload)

      if (cashError || cardError) {
        setReviewError([cashError, cardError].filter(Boolean).join(' '))
        if (cashPayload.length > 0 || cardPayload.length > 0) await onPaymentsRecorded()
        return
      }

      const synchronized = await onPaymentsRecorded()
      if (!synchronized) {
        setReviewError('Los pagos fueron registrados, pero no pudimos actualizar los datos. Reintenta la actualización sin cambiar el lote.')
        return
      }

      setSelectedExpenseIds([])
      setDrafts({})
      setIsReviewing(false)
      const cardPart = cardPayload.length > 0 ? ` (${cardPayload.length} con tarjeta)` : ''
      setMessage(`${total} pago${total === 1 ? '' : 's'} registrado${total === 1 ? '' : 's'} y vinculado${total === 1 ? '' : 's'}${cardPart}.`)
    } catch {
      setReviewError('No pudimos confirmar los pagos. Revisa la conexión e inténtalo nuevamente.')
    } finally {
      submitRef.current = false
      setIsWorking(false)
    }
  }

  if (isLoading) return <section className="recurring-panel"><p className="transaction-state">Cargando obligaciones…</p></section>
  if (error) return <section className="recurring-panel"><p className="transaction-state error">{error} <button onClick={onRetry}>Reintentar</button></p></section>

  return (
    <section className={`recurring-panel${selectedExpenses.length > 0 && !isReviewing ? ' has-selection' : ''}`}>
      <div className="section-heading">
        <div>
          <p className="eyebrow">GASTOS FIJOS MENSUALES</p>
          <h2>Obligaciones</h2>
        </div>
        <button className="text-button ux-add-obligation" onClick={onQuickCreate} disabled={isBusy}>+ Nueva</button>
      </div>
      <p className="planning-intro">Toca <strong>Pagar</strong> en una obligación pendiente. Solo se descontará al confirmar el pago.</p>

      {showCreate && (
        <RecurringForm
          title="Nueva obligación"
          endMonthEnabled={endMonthEnabled}
          existingExpenses={expenses}
          validityEnabled={validityEnabled}
          spaceName={spaceName}
          currentMonth={getLocalMonthValue()}
          onCancel={() => setShowCreate(false)}
          onSubmit={async (input) => {
            const error = await run(() => onCreate(input))
            if (!error) setShowCreate(false)
            return error
          }}
        />
      )}

      {editing && (
        <RecurringForm
          title="Editar obligación"
          endMonthEnabled={endMonthEnabled}
          configurationVersionsEnabled={configurationVersionsEnabled}
          initial={editing}
          existingExpenses={expenses}
          validityEnabled={validityEnabled}
          spaceName={spaceName}
          currentMonth={month}
          earliestPaymentMonth={getEarliestPaymentMonth([
            ...payments.filter((payment) => payment.recurring_expense_id === editing.id),
            ...creditCardPayments.filter((payment) => payment.recurringExpenseId === editing.id),
          ])}
          onCancel={() => setEditing(null)}
          onSubmit={async (input) => {
            const error = await run(() => configurationVersionsEnabled
              ? onSaveConfiguration(editing.id, input.edit_scope ?? 'month', month, input)
              : onUpdate(editing.id, input))
            if (!error) {
              setEditing(null)
              setSelectedExpenseIds((current) => current.filter((id) => id !== editing.id))
              setDrafts((current) => {
                const next = { ...current }
                delete next[editing.id]
                return next
              })
            }
            return error
          }}
        />
      )}

      {expenses.length > 0 && <div className="recurring-filters" role="group" aria-label="Filtrar obligaciones">
        <button type="button" className={filter === 'pending' ? 'active' : ''} aria-pressed={filter === 'pending'} onClick={() => setFilter('pending')}>Pendientes</button>
        <button type="button" className={filter === 'paid' ? 'active' : ''} aria-pressed={filter === 'paid'} onClick={() => setFilter('paid')}>Pagadas</button>
        <button type="button" className={filter === 'all' ? 'active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todas</button>
        {expenseRows.some(({ expense, applicability }) => !expense.is_active || applicability === 'ended') && <button type="button" className={filter === 'archived' ? 'active' : ''} aria-pressed={filter === 'archived'} onClick={() => setFilter('archived')}>Archivadas</button>}
      </div>}

      {showBatch && (hasSelectableVisibleExpenses || hasUnknownStarts) && <div className="recurring-guidance">
        {hasSelectableVisibleExpenses && <p id="recurring-selection-help"><span aria-hidden="true">✓</span> Selecciona obligaciones para revisar sus pagos. Solo se registran al confirmar.</p>}
        {hasUnknownStarts && <p><span aria-hidden="true">i</span> Las obligaciones antiguas sin mes de inicio mantienen el tratamiento financiero anterior; no necesitas asignarles una fecha desconocida.</p>}
      </div>}

      {hasSelectableVisibleExpenses && <div className="ux-batch-toggle"><button type="button" className="text-button" disabled={isBusy} onClick={() => { setShowBatch((value) => !value); setSelectedExpenseIds([]); setDrafts({}); setIsReviewing(false) }}>{showBatch ? 'Cancelar selección múltiple' : 'Pagar varias a la vez'}</button></div>}

      {expenses.length === 0 && !showCreate ? (
        <p className="transaction-state">No hay obligaciones registradas para este espacio.</p>
      ) : visibleExpenseRows.length === 0 ? (
        <p className="transaction-state empty">No hay obligaciones en este filtro.</p>
      ) : (
        <div className="recurring-list">
          {visibleExpenseRows.map(({ expense, payment, cardPayment, paidCents, plannedCents, referenceCents, hasMonthlyAmount, dueDate, applicability, startMonth, statusLabel, statusClass }) => {
            const canPay = expense.is_active && !payment && !cardPayment && applicability !== 'not_started' && applicability !== 'ended'
            const isSelected = selectedExpenseIds.includes(expense.id)

            return (
              <article className={`recurring-card${isSelected ? ' selected' : ''}${!expense.is_active ? ' inactive' : ''}`} key={expense.id}>
                <div className="recurring-main">
                  {showBatch && canPay && (
                    <label className="recurring-check">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleExpense(expense)}
                        disabled={isBusy}
                        aria-describedby="recurring-selection-help"
                      />
                      <span className="sr-only">Seleccionar {expense.name} para revisar su pago</span>
                    </label>
                  )}
                  <div className="recurring-info">
                    <strong>
                      {expense.name}
                      {expense.amount_mode === 'variable' && <em className="recurring-mode variable">Variable</em>}
                    </strong>
                    {applicability === 'not_started' && startMonth
                      ? <span>Empieza: {formatStartMonth(startMonth)}</span>
                      : <span>Vence: {new Date(`${dueDate}T12:00:00`).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}</span>}
                    {paidCents !== null && paidCents !== plannedCents && <span>Previsto para el mes: {formatPen(plannedCents)}</span>}
                  </div>
                </div>
                <div className="recurring-amount">
                  <b>{formatPen(paidCents ?? plannedCents)}</b>
                  <small className={payment || cardPayment ? 'real' : hasMonthlyAmount ? 'specific' : 'reference'}>{cardPayment ? 'Pago con TC' : payment ? 'Pago real' : expense.amount_mode === 'variable' ? hasMonthlyAmount ? 'Este mes' : 'Referencial' : 'Fijo'}</small>
                </div>
                <span className={`recurring-status ${statusClass}`}>{statusLabel}</span>
                {canPay && !showBatch && <button className="ux-pay-one" type="button" disabled={isBusy} onClick={() => onQuickPay(expense.id)}>Pagar</button>}
                <details className="recurring-menu" onClick={(event) => event.stopPropagation()}>
                  <summary aria-label={`Más acciones para ${expense.name}`}><span aria-hidden="true">•••</span></summary>
                  <div className="recurring-menu-popover">
                  <button className="text-button" disabled={isBusy} onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setMonthlyAmountEditingId(null); setShowCreate(false); setEditing(expense) }}>Editar obligación</button>
                  {monthlyAmountsEnabled && expense.amount_mode === 'variable' && !payment && !cardPayment && (
                    <button className="text-button" disabled={isBusy} onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setMonthlyAmountValue(String(getEffectiveRecurringAmount(expense))); setMonthlyAmountEditingId(expense.id) }}>Importe de {formatStartMonth(month)}</button>
                  )}
                  {(!endMonthEnabled || !expense.is_active || !expense.ends_on) && <button
                    className="text-button"
                    disabled={isBusy}
                    onClick={(event) => {
                      event.currentTarget.closest('details')?.removeAttribute('open')
                      void (async () => {
                      const canEndFromNextMonth = endMonthEnabled && expense.is_active && (!expense.starts_on || expense.starts_on <= `${getLocalMonthValue()}-01`)
                      const nextActive = canEndFromNextMonth ? true : !expense.is_active
                      const nextEnd = canEndFromNextMonth ? `${getLocalMonthValue()}-01` : expense.ends_on
                      const error = await run(() => onUpdate(expense.id, {
                        name: expense.name,
                        planned_amount: Number(expense.planned_amount),
                        due_day: expense.due_day,
                        is_active: nextActive,
                        amount_mode: expense.amount_mode,
                        starts_on: expense.starts_on,
                        ends_on: nextEnd,
                      }))
                      if (!error && (canEndFromNextMonth || !nextActive)) {
                        setSelectedExpenseIds((current) => current.filter((id) => id !== expense.id))
                        setDrafts((current) => {
                          const next = { ...current }
                          delete next[expense.id]
                          return next
                        })
                        if (linkingId === expense.id) setLinkingId(null)
                      }
                      })()
                    }}
                  >
                    {expense.is_active ? endMonthEnabled && (!expense.starts_on || expense.starts_on <= `${getLocalMonthValue()}-01`) ? 'Dejar de usar desde el próximo mes' : 'Dejar de usar' : 'Volver a usar'}
                  </button>}
                  {endMonthEnabled && expense.ends_on && <span className="recurring-card-paid-note">Vigente hasta {formatStartMonth(expense.ends_on.slice(0, 7))}</span>}
                  <button className="text-button danger" disabled={isBusy} onClick={(event) => {
                    event.currentTarget.closest('details')?.removeAttribute('open')
                    if (!window.confirm(`¿Eliminar definitivamente «${expense.name}»? Si tiene pagos históricos, no podrá eliminarse y deberás usar «Dejar de usar». Si no tiene pagos, también se quitarán sus importes mensuales configurados.`)) return
                    void (async () => {
                      const error = await run(() => onDelete(expense.id))
                      if (!error) {
                        if (editing?.id === expense.id) setEditing(null)
                        setSelectedExpenseIds((current) => current.filter((id) => id !== expense.id))
                        setDrafts((current) => {
                          const next = { ...current }
                          delete next[expense.id]
                          return next
                        })
                        if (linkingId === expense.id) setLinkingId(null)
                        if (monthlyAmountEditingId === expense.id) setMonthlyAmountEditingId(null)
                      }
                    })()
                  }}>Eliminar definitivamente</button>
                  {payment ? (
                    <button className="text-button danger" disabled={isBusy} onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); void run(() => onUnlink(payment.id)) }}>Desvincular pago</button>
                  ) : cardPayment ? (
                    <span className="recurring-card-paid-note">Pagado con tarjeta de crédito</span>
                  ) : expense.is_active ? (
                    <button
                      className="text-button"
                      disabled={isBusy}
                      onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setLinkingId(expense.id); setSelectedTransactionId('') }}
                    >
                      Vincular gasto existente
                    </button>
                  ) : null}
                  </div>
                </details>
                {monthlyAmountsEnabled && monthlyAmountEditingId === expense.id && !payment && !cardPayment && (
                  <form className="monthly-amount-form" onSubmit={(event) => void saveMonthlyAmount(event, expense)}>
                    <div><strong>Importe de {formatStartMonth(month)}</strong><small>Solo cambia este período. Referencial: {formatPen(referenceCents)}</small></div>
                    <label><span>S/</span><input value={monthlyAmountValue} onChange={(event) => setMonthlyAmountValue(event.target.value)} inputMode="decimal" placeholder="0.00" autoFocus disabled={isBusy} aria-label={`Importe previsto de ${expense.name} para ${formatStartMonth(month)}`} /></label>
                    <footer>
                      <button type="button" onClick={() => setMonthlyAmountEditingId(null)} disabled={isBusy}>Cancelar</button>
                      {hasMonthlyAmount && <button type="button" onClick={() => void resetToReferenceAmount(expense)} disabled={isBusy}>Usar referencial</button>}
                      <button type="submit" className="primary" disabled={isBusy}>{isBusy ? 'Guardando…' : 'Guardar este mes'}</button>
                    </footer>
                  </form>
                )}
                {expense.is_active && linkingId === expense.id && (
                  <div className="payment-link">
                    <select value={selectedTransactionId} onChange={(event) => setSelectedTransactionId(event.target.value)} disabled={isBusy}>
                      <option value="">Selecciona un gasto real</option>
                      {eligibleTransactions.map((transaction) => (
                        <option key={transaction.id} value={transaction.id}>
                          {transaction.description || transaction.categories?.name || 'Gasto'} · {formatPen(toCents(transaction.amount))}
                        </option>
                      ))}
                    </select>
                    <button
                      disabled={!selectedTransactionId || isBusy}
                      onClick={async () => {
                        const error = await run(() => onLink(expense.id, selectedTransactionId))
                        if (!error) setLinkingId(null)
                      }}
                    >
                      Confirmar vínculo
                    </button>
                    {eligibleTransactions.length === 0 && <small>No hay gastos disponibles de este mes.</small>}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      {reviewError && !showReview && <p className="form-error" role="alert">{reviewError}</p>}

      {isActiveView && selectedExpenses.length > 0 && !isReviewing && (
        <div className="recurring-selection-bar" role="status" aria-live="polite">
          <div>
            <strong>{selectedExpenses.length} pago{selectedExpenses.length === 1 ? '' : 's'}</strong>
            <span>{formatPen(selectedTotal)}</span>
          </div>
          <button
            className="review-payments"
            disabled={isBusy}
            onClick={() => { setReviewError(null); setIsReviewing(true) }}
          >
            Revisar pagos
          </button>
        </div>
      )}

      {isActiveView && showReview && (
        <div className="payment-review-backdrop" role="presentation">
          <section className="payment-review" ref={reviewRef} role="dialog" aria-modal="true" aria-labelledby="payment-review-title" tabIndex={-1}>
            <header className="payment-review-header">
              <button className="payment-review-back" disabled={isBusy} onClick={() => { setReviewError(null); setIsReviewing(false) }} aria-label="Volver a obligaciones">‹</button>
              <div>
                <p className="eyebrow">REVISIÓN</p>
                <h2 id="payment-review-title">Confirmar pagos</h2>
              </div>
              <span aria-hidden="true" />
            </header>

            <div className="payment-review-content">
              <div className="payment-review-summary">
                <span>{selectedExpenses.length} pago{selectedExpenses.length === 1 ? '' : 's'}</span>
                <strong>{formatPen(selectedTotal)}</strong>
              </div>
              <p className="payment-review-intro">Revisa categoría, fecha y medio de pago. Los importes fijos no se modifican.</p>

              {creditCardEnabled && hasCreditCard && (
                <div className="payment-method-batch">
                  <span>Medio de pago para el lote</span>
                  <div className="payment-method-toggle" role="group" aria-label="Medio de pago para el lote">
                    <button type="button" aria-pressed={batchPaymentMethod === 'cash'} className={batchPaymentMethod === 'cash' ? 'selected' : ''} onClick={() => updateBatchPaymentMethod('cash')} disabled={isBusy}>Efectivo/débito</button>
                    <button type="button" aria-pressed={batchPaymentMethod === 'credit_card'} className={batchPaymentMethod === 'credit_card' ? 'selected' : ''} onClick={() => updateBatchPaymentMethod('credit_card')} disabled={isBusy}>Tarjeta de crédito</button>
                  </div>
                  <small>Puedes cambiar el medio de una obligación individualmente.</small>
                </div>
              )}

              <div className="payment-review-list">
                {selectedExpenses.map((expense) => {
                  const draft = drafts[expense.id]
                  if (!draft) return null
                  const fixed = expense.amount_mode === 'fixed'
                  return (
                    <article className="payment-review-row" key={expense.id}>
                      <div className="payment-review-head">
                        <div>
                          <strong>{expense.name}</strong>
                          <em className={`recurring-mode${fixed ? '' : ' variable'}`}>{fixed ? 'Fijo' : 'Variable'}</em>
                        </div>
                        {fixed ? (
                          <b className="payment-fixed-amount">{formatPen(toCents(expense.planned_amount))}</b>
                        ) : (
                          <label className="payment-variable-amount">
                            <span>Importe</span>
                            <span className="payment-amount-input"><i>S/</i><input value={draft.amount} onChange={(event) => updateDraft(expense.id, { amount: event.target.value })} inputMode="decimal" disabled={isBusy} aria-label={`Importe de ${expense.name}`} /></span>
                          </label>
                        )}
                      </div>
                      <div className="payment-review-fields">
                        <label>
                          Categoría
                          <select value={draft.categoryId} onChange={(event) => updateDraft(expense.id, { categoryId: event.target.value })} disabled={isBusy}>
                            <option value="">Selecciona categoría</option>
                            {expenseCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                          </select>
                        </label>
                        <label>
                          Fecha
                          <input type="date" value={draft.occurredOn} min={monthBounds.min} max={monthBounds.max} onChange={(event) => updateDraft(expense.id, { occurredOn: event.target.value })} disabled={isBusy} />
                        </label>
                      </div>
                      {creditCardEnabled && hasCreditCard && (
                        <div className="payment-method-row">
                          <span>Medio de pago</span>
                          <div className="payment-method-toggle compact" role="group" aria-label={`Medio de pago de ${expense.name}`}>
                            <button type="button" aria-pressed={draft.paymentMethod === 'cash'} className={draft.paymentMethod === 'cash' ? 'selected' : ''} onClick={() => updateDraft(expense.id, { paymentMethod: 'cash' })} disabled={isBusy}>Efectivo/débito</button>
                            <button type="button" aria-pressed={draft.paymentMethod === 'credit_card'} className={draft.paymentMethod === 'credit_card' ? 'selected' : ''} onClick={() => updateDraft(expense.id, { paymentMethod: 'credit_card' })} disabled={isBusy}>Tarjeta (TC)</button>
                          </div>
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>

              {reviewError && <p className="form-error payment-review-error" role="alert">{reviewError}</p>}
            </div>

            <footer className="payment-review-actions">
              <button className="text-button" disabled={isBusy} onClick={() => { setReviewError(null); setIsReviewing(false) }}>Volver</button>
              <button className="review-payments" disabled={isBusy || selectedExpenses.length === 0} onClick={() => void confirmBatch()}>
                {isBusy ? 'Registrando pagos…' : `Confirmar y registrar ${selectedExpenses.length} pago${selectedExpenses.length === 1 ? '' : 's'}`}
              </button>
            </footer>
          </section>
        </div>
      )}

      {message && <p className="budget-message" role="status">{message}</p>}
    </section>
  )
}

function RecurringForm({
  title,
  initial,
  existingExpenses,
  endMonthEnabled,
  configurationVersionsEnabled = false,
  validityEnabled,
  spaceName,
  currentMonth,
  earliestPaymentMonth = null,
  onCancel,
  onSubmit,
}: {
  title: string
  initial?: RecurringExpense
  existingExpenses: RecurringExpense[]
  endMonthEnabled: boolean
  configurationVersionsEnabled?: boolean
  validityEnabled: boolean
  spaceName: string | null
  currentMonth: string
  earliestPaymentMonth?: string | null
  onCancel: () => void
  onSubmit: (input: ExpenseInput) => Promise<string | null>
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [amount, setAmount] = useState(initial ? String(initial.planned_amount) : '')
  const [day, setDay] = useState(initial ? String(initial.due_day) : '')
  const [amountMode, setAmountMode] = useState<AmountMode>(initial?.amount_mode ?? 'fixed')
  const [oneMonthOnly, setOneMonthOnly] = useState(false)
  const [editScope, setEditScope] = useState<'month' | 'future'>('month')
  const [startMonth, setStartMonth] = useState(initial ? startDateToMonth(initial.starts_on) ?? '' : currentMonth)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submitRef = useRef(false)
  const normalizeName = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase()
  const sameNamed = name.trim() ? existingExpenses.find((expense) => expense.id !== initial?.id && normalizeName(expense.name) === normalizeName(name)) : null

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitRef.current || isSaving) return

    const cents = parseCents(amount)
    const dueDay = Number(day)
    if (!name.trim()) {
      setError('Ingresa un nombre para la obligación.')
      return
    }
    if (!cents) {
      setError('Ingresa un importe previsto mayor que cero, con hasta dos decimales.')
      return
    }
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
      setError('El día de vencimiento debe ser un número entero entre 1 y 31.')
      return
    }
    if (validityEnabled) {
      if (!initial && !startMonth) {
        setError('Indica el mes en que empieza esta obligación.')
        return
      }
      if (initial && startDateToMonth(initial.starts_on) && !startMonth) {
        setError('El mes de inicio ya definido no puede quedar vacío.')
        return
      }
      if (startMonth && !monthToStartDate(startMonth)) {
        setError('Selecciona un mes de inicio válido.')
        return
      }
      if (startMonth && earliestPaymentMonth && startMonth > earliestPaymentMonth) {
        setError(`El inicio no puede ser posterior al primer pago vinculado (${formatStartMonth(earliestPaymentMonth)}).`)
        return
      }
    }

    submitRef.current = true
    setIsSaving(true)
    setError(null)
    try {
      const result = await onSubmit({
        name: name.trim(),
        planned_amount: Number(cents) / 100,
        due_day: dueDay,
        is_active: initial?.is_active ?? true,
        amount_mode: amountMode,
        starts_on: validityEnabled && startMonth ? monthToStartDate(startMonth) : null,
        ends_on: initial?.ends_on ?? (endMonthEnabled && oneMonthOnly && startMonth ? monthToStartDate(startMonth) : null),
        edit_scope: initial && configurationVersionsEnabled ? editScope : undefined,
      })
      if (result) setError(result)
    } catch {
      setError('No pudimos guardar la obligación. Revisa la conexión e inténtalo nuevamente.')
    } finally {
      submitRef.current = false
      setIsSaving(false)
    }
  }

  const unknownStart = Boolean(initial) && !startDateToMonth(initial?.starts_on)

  return (
    <form className="recurring-form" onSubmit={submit}>
      <div className="recurring-form-heading">
        <strong>{title}</strong>
        {spaceName && <span className="recurring-form-space" title={spaceName}>{spaceName}</span>}
      </div>

      <label className="recurring-field">
        Nombre
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. Internet del departamento" maxLength={120} required disabled={isSaving} />
      </label>

      {sameNamed && <p className="ux-duplicate-note" role="status">Ya existe «{sameNamed.name}» ({sameNamed.is_active ? 'en uso' : 'archivada'}). Puedes continuar si es una obligación diferente.</p>}
      <div className="recurring-form-row">
        <label className="recurring-field">
          {amountMode === 'variable' ? 'Importe referencial' : 'Importe previsto'}
          <span className="recurring-money-input"><i>S/</i><input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" inputMode="decimal" required disabled={isSaving} /></span>
        </label>
        <label className="recurring-field">
          Día de vencimiento
          <input value={day} onChange={(event) => setDay(event.target.value)} placeholder="1 al 31" inputMode="numeric" min="1" max="31" required disabled={isSaving} />
        </label>
      </div>

      {!initial && endMonthEnabled && <div className="ux-repeat-options" role="group" aria-label="Frecuencia de obligación"><button type="button" className={!oneMonthOnly ? 'active' : ''} aria-pressed={!oneMonthOnly} disabled={isSaving} onClick={() => setOneMonthOnly(false)}>Cada mes</button><button type="button" className={oneMonthOnly ? 'active' : ''} aria-pressed={oneMonthOnly} disabled={isSaving} onClick={() => setOneMonthOnly(true)}>Solo este mes</button></div>}
      {initial && configurationVersionsEnabled && <fieldset className="recurring-amount-mode"><legend>¿Cuándo aplica el cambio?</legend><div className="recurring-amount-toggle"><button type="button" className={editScope === 'month' ? 'selected' : ''} aria-pressed={editScope === 'month'} disabled={isSaving} onClick={() => setEditScope('month')}>Solo este mes</button><button type="button" className={editScope === 'future' ? 'selected' : ''} aria-pressed={editScope === 'future'} disabled={isSaving} onClick={() => setEditScope('future')}>Desde este mes</button></div><small>Los meses anteriores permanecen sin cambios.</small></fieldset>}
      {!initial || !configurationVersionsEnabled ? <fieldset className="recurring-amount-mode">
        <legend>Tipo de importe</legend>
        <div className="recurring-amount-toggle">
          <button type="button" className={amountMode === 'fixed' ? 'selected' : ''} onClick={() => setAmountMode('fixed')} disabled={isSaving}>Fijo</button>
          <button type="button" className={amountMode === 'variable' ? 'selected' : ''} onClick={() => setAmountMode('variable')} disabled={isSaving}>Variable</button>
        </div>
        <small>{amountMode === 'fixed' ? 'El pago debe coincidir con el importe previsto.' : 'Se usa en meses sin importe específico; el pago real también puede variar.'}</small>
      </fieldset> : null}

      {validityEnabled && !configurationVersionsEnabled && (
        <label className="recurring-field">
          Mes de inicio
          <input type="month" value={startMonth} max={earliestPaymentMonth ?? undefined} placeholder="AAAA-MM" onChange={(event) => setStartMonth(event.target.value)} disabled={isSaving} />
          <small>
            {unknownStart
              ? 'Esta obligación es anterior. Si sabes cuándo empezó, elige el mes; si no, déjalo vacío.'
              : 'No se considerará pendiente antes de este mes.'}
          </small>
        </label>
      )}

      {error && <p className="form-error" role="alert">{error}</p>}
      <footer>
        <button type="button" onClick={onCancel} disabled={isSaving}>Cancelar</button>
        <button type="submit" disabled={isSaving}>{isSaving ? 'Guardando…' : 'Guardar obligación'}</button>
      </footer>
    </form>
  )
}

export default RecurringExpensesPanel
