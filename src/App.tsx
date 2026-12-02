import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import AuthScreen from './components/AuthScreen'
import PwaUpdateNotice from './components/PwaUpdateNotice'
import SpacesPanel from './components/SpacesPanel'
import TransactionsList from './components/TransactionsList'
import BudgetPanel from './components/BudgetPanel'
import RecurringExpensesPanel from './components/RecurringExpensesPanel'
import QuickRecurringPayment from './components/QuickRecurringPayment'
import MonthlySavingsPanel from './components/MonthlySavingsPanel'
import AccumulatedBalancePanel from './components/AccumulatedBalancePanel'
import ExpenseCategoryStats from './components/ExpenseCategoryStats'
import CreditCardPanel from './components/CreditCardPanel'
import DeferredPurchasesPanel from './components/DeferredPurchasesPanel'
import CategoryBudgetsPanel from './components/CategoryBudgetsPanel'
import { supabase, isSupabaseConfigured } from './lib/supabase'
import { clearSpacesSelection, useSpaces } from './hooks/useSpaces'
import { useTransactions, type Category, type FinancialTransaction, type TransactionInput, type TransactionType } from './hooks/useTransactions'
import { calculateBudgetProgress, formatPen, getLocalMonthValue, summarizeMonth, toCents } from './lib/financialSummary'
import { useBudget } from './hooks/useBudget'
import { useRecurringExpenses, type RecurringExpense } from './hooks/useRecurringExpenses'
import { useMonthlySavings } from './hooks/useMonthlySavings'
import { useFreeMoney } from './hooks/useFreeMoney'
import { useAccumulatedBalance } from './hooks/useAccumulatedBalance'
import { useCreditCard, type CreditCardConsumptionInput } from './hooks/useCreditCard'
import { useDeferredPurchases } from './hooks/useDeferredPurchases'
import { totalDeferredDebtCents } from './lib/deferredPurchases'
import { useCategoryBudgets } from './hooks/useCategoryBudgets'
import { getCreditCardPaidRecurringExpenseIds, getCreditCardRecurringPaymentDetails, calculateCreditCardPosition } from './lib/creditCard'
import { mergeMovements, type MovementItem } from './lib/movements'
import { getMonthBounds } from './lib/reconciliation'
import { getDatePreset, getLocalDateValue, getLocalYesterdayValue, getRecentCategoryIds, parsePositiveAmount } from './lib/transactionForm'
import { CATEGORY_BUDGETS_ENABLED } from './lib/features'
import { MEAL_TYPE_OPTIONS, type MealType } from './lib/mealTypes'
import { getPeruToday, getRecurringDueDate } from './lib/recurringExpenses'
import { getRecurringApplicability } from './lib/recurringValidity'
import { getEffectiveRecurringAmount } from './lib/recurringMonthlyAmounts'
import './App.css'
import './styles/ux-v2-tokens.css'
import './styles/ux-v2-shell.css'

type Section = 'inicio' | 'movimientos' | 'planificacion' | 'configuracion'
type PlanningTab = 'presupuestos' | 'obligaciones' | 'ahorro' | 'tarjeta'
type MovementsView = 'activity' | 'statistics'
type IconName = 'home' | 'movement' | 'chart' | 'settings' | 'plus' | 'arrow-up' | 'arrow-down' | 'food' | 'transport' | 'home-small' | 'more' | 'close' | 'calendar' | 'chevron'

function getDisplayName(userMetadata: Record<string, unknown>) {
  const value = userMetadata.display_name ?? userMetadata.first_name ?? userMetadata.given_name ?? userMetadata.full_name ?? userMetadata.name
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function getInitials(displayName: string | null) {
  if (!displayName) return 'DL'
  return displayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
}

function formatCompactMonth(monthValue: string) {
  const [year, month] = monthValue.split('-').map(Number)
  const labels = ['Ene.', 'Feb.', 'Mar.', 'Abr.', 'May.', 'Jun.', 'Jul.', 'Ago.', 'Sep.', 'Oct.', 'Nov.', 'Dic.']
  return `${labels[month - 1] ?? ''} ${year}`
}

const mobileNavItems: { id: Section; label: string; icon: IconName }[] = [
  { id: 'inicio', label: 'Inicio', icon: 'home' },
  { id: 'movimientos', label: 'Movimientos', icon: 'movement' },
  { id: 'planificacion', label: 'Plan', icon: 'calendar' },
]

const navItems: { id: Section; label: string; icon: IconName }[] = [
  { id: 'inicio', label: 'Inicio', icon: 'home' },
  { id: 'movimientos', label: 'Movimientos', icon: 'movement' },
  { id: 'planificacion', label: 'Planificación', icon: 'chart' },
  { id: 'configuracion', label: 'Configuración', icon: 'settings' },
]

function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  const paths: Record<IconName, React.ReactNode> = {
    home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z" /><path d="M9 21v-7h6v7" /></>,
    movement: <><path d="M7 7h13l-3-3" /><path d="m20 7-3 3" /><path d="M17 17H4l3 3" /><path d="m4 17 3-3" /></>,
    chart: <><path d="M4 19V5" /><path d="M4 19h16" /><path d="m7 15 4-4 3 2 5-6" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.8 1.8 0 0 0 .36 2l.06.06-2.1 2.1-.06-.06a1.8 1.8 0 0 0-2-.36 1.8 1.8 0 0 0-1.1 1.65v.09h-3v-.09A1.8 1.8 0 0 0 10.45 18.7a1.8 1.8 0 0 0-2 .36l-.06.06-2.1-2.1.06-.06a1.8 1.8 0 0 0 .36-2 1.8 1.8 0 0 0-1.65-1.1h-.09v-3h.09A1.8 1.8 0 0 0 6.7 9.75a1.8 1.8 0 0 0-.36-2l-.06-.06 2.1-2.1.06.06a1.8 1.8 0 0 0 2 .36 1.8 1.8 0 0 0 1.1-1.65v-.09h3v.09a1.8 1.8 0 0 0 1.1 1.65 1.8 1.8 0 0 0 2-.36l.06-.06 2.1 2.1-.06.06a1.8 1.8 0 0 0-.36 2 1.8 1.8 0 0 0 1.65 1.1h.09v3h-.09A1.8 1.8 0 0 0 19.4 15Z" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    'arrow-up': <><path d="M12 19V5" /><path d="m6 11 6-6 6 6" /></>,
    'arrow-down': <><path d="M12 5v14" /><path d="m18 13-6 6-6-6" /></>,
    food: <><path d="M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10" /><path d="M17 3v18M17 3c3 2 3 7 0 9" /></>,
    transport: <><path d="M5 16 7 8h10l2 8" /><path d="M3 16h18v4H3z" /><circle cx="7" cy="20" r="1" /><circle cx="17" cy="20" r="1" /></>,
    'home-small': <><path d="m4 11 8-7 8 7v9H4Z" /><path d="M9 20v-5h6v5" /></>,
    more: <><circle cx="5" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="19" cy="12" r="1" fill="currentColor" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
    chevron: <path d="m8 10 4 4 4-4" />,
  }
  return <svg {...common} aria-hidden="true">{paths[name]}</svg>
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured)
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)

  useEffect(() => {
    const goOnline = () => setIsOnline(true)
    const goOffline = () => setIsOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])

  useEffect(() => {
    if (!supabase) return

    let active = true
    void supabase.auth.getSession().then(({ data }) => {
      if (active) {
        setSession(data.session)
        setAuthLoading(false)
      }
    })

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession)
        setAuthLoading(false)
      }
    })

    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [])

  if (!isOnline) return <main className="auth-page"><section className="offline-card"><span aria-hidden="true">⌁</span><h1>Sin conexión</h1><p>Conéctate a internet para consultar datos financieros actualizados.</p></section></main>
  if (authLoading && isSupabaseConfigured) return <main className="auth-page"><p className="auth-loading">Cargando Dinero Libre…</p></main>
  if (!session) return <AuthScreen />
  return <><Dashboard key={session.user.id} userId={session.user.id} userEmail={session.user.email ?? ''} userDisplayName={getDisplayName(session.user.user_metadata)} onUserUpdated={(user) => setSession((current) => current ? { ...current, user } : current)} /><PwaUpdateNotice /></>
}

function Dashboard({ userId, userEmail, userDisplayName, onUserUpdated }: { userId: string; userEmail: string; userDisplayName: string | null; onUserUpdated: (user: Session['user']) => void }) {
  const [section, setSection] = useState<Section>('inicio')
  const [planningTab, setPlanningTab] = useState<PlanningTab>('presupuestos')
  const [formOpen, setFormOpen] = useState(false)
  const [formType, setFormType] = useState<TransactionType>('expense')
  const [quickMenuOpen, setQuickMenuOpen] = useState(false)
  const [quickObligationOpen, setQuickObligationOpen] = useState(false)
  const [quickPayExpense, setQuickPayExpense] = useState<RecurringExpense | null>(null)
  const [transactionNotice, setTransactionNotice] = useState<string | null>(null)
  const [selectedMonth, setSelectedMonth] = useState(getLocalMonthValue)
  const spaces = useSpaces(userId)
  const transactions = useTransactions(spaces.selectedSpace?.id ?? null, selectedMonth)
  const budget = useBudget(spaces.selectedSpace?.id ?? null, selectedMonth)
  const categoryBudgets = useCategoryBudgets(spaces.selectedSpace?.id ?? null, selectedMonth)
  const recurringExpenses = useRecurringExpenses(spaces.selectedSpace?.id ?? null, selectedMonth)
  const monthlySavings = useMonthlySavings(spaces.selectedSpace?.id ?? null, selectedMonth)
  const accumulatedBalance = useAccumulatedBalance(spaces.selectedSpace?.id ?? null, selectedMonth)
  const creditCard = useCreditCard(spaces.selectedSpace?.id ?? null)
  const deferredPurchases = useDeferredPurchases(spaces.selectedSpace?.id ?? null)
  const movements = useMemo(() => mergeMovements(
    transactions.transactions,
    creditCard.enabled ? creditCard.entries : [],
    transactions.categories,
    spaces.selectedSpace?.id ?? null,
    deferredPurchases.purchases,
    deferredPurchases.payments.map((payment) => payment.transaction_id),
  ), [creditCard.enabled, creditCard.entries, deferredPurchases.purchases, deferredPurchases.payments, spaces.selectedSpace?.id, transactions.categories, transactions.transactions])
  const monthlySummary = useMemo(() => summarizeMonth(movements, selectedMonth), [movements, selectedMonth])
  const cardPaidExpenseIds = useMemo(() => {
    if (!creditCard.enabled) return []
    const [year, month] = selectedMonth.split('-').map(Number)
    return [...getCreditCardPaidRecurringExpenseIds(creditCard.links, year, month)]
  }, [creditCard.enabled, creditCard.links, selectedMonth])
  const freeMoney = useFreeMoney(
    monthlySummary,
    recurringExpenses.expenses,
    recurringExpenses.payments,
    monthlySavings.saving?.amount ?? null,
    selectedMonth,
    [transactions, recurringExpenses, monthlySavings, ...(creditCard.enabled ? [creditCard] : []), ...(deferredPurchases.enabled ? [deferredPurchases] : [])],
    recurringExpenses.validityEnabled,
    cardPaidExpenseIds,
  )
  const deferredDebtCents = useMemo(() => deferredPurchases.enabled
    ? totalDeferredDebtCents(deferredPurchases.purchases, deferredPurchases.payments, getMonthBounds(selectedMonth).end)
    : 0n, [deferredPurchases.enabled, deferredPurchases.purchases, deferredPurchases.payments, selectedMonth])
  const creditCardDebtCents = useMemo(() => creditCard.enabled && creditCard.card
    ? calculateCreditCardPosition(creditCard.entries, getMonthBounds(selectedMonth).end).pendingDebtCents
    : 0n, [creditCard.card, creditCard.enabled, creditCard.entries, selectedMonth])
  const creditCardPayments = useMemo(() => creditCard.enabled
    ? getCreditCardRecurringPaymentDetails(creditCard.entries, creditCard.links)
    : [], [creditCard.enabled, creditCard.entries, creditCard.links])
  const movementsLoading = transactions.isLoading || (creditCard.enabled && creditCard.isLoading) || (deferredPurchases.enabled && deferredPurchases.isLoading)
  const creditCardError = creditCard.enabled ? creditCard.error : null
  const movementsError = transactions.error ?? (deferredPurchases.enabled ? deferredPurchases.error : null)

  const closeForm = () => setFormOpen(false)
  const openMovement = (type: TransactionType) => {
    setQuickMenuOpen(false)
    setFormType(type)
    if (!spaces.selectedSpace) {
      setTransactionNotice('Selecciona un espacio antes de registrar un movimiento.')
      return
    }
    setFormOpen(true)
  }
  const openForm = () => openMovement('expense')
  const saveTransaction = async (input: TransactionInput) => {
    const error = await transactions.createTransaction(input)
    if (error) return error
    budget.refresh()
    accumulatedBalance.refresh()
    setTransactionNotice('Movimiento guardado correctamente.')
    return null
  }
  const saveDeferredPurchase = async (input: Parameters<typeof deferredPurchases.createPurchase>[0]) => {
    const error = await deferredPurchases.createPurchase(input)
    if (error) return error
    setTransactionNotice('Compra registrada como gasto pendiente de pago.')
    return null
  }
  const saveCreditCardConsumption = async (input: Omit<CreditCardConsumptionInput, 'recurring_expense_id'>) => {
    const error = await creditCard.recordConsumptions([input])
    if (error) return error
    setTransactionNotice('Gasto con tarjeta registrado. Se sumó a la deuda TC sin salida inmediata de efectivo.')
    return null
  }
  const refreshMovements = () => {
    transactions.refresh()
    if (creditCard.enabled) creditCard.refresh()
    if (deferredPurchases.enabled) void deferredPurchases.refresh()
  }
  const updateTransaction = async (id: string, values: Parameters<typeof transactions.updateTransaction>[1]) => {
    const error = await transactions.updateTransaction(id, values)
    if (!error) { budget.refresh(); accumulatedBalance.refresh() }
    return error
  }
  const deleteTransaction = async (id: string) => {
    const error = await transactions.deleteTransaction(id)
    if (!error) { budget.refresh(); accumulatedBalance.refresh() }
    return error
  }
  const signOut = async () => {
    clearSpacesSelection(userId)
    if (supabase) await supabase.auth.signOut()
  }
  const refreshAfterCreditCard = async () => {
    const [transactionsSynced, recurringSynced, accumulatedSynced, cardSynced] = await Promise.all([
      transactions.reload(),
      recurringExpenses.reload(),
      accumulatedBalance.reload(),
      creditCard.enabled ? creditCard.reload() : Promise.resolve(true),
    ])
    return transactionsSynced && recurringSynced && accumulatedSynced && cardSynced
  }
  const refreshAfterRecurringPayments = async () => {
    const [transactionsSynced, recurringSynced, accumulatedSynced, cardSynced] = await Promise.all([
      transactions.reload(),
      recurringExpenses.reload(),
      accumulatedBalance.reload(),
      creditCard.enabled ? creditCard.reload() : Promise.resolve(true),
    ])
    return transactionsSynced && recurringSynced && accumulatedSynced && cardSynced
  }
  const navigate = (nextSection: Section) => {
    setQuickMenuOpen(false)
    setQuickPayExpense(null)
    setSection(nextSection)
    if (nextSection === 'inicio') {
      if (deferredPurchases.enabled) void deferredPurchases.refresh()
      transactions.refresh()
      recurringExpenses.refresh()
      monthlySavings.refresh()
      accumulatedBalance.refresh()
      if (creditCard.enabled) creditCard.refresh()
    }
  }
  // Guardamos una copia de la obligación mientras recargan los hooks.
  // El modal no debe desaparecer durante la sincronización posterior al pago.
  const selectedQuickPaymentExpense = quickPayExpense
  const quickPaymentAlreadyPaid = quickPayExpense !== null && (
    recurringExpenses.payments.some((payment) => payment.recurring_expense_id === quickPayExpense.id)
    || cardPaidExpenseIds.includes(quickPayExpense.id)
  )
  const openCreditCard = () => {
    setPlanningTab('tarjeta')
    navigate('planificacion')
  }

  return (
    <div className="app-shell ux-v2">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">D</span><span>dinero<span>libre</span></span></div>
        <nav className="side-nav" aria-label="Principal">{navItems.map((item) => <NavButton key={item.id} item={item} active={section === item.id} onClick={() => navigate(item.id)} />)}</nav>
        <div className="profile"><span className="avatar">{getInitials(userDisplayName)}</span><div><strong>{userDisplayName ?? 'Tu perfil'}</strong><small>{spaces.selectedSpace?.name ?? 'Sin espacio seleccionado'}</small></div><button className="sign-out" onClick={signOut}>Salir</button></div>
      </aside>

      <main className="main-content">
        {section !== 'inicio' && section !== 'configuracion' && <div className="ux-mobile-topbar"><span>Dinero Libre</span><button type="button" className="ux-avatar" onClick={() => navigate('configuracion')} aria-label="Abrir perfil y espacios">{getInitials(userDisplayName)}</button></div>}
        {section === 'configuracion' && <button type="button" className="ux-back" onClick={() => navigate('inicio')}>‹ Volver al inicio</button>}
        {section === 'inicio' ? <Home
          userFirstName={userDisplayName?.split(/\s+/)[0] ?? null}
          spaces={spaces}
          transactions={transactions}
          budget={budget}
          recurringExpenses={recurringExpenses}
          paidRecurringCardIds={cardPaidExpenseIds}
          summary={monthlySummary}
          freeMoney={freeMoney}
          accumulated={accumulatedBalance}
          userId={userId}
          month={selectedMonth}
          onMonthChange={setSelectedMonth}
          notice={transactionNotice}
          onUpdate={updateTransaction}
          onDelete={deleteTransaction}
          onOpenForm={openForm}
          onOpenSettings={() => navigate('configuracion')}
          userInitials={getInitials(userDisplayName)}
          onOpenPlanning={() => navigate('planificacion')}
          onOpenObligations={() => { setPlanningTab('obligaciones'); navigate('planificacion') }}
          onQuickPay={(expenseId) => setQuickPayExpense(recurringExpenses.expenses.find((expense) => expense.id === expenseId) ?? null)}
          onOpenMovements={() => navigate('movimientos')}
          onRetryFinancialData={() => { transactions.refresh(); recurringExpenses.refresh(); monthlySavings.refresh(); accumulatedBalance.refresh(); if (creditCard.enabled) creditCard.refresh() }}
          movements={movements}
          movementsLoading={movementsLoading}
          movementsError={movementsError}
          onRetryMovements={refreshMovements}
          creditCardError={creditCardError}
          onRetryCreditCard={creditCard.refresh}
          creditCardEnabled={creditCard.enabled}
          creditCardDebtCents={creditCardDebtCents}
          deferredDebtCents={deferredDebtCents}
          deferredLoading={deferredPurchases.enabled && deferredPurchases.isLoading}
          onOpenCreditCard={openCreditCard}
        /> : section === 'movimientos' ? <MovementsSection
          movements={movements}
          categories={transactions.categories}
          movementsLoading={movementsLoading}
          movementsError={movementsError}
          onRetryMovements={refreshMovements}
          creditCardError={creditCardError}
          onRetryCreditCard={creditCard.refresh}
          spaceId={spaces.selectedSpace?.id ?? null}
          userId={userId}
          month={selectedMonth}
          onMonthChange={setSelectedMonth}
          notice={transactionNotice}
          onUpdate={updateTransaction}
          onDelete={deleteTransaction}
          onOpenForm={openForm}
        /> : section === 'planificacion' ? <PlanningSection
          transactions={transactions}
          movements={movements}
          budget={budget}
          categoryBudgets={categoryBudgets}
          recurringExpenses={recurringExpenses}
          monthlySavings={monthlySavings}
          creditCard={creditCard}
          deferredPurchases={deferredPurchases}
          creditCardPayments={creditCardPayments}
          month={selectedMonth}
          spaceName={spaces.selectedSpace?.name ?? null}
          spaceId={spaces.selectedSpace?.id ?? null}
          currentUserId={userId}
          activeTab={planningTab}
          onTabChange={setPlanningTab}
          onMonthChange={setSelectedMonth}
          onPaymentsRecorded={refreshAfterRecurringPayments}
          onCreditCardChanged={refreshAfterCreditCard}
          onQuickAddObligation={() => setQuickObligationOpen(true)}
          onQuickPayObligation={(expenseId) => setQuickPayExpense(recurringExpenses.expenses.find((expense) => expense.id === expenseId) ?? null)}
        /> : section === 'configuracion' ? <SpacesPanel userId={userId} userEmail={userEmail} displayName={userDisplayName} spaces={spaces.spaces} selectedSpace={spaces.selectedSpace} isLoading={spaces.isLoading} error={spaces.error} onRetry={spaces.retry} onSelectSpace={spaces.selectSpace} onUserUpdated={onUserUpdated} onSignOut={signOut} /> : <EmptySection section={section} onOpenForm={openForm} onSignOut={signOut} />}
      </main>

      <nav className="bottom-nav" aria-label="Navegación móvil">
        {mobileNavItems.map((item) => <NavButton key={item.id} item={item} active={section === item.id} onClick={() => navigate(item.id)} />)}
      </nav>
      {!formOpen && !quickObligationOpen && !quickPayExpense && section !== 'configuracion' && <button type="button" className="floating-add" onClick={() => setQuickMenuOpen(true)} aria-label="Abrir registro rápido" aria-haspopup="dialog"><Icon name="plus" size={25} /></button>}
      {quickMenuOpen && <QuickActionMenu
        onClose={() => setQuickMenuOpen(false)}
        onExpense={() => openMovement('expense')}
        onIncome={() => openMovement('income')}
      />}
      {selectedQuickPaymentExpense && spaces.selectedSpace && <QuickRecurringPayment
        key={`${spaces.selectedSpace.id}:${selectedMonth}:${selectedQuickPaymentExpense.id}`}
        obligation={selectedQuickPaymentExpense}
        month={selectedMonth}
        spaceName={spaces.selectedSpace.name}
        categories={transactions.categories}
        isAlreadyPaid={quickPaymentAlreadyPaid}
        validityEnabled={recurringExpenses.validityEnabled}
        creditCardEnabled={creditCard.enabled}
        onClose={() => setQuickPayExpense(null)}
        onFullOptions={() => { setQuickPayExpense(null); setPlanningTab('obligaciones'); navigate('planificacion') }}
        onCheckCardPaid={creditCard.checkCardPaidExpenses}
        onRecordPayments={recurringExpenses.recordPayments}
        onPaymentsRecorded={refreshAfterRecurringPayments}
      />}
      {quickObligationOpen && <QuickObligationForm
        spaceName={spaces.selectedSpace?.name ?? null}
        selectedMonth={selectedMonth}
        validityEnabled={recurringExpenses.validityEnabled}
        endMonthEnabled={recurringExpenses.endMonthEnabled}
        existingExpenses={recurringExpenses.expenses}
        onClose={() => setQuickObligationOpen(false)}
        onSave={recurringExpenses.createExpense}
      />}
      {formOpen && spaces.selectedSpace && <MovementForm
        initialType={formType}
        spaceName={spaces.selectedSpace.name}
        categories={transactions.categories}
        recentTransactions={transactions.transactions}
        creditCardEnabled={creditCard.enabled}
        creditCardName={creditCard.card?.name ?? null}
        hasCreditCard={Boolean(creditCard.card)}
        creditCardLoading={creditCard.enabled && creditCard.isLoading}
        creditCardError={creditCardError}
        onClose={closeForm}
        onSubmit={saveTransaction}
        deferredEnabled={deferredPurchases.enabled}
        onSubmitDeferred={saveDeferredPurchase}
        onSubmitCard={saveCreditCardConsumption}
      />}
    </div>
  )
}


function QuickActionMenu({ onClose, onExpense, onIncome }: { onClose: () => void; onExpense: () => void; onIncome: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])
  const actions = [
    { emoji: '🛒', title: 'Gasto', help: 'Una compra o pago del día', onClick: onExpense },
    { emoji: '💸', title: 'Ingreso', help: 'Dinero que recibiste', onClick: onIncome },
  ]
  return (
    <div className="ux-quick-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="ux-quick-sheet" role="dialog" aria-modal="true" aria-labelledby="ux-quick-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="ux-sheet-handle" aria-hidden="true" />
        <div className="ux-quick-heading"><h2 id="ux-quick-title">¿Qué quieres registrar?</h2><button type="button" onClick={onClose} aria-label="Cerrar registro rápido">×</button></div>
        <div className="ux-quick-actions">
          {actions.map((action) => <button type="button" key={action.title} onClick={action.onClick} className="ux-quick-action"><span className="ux-quick-emoji" aria-hidden="true">{action.emoji}</span><span><strong>{action.title}</strong><small>{action.help}</small></span><span aria-hidden="true">›</span></button>)}
        </div>
      </section>
    </div>
  )
}

function QuickObligationForm({ spaceName, selectedMonth, validityEnabled, endMonthEnabled, existingExpenses, onClose, onSave }: {
  spaceName: string | null
  selectedMonth: string
  validityEnabled: boolean
  endMonthEnabled: boolean
  existingExpenses: RecurringExpense[]
  onClose: () => void
  onSave: ReturnType<typeof useRecurringExpenses>['createExpense']
}) {
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDay, setDueDay] = useState('15')
  const [variable, setVariable] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [oneMonthOnly, setOneMonthOnly] = useState(false)
  const [startMonth, setStartMonth] = useState(selectedMonth)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const submission = useRef(false)
  const normalizeName = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase()
  const possibleDuplicate = name.trim()
    ? existingExpenses.find((expense) => normalizeName(expense.name) === normalizeName(name))
    : null
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !submission.current) onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submission.current) return
    const numericAmount = parsePositiveAmount(amount)
    const day = Number(dueDay)
    if (!spaceName) { setError('Selecciona un espacio antes de registrar una obligación.'); return }
    if (!name.trim()) { setError('Escribe qué necesitas pagar.'); return }
    if (numericAmount === null) { setError('Ingresa un importe válido mayor que cero.'); return }
    if (!Number.isInteger(day) || day < 1 || day > 31) { setError('Selecciona un día de vencimiento entre 1 y 31.'); return }
    if (validityEnabled && !/^\d{4}-\d{2}$/.test(startMonth)) { setError('Selecciona un mes de inicio válido.'); return }
    submission.current = true
    setSaving(true)
    setError(null)
    try {
      const result = await onSave({
        name: name.trim(),
        planned_amount: numericAmount,
        due_day: day,
        is_active: true,
        amount_mode: variable ? 'variable' : 'fixed',
        starts_on: validityEnabled ? `${startMonth}-01` : null,
        ends_on: endMonthEnabled && oneMonthOnly ? `${startMonth}-01` : null,
      })
      if (result) setError(result)
      else onClose()
    } catch {
      setError('No pudimos guardar la obligación. Inténtalo de nuevo.')
    } finally {
      submission.current = false
      setSaving(false)
    }
  }
  return (
    <div className="ux-quick-backdrop" role="presentation" onMouseDown={() => { if (!saving) onClose() }}>
      <section className="ux-quick-sheet ux-obligation-sheet" role="dialog" aria-modal="true" aria-labelledby="ux-obligation-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="ux-sheet-handle" aria-hidden="true" />
        <div className="ux-quick-heading"><h2 id="ux-obligation-title">Nueva obligación</h2><button type="button" onClick={onClose} disabled={saving} aria-label="Cerrar">×</button></div>
        <p className="ux-obligation-subtitle">Registra una vez, recuérdalo cada mes.</p>
        <form onSubmit={(event) => void submit(event)} className="ux-obligation-fields">
          <label>¿Qué debes pagar?<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. Internet, alquiler, luz" maxLength={120} disabled={saving} required /></label>
          {possibleDuplicate && <p className="ux-duplicate-note" role="status">Ya existe una obligación llamada «{possibleDuplicate.name}» en este espacio ({possibleDuplicate.is_active ? 'en uso' : 'archivada'}). Puedes reutilizarla o continuar si realmente necesitas otra.</p>}
          <div className="ux-obligation-two"><label>¿Cuánto?<span className="ux-currency-field"><span>S/</span><input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" disabled={saving} required /></span></label><label>Día de pago<input type="number" min="1" max="31" value={dueDay} onChange={(event) => setDueDay(event.target.value)} disabled={saving} required /></label></div>
          {endMonthEnabled && <div className="ux-repeat-options" role="group" aria-label="Frecuencia"><button type="button" className={!oneMonthOnly ? 'active' : ''} aria-pressed={!oneMonthOnly} disabled={saving} onClick={() => setOneMonthOnly(false)}>Cada mes</button><button type="button" className={oneMonthOnly ? 'active' : ''} aria-pressed={oneMonthOnly} disabled={saving} onClick={() => setOneMonthOnly(true)}>Solo este mes</button></div>}
          <button type="button" className="ux-advanced-toggle" aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)}>Más opciones <span aria-hidden="true">{advanced ? '⌃' : '⌄'}</span></button>
          {advanced && <div className="ux-obligation-advanced"><label className="ux-advanced-check"><input type="checkbox" checked={variable} onChange={(event) => setVariable(event.target.checked)} disabled={saving} /><span><strong>El importe cambia cada mes</strong><small>Ideal para recibos de luz y agua</small></span></label>{validityEnabled && <label>Empieza en el mes<input type="month" value={startMonth} onChange={(event) => setStartMonth(event.target.value)} disabled={saving} required /></label>}</div>}
          <p className="ux-obligation-footnote">Crear la obligación no registra un gasto. Se contabilizará cuando confirmes el pago.</p>
          {error && <p className="ux-quick-error" role="alert">{error}</p>}
          <button className="ux-quick-save" disabled={saving || !spaceName} type="submit">{saving ? 'Guardando…' : 'Agregar obligación'}</button>
        </form>
      </section>
    </div>
  )
}

function NavButton({ item, active, onClick }: { item: { id: Section; label: string; icon: IconName }; active: boolean; onClick: () => void }) {
  return <button className={`nav-button ${active ? 'active' : ''}`} onClick={onClick}><Icon name={item.icon} /><span>{item.label}</span></button>
}

function Home({ userFirstName, spaces, transactions, budget, recurringExpenses, paidRecurringCardIds, summary, freeMoney, accumulated, userId, month, onMonthChange, notice, onUpdate, onDelete, onOpenForm, onOpenSettings, userInitials, onOpenPlanning, onOpenObligations, onQuickPay, onOpenMovements, onRetryFinancialData, movements, movementsLoading, movementsError, onRetryMovements, creditCardError, onRetryCreditCard, creditCardEnabled, creditCardDebtCents, deferredDebtCents, deferredLoading, onOpenCreditCard }: { userFirstName: string | null; spaces: ReturnType<typeof useSpaces>; transactions: ReturnType<typeof useTransactions>; budget: ReturnType<typeof useBudget>; recurringExpenses: ReturnType<typeof useRecurringExpenses>; paidRecurringCardIds: string[]; summary: ReturnType<typeof summarizeMonth>; freeMoney: ReturnType<typeof useFreeMoney>; accumulated: ReturnType<typeof useAccumulatedBalance>; userId: string; month: string; onMonthChange: (month: string) => void; notice: string | null; onUpdate: ReturnType<typeof useTransactions>['updateTransaction']; onDelete: ReturnType<typeof useTransactions>['deleteTransaction']; onOpenForm: () => void; onOpenSettings: () => void; userInitials: string; onOpenPlanning: () => void; onOpenObligations: () => void; onQuickPay: (expenseId: string) => void; onOpenMovements: () => void; onRetryFinancialData: () => void; movements: MovementItem[]; movementsLoading: boolean; movementsError: string | null; onRetryMovements: () => void; creditCardError: string | null; onRetryCreditCard: () => void; creditCardEnabled: boolean; creditCardDebtCents: bigint; deferredDebtCents: bigint; deferredLoading: boolean; onOpenCreditCard: () => void }) {
  const budgetProgress = budget.budget ? calculateBudgetProgress(budget.budget.amount, summary.expenseCents) : null
  const [year, monthNumber] = month.split('-').map(Number)
  const paidIds = new Set([
    ...recurringExpenses.payments.filter((p) => p.year === year && p.month === monthNumber).map((p) => p.recurring_expense_id),
    ...paidRecurringCardIds,
  ])
  const pending = recurringExpenses.expenses
    .filter((obligation) => obligation.is_active && !paidIds.has(obligation.id) && (!recurringExpenses.validityEnabled || !['not_started', 'ended'].includes(getRecurringApplicability(obligation.starts_on, month, obligation.ends_on))))
    .map((obligation) => ({ ...obligation, due: getRecurringDueDate(year, monthNumber, obligation.due_day) }))
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, 3)
  const todayInPeru = getPeruToday()
  const categoryNames = new Map(transactions.categories.map((category) => [category.id, category.name]))
  const categoryTotals = new Map<string, bigint>()
  for (const movement of movements) {
    if (movement.transaction_type !== 'expense' || !movement.occurred_on.startsWith(month)) continue
    categoryTotals.set(movement.category_id, (categoryTotals.get(movement.category_id) ?? 0n) + toCents(movement.amount))
  }
  const topCategories = [...categoryTotals.entries()]
    .filter(([, amount]) => amount > 0n)
    .sort((left, right) => left[1] === right[1] ? 0 : left[1] > right[1] ? -1 : 1)
    .slice(0, 3)
  return <>
    <header className="page-header"><div><p className="eyebrow">RESUMEN FINANCIERO</p><h1>{userFirstName ? `Hola, ${userFirstName}` : '¡Hola'} <span>👋</span></h1></div><div className="header-selectors"><MonthSelector month={month} onChange={onMonthChange} /><SpaceSelector spaces={spaces} /><button type="button" className="ux-avatar ux-home-avatar" onClick={onOpenSettings} aria-label="Abrir perfil y espacios">{userInitials}</button></div></header>
    <AccumulatedBalancePanel accumulated={accumulated} freeMoney={freeMoney} summary={summary} month={month} currentUserId={userId} onOpenMovement={onOpenForm} onRetry={onRetryFinancialData} creditCardEnabled={creditCardEnabled} creditCardDebtCents={creditCardDebtCents} deferredDebtCents={deferredDebtCents} deferredLoading={deferredLoading} onOpenCreditCard={onOpenCreditCard} />
    <section className="ux-upcoming" aria-labelledby="ux-upcoming-title">
      <div className="home-section-heading"><h2 id="ux-upcoming-title">Próximos pagos</h2><button type="button" className="text-button" onClick={onOpenObligations}>Ver todos</button></div>
      {recurringExpenses.isLoading ? <p className="ux-upcoming-state">Cargando obligaciones…</p> : recurringExpenses.error ? <p className="ux-upcoming-state" role="alert">No se pudieron consultar los pagos pendientes.</p> : pending.length === 0 ? <p className="ux-upcoming-state">No tienes obligaciones pendientes para este mes.</p> :
        <div className="ux-upcoming-list">{pending.map((obligation) => <button key={obligation.id} type="button" className="ux-upcoming-item" onClick={() => onQuickPay(obligation.id)}>
          <span className="ux-upcoming-symbol" aria-hidden="true">📅</span>
          <span className="ux-upcoming-text"><strong>{obligation.name}</strong><small>{obligation.due < todayInPeru ? 'Venció' : 'Vence'} {new Date(`${obligation.due}T12:00:00`).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}</small></span>
          <strong className="ux-upcoming-money">{formatPen(toCents(getEffectiveRecurringAmount(obligation)))}</strong>
          <span className="ux-upcoming-arrow" aria-hidden="true">›</span>
        </button>)}</div>}
    </section>
    <section className="ux-category-summary" aria-labelledby="ux-category-title">
      <div className="home-section-heading"><h2 id="ux-category-title">¿En qué gastaste?</h2><button type="button" className="text-button" onClick={onOpenMovements}>Ver movimientos</button></div>
      {movementsLoading ? <p className="ux-upcoming-state">Cargando gastos…</p> : movementsError || creditCardError ? <p className="ux-upcoming-state">No pudimos mostrar los gastos por categoría.</p> : topCategories.length === 0 ? <p className="ux-upcoming-state">Cuando registres gastos, verás aquí en qué usaste tu dinero.</p> :
        <div className="ux-category-card">
          <div className="ux-category-total"><span>Total gastado</span><strong>{formatPen(summary.expenseCents)}</strong></div>
          {topCategories.map(([id, amount], index) => {
            const percentage = summary.expenseCents > 0n ? Number(amount * 100n / summary.expenseCents) : 0
            const isOnlyCategory = categoryTotals.size === 1 && amount === summary.expenseCents
            return <div className="ux-category-row" key={id}>
              <div className="ux-category-line"><strong>{categoryNames.get(id) ?? 'Otros'}</strong><b>{formatPen(amount)}</b></div>
              {isOnlyCategory
                ? <small className="ux-category-context">Todo tu gasto registrado este mes</small>
                : <div className="ux-category-track" role="img" aria-label={`Parte del gasto del mes correspondiente a ${categoryNames.get(id) ?? 'Otros'}`}><span style={{ width: `${Math.min(100, Math.max(0, percentage))}%` }} className={`ux-category-color-${index}`} /></div>}
            </div>
          })}
        </div>}
    </section>
    <details className="ux-home-plan-details">
      <summary>Ver resumen de planificación</summary>
      <div className="ux-home-plan-details-body">
        <div><span>Presupuesto restante</span><b>{budget.isLoading || movementsLoading ? 'Cargando…' : budget.error || creditCardError ? 'No disponible' : !budgetProgress ? 'Sin configurar' : budgetProgress.remainingCents < 0n ? `${formatPen(budgetProgress.exceededCents)} excedido` : formatPen(budgetProgress.remainingCents)}</b></div>
        <div><span>Obligaciones pendientes</span><b>{freeMoney.result ? formatPen(freeMoney.result.pendingRecurringCents) : '—'}</b></div>
        <div><span>Ahorro reservado</span><b>{freeMoney.result ? formatPen(freeMoney.result.savingsReservedCents) : '—'}</b></div>
        <button type="button" className="text-button" onClick={onOpenPlanning}>Abrir Plan</button>
      </div>
    </details>
    <section className="section-block home-movements"><div className="home-section-heading"><div><p className="eyebrow">ACTIVIDAD DEL MES</p><h2>Movimientos recientes</h2></div><button className="text-button" onClick={onOpenMovements}>Ver todos</button></div>{creditCardError && <p className="transaction-state error" role="alert">{creditCardError} <button onClick={onRetryCreditCard}>Reintentar</button></p>}<TransactionContent movements={movements} categories={transactions.categories} isLoading={movementsLoading} error={movementsError} onRetry={onRetryMovements} userId={userId} month={month} limit={3} editable={false} onUpdate={onUpdate} onDelete={onDelete} />{notice && <p className="transaction-state success" role="status">{notice}</p>}</section>
  </>
}

function PlanningSection({ transactions, movements, budget, categoryBudgets, recurringExpenses, monthlySavings, creditCard, deferredPurchases, creditCardPayments, month, spaceName, spaceId, currentUserId, activeTab, onTabChange, onMonthChange, onPaymentsRecorded, onCreditCardChanged, onQuickAddObligation, onQuickPayObligation }: { transactions: ReturnType<typeof useTransactions>; movements: MovementItem[]; budget: ReturnType<typeof useBudget>; categoryBudgets: ReturnType<typeof useCategoryBudgets>; recurringExpenses: ReturnType<typeof useRecurringExpenses>; monthlySavings: ReturnType<typeof useMonthlySavings>; creditCard: ReturnType<typeof useCreditCard>; deferredPurchases: ReturnType<typeof useDeferredPurchases>; creditCardPayments: ReturnType<typeof getCreditCardRecurringPaymentDetails>; month: string; spaceName: string | null; spaceId: string | null; currentUserId: string; activeTab: PlanningTab; onTabChange: (tab: PlanningTab) => void; onMonthChange: (month: string) => void; onPaymentsRecorded: () => Promise<boolean>; onCreditCardChanged: () => Promise<boolean>; onQuickAddObligation: () => void; onQuickPayObligation: (expenseId: string) => void }) {
  const visibleActiveTab = activeTab === 'tarjeta' && !creditCard.enabled ? 'presupuestos' : activeTab
  const summary = summarizeMonth(movements, month)
  const budgetProgress = budget.budget ? calculateBudgetProgress(budget.budget.amount, summary.expenseCents) : null
  const financialLoading = transactions.isLoading || (creditCard.enabled && creditCard.isLoading) || (deferredPurchases.enabled && deferredPurchases.isLoading)
  const cardError = creditCard.enabled ? creditCard.error : null
  const tabs: Array<{ id: PlanningTab; label: string }> = [
    { id: 'presupuestos', label: 'Presupuestos' },
    { id: 'obligaciones', label: 'Obligaciones' },
    { id: 'ahorro', label: 'Ahorro' },
    ...(creditCard.enabled ? [{ id: 'tarjeta' as const, label: 'Tarjeta' }] : []),
  ]

  return <section className="movements-page planning-page">
    <div className="section-heading planning-heading"><div><p className="eyebrow">PLANIFICACIÓN</p><h1>Planificación mensual</h1></div><MonthSelector month={month} onChange={onMonthChange} /></div>
    <div className="planning-tabs" role="tablist" aria-label="Secciones de planificación">
      {tabs.map((tab) => <button key={tab.id} id={`planning-tab-${tab.id}`} type="button" role="tab" aria-selected={visibleActiveTab === tab.id} aria-controls={`planning-panel-${tab.id}`} className={visibleActiveTab === tab.id ? 'active' : ''} onClick={() => onTabChange(tab.id)}>{tab.label}</button>)}
    </div>

    <div id="planning-panel-presupuestos" className="planning-tab-panel" role="tabpanel" aria-labelledby="planning-tab-presupuestos" hidden={visibleActiveTab !== 'presupuestos'}>
      <div className="planning-panel-heading"><h2>Presupuesto global</h2><p>Límite mensual del espacio, comparado con tus gastos reales.</p></div>
      <BudgetPanel key={`${spaceId ?? ''}:${month}`} compact budgetAmount={budget.budget?.amount ?? null} progress={budgetProgress} isLoading={budget.isLoading || financialLoading} error={budget.error ?? cardError} onRetry={() => { budget.refresh(); if (creditCard.enabled) creditCard.refresh() }} onSave={budget.saveBudget} onDelete={budget.deleteBudget} />
      {categoryBudgets.enabled && <CategoryBudgetsPanel key={`${spaceId ?? ''}:${month}`} budgets={categoryBudgets.budgets} categories={transactions.categories} movements={movements} spaceId={spaceId} month={month} isLoading={categoryBudgets.isLoading || financialLoading} error={categoryBudgets.error ?? cardError} onRetry={() => { categoryBudgets.refresh(); transactions.refresh(); if (creditCard.enabled) creditCard.refresh() }} onSave={categoryBudgets.saveBudget} onDelete={categoryBudgets.deleteBudget} />}
    </div>

    <div id="planning-panel-obligaciones" className="planning-tab-panel" role="tabpanel" aria-labelledby="planning-tab-obligaciones" hidden={visibleActiveTab !== 'obligaciones'}>
      {deferredPurchases.enabled && <DeferredPurchasesPanel key={`${spaceId ?? ''}:${month}`} purchases={deferredPurchases.purchases} payments={deferredPurchases.payments} changes={deferredPurchases.changes} categories={transactions.categories} correctionsEnabled={deferredPurchases.correctionsEnabled} onChangePurchase={deferredPurchases.changePurchase} isLoading={deferredPurchases.isLoading} error={deferredPurchases.error} onRetry={() => { void deferredPurchases.refresh() }} onPay={deferredPurchases.recordPayment} onPaid={() => { void onPaymentsRecorded() }} />}
      <RecurringExpensesPanel onQuickCreate={onQuickAddObligation} onQuickPay={onQuickPayObligation} key={`${spaceId ?? ''}:${month}`} endMonthEnabled={recurringExpenses.endMonthEnabled} isActiveView={visibleActiveTab === 'obligaciones'} validityEnabled={recurringExpenses.validityEnabled} monthlyAmountsEnabled={recurringExpenses.monthlyAmountsEnabled} configurationVersionsEnabled={recurringExpenses.configurationVersionsEnabled} spaceName={spaceName} expenses={recurringExpenses.expenses} payments={recurringExpenses.payments} transactions={transactions.transactions} categories={transactions.categories} month={month} isLoading={recurringExpenses.isLoading || financialLoading} error={recurringExpenses.error ?? cardError} isRecordingPayments={recurringExpenses.isRecordingPayments} creditCardEnabled={creditCard.enabled} hasCreditCard={Boolean(creditCard.card)} creditCardPayments={creditCardPayments} onRetry={() => { recurringExpenses.refresh(); if (creditCard.enabled) creditCard.refresh() }} onCreate={recurringExpenses.createExpense} onUpdate={recurringExpenses.updateExpense} onSaveConfiguration={recurringExpenses.saveConfiguration} onDelete={recurringExpenses.deleteExpense} onSaveMonthlyAmount={recurringExpenses.saveMonthlyAmount} onLink={recurringExpenses.linkPayment} onUnlink={recurringExpenses.unlinkPayment} onRecordPayments={recurringExpenses.recordPayments} onRecordCardPayments={creditCard.recordConsumptions} onCheckCardPaidExpenses={creditCard.checkCardPaidExpenses} onPaymentsRecorded={onPaymentsRecorded} />
    </div>

    <div id="planning-panel-ahorro" className="planning-tab-panel" role="tabpanel" aria-labelledby="planning-tab-ahorro" hidden={visibleActiveTab !== 'ahorro'}>
      <MonthlySavingsPanel key={`${spaceId ?? ''}:${month}`} amount={monthlySavings.saving?.amount ?? null} isLoading={monthlySavings.isLoading} error={monthlySavings.error} onRetry={monthlySavings.refresh} onSave={monthlySavings.saveSaving} onDelete={monthlySavings.deleteSaving} />
    </div>

    {creditCard.enabled && <div id="planning-panel-tarjeta" className="planning-tab-panel" role="tabpanel" aria-labelledby="planning-tab-tarjeta" hidden={visibleActiveTab !== 'tarjeta'}>
      <CreditCardPanel key={spaceId ?? ''} creditCard={creditCard} categories={transactions.categories} recurringExpenses={recurringExpenses.expenses} month={month} currentUserId={currentUserId} onChanged={onCreditCardChanged} />
    </div>}
  </section>
}

function MonthSelector({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  return <label className="month-select"><span className="sr-only">Mes del resumen</span><span className="month-select-compact" aria-hidden="true">{formatCompactMonth(month)}</span><input type="month" value={month} onChange={(event) => onChange(event.target.value)} /></label>
}

function MovementsSection({ movements, categories, movementsLoading, movementsError, onRetryMovements, creditCardError, onRetryCreditCard, spaceId, userId, month, onMonthChange, notice, onUpdate, onDelete, onOpenForm }: { movements: MovementItem[]; categories: Category[]; movementsLoading: boolean; movementsError: string | null; onRetryMovements: () => void; creditCardError: string | null; onRetryCreditCard: () => void; spaceId: string | null; userId: string; month: string; onMonthChange: (month: string) => void; notice: string | null; onUpdate: ReturnType<typeof useTransactions>['updateTransaction']; onDelete: ReturnType<typeof useTransactions>['deleteTransaction']; onOpenForm: () => void }) {
  const [view, setView] = useState<MovementsView>('activity')
  return <section className="movements-page"><div className="section-heading"><div><p className="eyebrow">DATOS REALES DEL ESPACIO</p><h1>Movimientos</h1></div><div className="movements-actions"><MonthSelector month={month} onChange={onMonthChange} /><button className="new-movement compact" onClick={onOpenForm}><Icon name="plus" size={17} /> Registrar</button></div></div><div className="movement-view-tabs" role="tablist" aria-label="Vistas de movimientos"><button id="movements-tab-activity" type="button" role="tab" aria-selected={view === 'activity'} aria-controls="movements-panel-activity" className={view === 'activity' ? 'active' : ''} onClick={() => setView('activity')}>Actividad</button><button id="movements-tab-statistics" type="button" role="tab" aria-selected={view === 'statistics'} aria-controls="movements-panel-statistics" className={view === 'statistics' ? 'active' : ''} onClick={() => setView('statistics')}>Estadísticas</button></div>{creditCardError && <p className="transaction-state error" role="alert">{creditCardError} <button onClick={onRetryCreditCard}>Reintentar</button></p>}{view === 'activity' ? <div id="movements-panel-activity" role="tabpanel" aria-labelledby="movements-tab-activity">{notice && <p className="transaction-state success" role="status">{notice}</p>}<TransactionContent movements={movements} categories={categories} isLoading={movementsLoading} error={movementsError} onRetry={onRetryMovements} userId={userId} month={month} editable onUpdate={onUpdate} onDelete={onDelete} /></div> : <div id="movements-panel-statistics" role="tabpanel" aria-labelledby="movements-tab-statistics"><ExpenseCategoryStats key={`${spaceId ?? ''}:${month}`} movements={movements} categories={categories} isLoading={movementsLoading} error={movementsError} onRetry={onRetryMovements} spaceId={spaceId} month={month} currentUserId={userId} onUpdate={onUpdate} onDelete={onDelete} /></div>}</section>
}

function TransactionContent({ movements, categories, isLoading, error, onRetry, userId, month, limit, editable, onUpdate, onDelete }: { movements: MovementItem[]; categories: Category[]; isLoading: boolean; error: string | null; onRetry: () => void; userId: string; month: string; limit?: number; editable: boolean; onUpdate: ReturnType<typeof useTransactions>['updateTransaction']; onDelete: ReturnType<typeof useTransactions>['deleteTransaction'] }) {
  if (isLoading) return <p className="transaction-state">Cargando movimientos…</p>
  if (error) return <p className="transaction-state error">{error} <button onClick={onRetry}>Reintentar</button></p>
  const periodTransactions = movements.filter((transaction) => transaction.occurred_on.startsWith(month))
  if (periodTransactions.length === 0) return <p className="transaction-state empty">No hay movimientos en {formatCompactMonth(month)}.</p>
  return <TransactionsList transactions={limit ? periodTransactions.slice(0, limit) : periodTransactions} categories={categories} currentUserId={userId} editable={editable} onUpdate={onUpdate} onDelete={onDelete} />
}

function SpaceSelector({ spaces }: { spaces: ReturnType<typeof useSpaces> }) {
  if (spaces.isLoading) return <span className="space-status">Cargando espacio…</span>
  if (spaces.error) return <span className="space-status error">{spaces.error}<button onClick={spaces.retry}>Reintentar</button></span>
  if (spaces.spaces.length === 0) return <span className="space-status">Aún no tienes espacios.</span>

  return <label className="space-select"><span className="sr-only">Espacio financiero</span><select value={spaces.selectedSpaceId ?? ''} onChange={(event) => spaces.selectSpace(event.target.value)}>{spaces.spaces.map((space) => <option value={space.id} key={space.id}>{space.name}{space.kind === 'personal' ? ' · Personal' : ' · Compartido'}</option>)}</select><Icon name="chevron" size={17} /></label>
}

function EmptySection({ section, onOpenForm, onSignOut }: { section: Section; onOpenForm: () => void; onSignOut: () => void }) {
  const content: [string, string] = section === 'movimientos'
    ? ['Movimientos', 'Aquí podrás revisar todos tus ingresos y gastos.']
    : section === 'planificacion'
      ? ['Planificación', 'Estamos preparando tus herramientas de planificación.']
      : ['Configuración', 'Personaliza tu experiencia y tus espacios.']
  return <section className="empty-page"><p className="eyebrow">PRÓXIMAMENTE</p><h1>{content[0]}</h1><div className="empty-illustration"><Icon name={section === 'movimientos' ? 'movement' : section === 'planificacion' ? 'chart' : 'settings'} size={34} /></div><h2>Aún no hay nada por aquí</h2><p>{content[1]}</p>{section === 'movimientos' && <button className="new-movement" onClick={onOpenForm}><Icon name="plus" size={19} /> Registrar movimiento</button>}{section === 'configuracion' && <button className="new-movement" onClick={onSignOut}>Cerrar sesión</button>}</section>
}

function MovementForm({ initialType, spaceName, categories, recentTransactions, creditCardEnabled, creditCardName, hasCreditCard, creditCardLoading, creditCardError, deferredEnabled, onClose, onSubmit, onSubmitDeferred, onSubmitCard }: { initialType: TransactionType; spaceName: string; categories: Category[]; recentTransactions: FinancialTransaction[]; creditCardEnabled: boolean; creditCardName: string | null; hasCreditCard: boolean; creditCardLoading: boolean; creditCardError: string | null; deferredEnabled: boolean; onClose: () => void; onSubmit: (input: TransactionInput) => Promise<string | null>; onSubmitDeferred: (input: Parameters<ReturnType<typeof useDeferredPurchases>['createPurchase']>[0]) => Promise<string | null>; onSubmitCard: (input: Omit<CreditCardConsumptionInput, 'recurring_expense_id'>) => Promise<string | null> }) {
  const [transactionType, setTransactionType] = useState<TransactionType>(initialType)
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'credit_card' | 'deferred'>('cash')
  const [dueOn, setDueOn] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [mealType, setMealType] = useState<MealType | ''>('')
  const [amount, setAmount] = useState('')
  const [today] = useState(getLocalDateValue)
  const [yesterday] = useState(getLocalYesterdayValue)
  const [date, setDate] = useState(today)
  const [description, setDescription] = useState('')
  const [descriptionOpen, setDescriptionOpen] = useState(false)
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID())
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submitRef = useRef(false)
  const availableCategories = categories.filter((category) => category.transaction_type === transactionType)
  const recentCategoryIds = getRecentCategoryIds(recentTransactions, transactionType)
  const recentCategories = recentCategoryIds
    .map((id) => availableCategories.find((category) => category.id === id))
    .filter((category): category is Category => Boolean(category))
  const datePreset = getDatePreset(date, today, yesterday)
  const usingCreditCard = creditCardEnabled && transactionType === 'expense' && paymentMethod === 'credit_card'
  const usingDeferred = deferredEnabled && transactionType === 'expense' && paymentMethod === 'deferred'
  const showMealType = CATEGORY_BUDGETS_ENABLED && transactionType === 'expense' && categoryId === 'alimentacion'

  useEffect(() => {
    document.body.classList.add('movement-dialog-open')
    return () => document.body.classList.remove('movement-dialog-open')
  }, [])

  const selectType = (type: TransactionType) => {
    setTransactionType(type)
    setPaymentMethod('cash')
    setCategoryId('')
    setMealType('')
    setError(null)
  }

  const selectCategory = (nextCategoryId: string) => {
    setCategoryId(nextCategoryId)
    if (nextCategoryId !== 'alimentacion') setMealType('')
    setError(null)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitRef.current || isSaving) return
    const numericAmount = parsePositiveAmount(amount)
    if (numericAmount === null) {
      setError('Ingresa un importe mayor que cero, con máximo dos decimales.')
      return
    }
    if (!categoryId || !availableCategories.some((category) => category.id === categoryId)) {
      setError(`Selecciona una categoría compatible con ${transactionType === 'expense' ? 'gasto' : 'ingreso'}.`)
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('Selecciona una fecha válida para el movimiento.')
      return
    }
    if (usingDeferred && dueOn && dueOn < date) {
      setError('La fecha prevista de pago debe ser igual o posterior a la compra.')
      return
    }
    if (usingCreditCard && !hasCreditCard) {
      setError('Configura tu tarjeta en Planificación → Tarjeta antes de registrar un gasto con TC.')
      return
    }

    submitRef.current = true
    setIsSaving(true)
    setError(null)
    let result: string | null
    try {
      result = usingDeferred
        ? await onSubmitDeferred({
          amount: numericAmount,
          category_id: categoryId,
          description: description.trim() || null,
          occurred_on: date,
          due_on: dueOn || null,
          idempotency_key: idempotencyKey,
        })
        : usingCreditCard
        ? await onSubmitCard({
          amount_cents: toCents(amount.trim().replace(',', '.')).toString(),
          category_id: categoryId,
          description: description.trim() || null,
          meal_type: showMealType && mealType ? mealType : null,
          occurred_on: date,
          idempotency_key: idempotencyKey,
        })
        : await onSubmit({
          transaction_type: transactionType,
          amount: numericAmount,
          category_id: categoryId,
          description: description.trim() || null,
          meal_type: showMealType && mealType ? mealType : null,
          occurred_on: date,
          idempotency_key: idempotencyKey,
        })
    } catch {
      result = 'No pudimos guardar el movimiento. Revisa la conexión e inténtalo nuevamente.'
    } finally {
      submitRef.current = false
      setIsSaving(false)
    }
    if (result) {
      setError(result)
      return
    }
    setIdempotencyKey(crypto.randomUUID())
    onClose()
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={() => { if (!isSaving) onClose() }}>
      <section className="movement-modal compact-movement-modal" role="dialog" aria-modal="true" aria-labelledby="form-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div><p className="eyebrow">NUEVO MOVIMIENTO</p><h2 id="form-title">Registrar movimiento</h2></div>
          <button className="close-button" onClick={onClose} aria-label="Cerrar formulario" disabled={isSaving}><Icon name="close" /></button>
        </header>
        <form className="compact-movement-form" onSubmit={submit}>
          <div className="movement-form-body">
            <div className="selected-space compact-space"><span>Espacio</span><strong>{spaceName}</strong></div>
            <div className={`type-toggle ${transactionType}`}>
              <button type="button" className={transactionType === 'expense' ? 'selected' : ''} onClick={() => selectType('expense')} disabled={isSaving}>Gasto</button>
              <button type="button" className={transactionType === 'income' ? 'selected' : ''} onClick={() => selectType('income')} disabled={isSaving}>Ingreso</button>
            </div>
            <label className="amount-field compact-amount">Importe <div><span>S/</span><input value={amount} onChange={(event) => { setAmount(event.target.value); setError(null) }} inputMode="decimal" placeholder="0.00" autoFocus disabled={isSaving} /></div></label>

            <fieldset className="category-fieldset"><legend>Categoría</legend>
              {recentCategories.length > 0 && <div className="recent-categories" aria-label="Categorías usadas recientemente">{recentCategories.map((category) => <button type="button" className={categoryId === category.id ? 'selected' : ''} key={category.id} onClick={() => selectCategory(category.id)} disabled={isSaving}>{category.name}</button>)}</div>}
              <span className="select-wrap category-select-secondary"><select value={categoryId} onChange={(event) => selectCategory(event.target.value)} disabled={isSaving} required><option value="" disabled>{categories.length === 0 ? 'Cargando categorías…' : 'Ver todas las categorías'}</option>{availableCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select><Icon name="chevron" size={17} /></span>
            </fieldset>

            {(creditCardEnabled || deferredEnabled) && transactionType === 'expense' && (
              <fieldset className="payment-method-fieldset">
                <legend>¿Cómo pagaste?</legend>
                <div className="payment-method-toggle" role="group" aria-label="Medio de pago del gasto">
                  <button type="button" aria-pressed={paymentMethod === 'cash'} className={paymentMethod === 'cash' ? 'selected' : ''} onClick={() => { setPaymentMethod('cash'); setError(null) }} disabled={isSaving}>Con mi dinero</button>
                  {deferredEnabled && <button type="button" aria-pressed={paymentMethod === 'deferred'} className={paymentMethod === 'deferred' ? 'selected' : ''} onClick={() => { setPaymentMethod('deferred'); setError(null) }} disabled={isSaving}>Lo pagaré después</button>}
                  {creditCardEnabled && <button type="button" aria-pressed={paymentMethod === 'credit_card'} className={paymentMethod === 'credit_card' ? 'selected' : ''} onClick={() => { setPaymentMethod('credit_card'); setError(null) }} disabled={isSaving || !hasCreditCard}>Tarjeta de crédito</button>}
                </div>
                {usingDeferred && <small>La compra contará como gasto ahora, pero tu efectivo no disminuirá hasta que hagas un abono.</small>}
                {usingCreditCard && <small>{creditCardName ? `Se registrará en ${creditCardName}. ` : ''}Se sumará a la deuda TC sin salida inmediata de efectivo.</small>}
                {!hasCreditCard && creditCardEnabled && creditCardLoading && <small>Cargando tarjeta de crédito…</small>}
                {!hasCreditCard && creditCardEnabled && !creditCardLoading && creditCardError && <small>{creditCardError}</small>}
                {!hasCreditCard && creditCardEnabled && !creditCardLoading && !creditCardError && <small>Configura tu tarjeta en Planificación → Tarjeta para usarla aquí.</small>}
              </fieldset>
            )}

            {usingDeferred && <label className="amount-field compact-amount">¿Cuándo piensas pagarlo? (opcional)<input type="date" value={dueOn} min={date} onChange={(event) => { setDueOn(event.target.value); setError(null) }} disabled={isSaving}/></label>}
            {showMealType && !usingDeferred && <fieldset className="meal-type-fieldset"><legend>Tipo de alimentación <small>opcional</small></legend><div className="meal-type-toggle"><button type="button" className={mealType === '' ? 'selected' : ''} onClick={() => setMealType('')} disabled={isSaving}>Sin tipo</button>{MEAL_TYPE_OPTIONS.map((option) => <button type="button" className={mealType === option.value ? 'selected' : ''} key={option.value} onClick={() => setMealType(option.value)} disabled={isSaving}>{option.shortLabel}</button>)}</div></fieldset>}

            <fieldset className="date-fieldset"><legend>Fecha</legend><div className="date-presets"><button type="button" className={datePreset === 'today' ? 'selected' : ''} onClick={() => { setDate(today); setError(null) }} disabled={isSaving}>Hoy</button><button type="button" className={datePreset === 'yesterday' ? 'selected' : ''} onClick={() => { setDate(yesterday); setError(null) }} disabled={isSaving}>Ayer</button><button type="button" className={datePreset === 'other' ? 'selected' : ''} onClick={() => setDate('')} disabled={isSaving}>Otra fecha</button></div>{datePreset === 'other' && <span className="input-with-icon other-date"><input type="date" value={date} onChange={(event) => { setDate(event.target.value); setError(null) }} disabled={isSaving} required /><Icon name="calendar" size={17} /></span>}</fieldset>

            <details className="optional-description" open={descriptionOpen} onToggle={(event) => setDescriptionOpen(event.currentTarget.open)}>
              <summary>{description ? 'Descripción' : 'Agregar descripción (opcional)'}</summary>
              <input type="text" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} placeholder={transactionType === 'expense' ? '¿En qué fue este gasto?' : '¿De dónde proviene este ingreso?'} disabled={isSaving} />
            </details>
            {error && <p className="form-error" role="alert">{error}</p>}
          </div>
          <div className="form-actions movement-form-footer"><button type="button" onClick={onClose} disabled={isSaving}>Cancelar</button><button type="submit" disabled={isSaving || availableCategories.length === 0}>{isSaving ? 'Guardando…' : `Guardar ${transactionType === 'expense' ? 'gasto' : 'ingreso'}`}</button></div>
        </form>
      </section>
    </div>
  )
}
export default App
