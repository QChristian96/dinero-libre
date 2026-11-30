import { useState, type FormEvent } from 'react'
import type { CategoryBudget } from '../hooks/useCategoryBudgets'
import type { Category } from '../hooks/useTransactions'
import { calculateCategoryBudgetProgress, getMealTypeBreakdown, sumCategoryExpenseCents } from '../lib/categoryBudgets'
import { formatPen, formatPercent } from '../lib/financialSummary'
import type { MovementItem } from '../lib/movements'

type Props = {
  budgets: CategoryBudget[]
  categories: Category[]
  movements: MovementItem[]
  spaceId: string | null
  month: string
  isLoading: boolean
  error: string | null
  onRetry: () => void
  onSave: (categoryId: string, amount: number) => Promise<string | null>
  onDelete: (categoryId: string) => Promise<string | null>
}

function CategoryBudgetsPanel({ budgets, categories, movements, spaceId, month, isLoading, error, onRetry, onSave, onDelete }: Props) {
  const expenseCategories = categories.filter((category) => category.transaction_type === 'expense')
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const openEditor = (categoryId: string, currentAmount: string | number | null = null) => {
    setEditingCategoryId(categoryId)
    setAmount(currentAmount === null ? '' : String(currentAmount))
    setMessage(null)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingCategoryId || isSaving) return
    setIsSaving(true)
    setMessage(null)
    const result = await onSave(editingCategoryId, Number(amount.trim().replace(',', '.')))
    setIsSaving(false)
    if (result) {
      setMessage(result)
      return
    }
    setEditingCategoryId(null)
    setMessage('Presupuesto guardado.')
  }

  const remove = async (categoryId: string) => {
    if (isSaving || !window.confirm('¿Eliminar el presupuesto de esta categoría para este mes?')) return
    setIsSaving(true)
    setMessage(null)
    const result = await onDelete(categoryId)
    setIsSaving(false)
    setMessage(result ?? 'Presupuesto eliminado.')
  }

  if (isLoading) return <p className="transaction-state">Cargando presupuestos por categoría…</p>
  if (error) return <p className="transaction-state error">{error} <button onClick={onRetry}>Reintentar</button></p>
  if (!spaceId) return <p className="transaction-state">Selecciona un espacio para configurar presupuestos.</p>

  const configuredIds = new Set(budgets.map((budget) => budget.category_id))
  const availableCategories = expenseCategories.filter((category) => !configuredIds.has(category.id))
  const defaultCategoryId = availableCategories.find((category) => category.id === 'alimentacion')?.id ?? availableCategories[0]?.id ?? ''

  return <section className="category-budgets" aria-labelledby="category-budgets-title">
    <div className="category-budget-heading">
      <div><h3 id="category-budgets-title">Por categoría</h3><p>Control informativo; no reduce nuevamente tu disponible.</p></div>
      {availableCategories.length > 0 && <button className="text-button" type="button" onClick={() => openEditor(defaultCategoryId)}>Agregar</button>}
    </div>

    {budgets.length === 0 && !editingCategoryId && <button className="category-budget-empty" type="button" onClick={() => openEditor(defaultCategoryId)} disabled={!defaultCategoryId}>+ Presupuesto de Alimentación</button>}

    <div className="category-budget-list">
      {budgets.map((budget) => {
        const category = expenseCategories.find((item) => item.id === budget.category_id)
        const spentCents = sumCategoryExpenseCents(movements, spaceId, month, budget.category_id)
        const progress = calculateCategoryBudgetProgress(budget.amount, spentCents)
        const width = Math.min(100, Math.max(0, Number(progress.percentageBasisPoints) / 100))
        const exceeded = progress.remainingCents < 0n
        const meals = budget.category_id === 'alimentacion' ? getMealTypeBreakdown(movements, spaceId, month) : null
        return <article className={`category-budget-row${exceeded ? ' exceeded' : ''}`} key={budget.id}>
          <div className="category-budget-main">
            <strong>{category?.name ?? budget.category_id}</strong>
            <span>{formatPen(spentCents)} de {formatPen(progress.budgetCents)}</span>
          </div>
          <div className="category-budget-progress"><i style={{ width: `${width}%` }} /></div>
          <div className="category-budget-foot">
            <span>{formatPercent(progress.percentageBasisPoints)} usado</span>
            <b>{exceeded ? `${formatPen(progress.exceededCents)} de exceso` : `${formatPen(progress.remainingCents)} restante`}</b>
          </div>
          {meals && (meals.homeCents !== 0n || meals.preparedCents !== 0n || meals.unclassifiedCents !== 0n) && <div className="meal-budget-detail">
            {meals.homeCents !== 0n && <span>Casa <b>{formatPen(meals.homeCents)}</b></span>}
            {meals.preparedCents !== 0n && <span>Fuera <b>{formatPen(meals.preparedCents)}</b></span>}
            {meals.unclassifiedCents !== 0n && <span>Sin tipo <b>{formatPen(meals.unclassifiedCents)}</b></span>}
          </div>}
          <div className="category-budget-actions">
            <button type="button" onClick={() => openEditor(budget.category_id, budget.amount)}>Modificar</button>
            <button type="button" className="danger" onClick={() => void remove(budget.category_id)} disabled={isSaving}>Eliminar</button>
          </div>
        </article>
      })}
    </div>

    {editingCategoryId && <form className="category-budget-form" onSubmit={submit}>
      {!configuredIds.has(editingCategoryId) && <label>Categoría<select value={editingCategoryId} onChange={(event) => setEditingCategoryId(event.target.value)} disabled={isSaving}>{availableCategories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label>}
      <label>Presupuesto mensual<div><span>S/</span><input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="800.00" autoFocus disabled={isSaving} /></div></label>
      <footer><button type="button" onClick={() => setEditingCategoryId(null)} disabled={isSaving}>Cancelar</button><button type="submit" disabled={isSaving}>{isSaving ? 'Guardando…' : 'Guardar'}</button></footer>
    </form>}
    {message && <p className="budget-message" role="status">{message}</p>}
  </section>
}

export default CategoryBudgetsPanel
