import { useState } from 'react'
import type { useTransactions } from '../hooks/useTransactions'
import { aggregateExpensesByCategory, filterExpenseTransactions, formatExpensePercentage } from '../lib/expenseAnalytics'
import { formatPen } from '../lib/financialSummary'
import TransactionsList from './TransactionsList'

type ExpenseCategoryStatsProps = {
  transactions: ReturnType<typeof useTransactions>
  spaceId: string | null
  month: string
  currentUserId: string
  onUpdate: ReturnType<typeof useTransactions>['updateTransaction']
  onDelete: ReturnType<typeof useTransactions>['deleteTransaction']
}

function ExpenseCategoryStats({ transactions, spaceId, month, currentUserId, onUpdate, onDelete }: ExpenseCategoryStatsProps) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null)

  if (transactions.isLoading) return <p className="transaction-state">Calculando gastos del mes…</p>
  if (transactions.error) return <p className="transaction-state error">{transactions.error} <button onClick={transactions.refresh}>Reintentar</button></p>
  if (!spaceId) return <p className="transaction-state">Selecciona un espacio para consultar sus gastos.</p>

  const analytics = aggregateExpensesByCategory(transactions.transactions, transactions.categories, spaceId, month)
  const selectedCategory = analytics.categories.find((category) => category.categoryId === selectedCategoryId) ?? null

  if (selectedCategoryId) {
    const categoryTransactions = filterExpenseTransactions(transactions.transactions, spaceId, month, selectedCategoryId)
    return <section className="category-detail" aria-labelledby="category-detail-title">
      <button className="category-back" type="button" onClick={() => setSelectedCategoryId(null)}>← Todas las categorías</button>
      {selectedCategory ? <>
        <div className="category-detail-heading"><div><p className="eyebrow">GASTOS DE LA CATEGORÍA</p><h2 id="category-detail-title">{selectedCategory.categoryName}</h2></div><strong>{formatPen(selectedCategory.amountCents)}</strong></div>
        <p className="category-detail-summary">{formatExpensePercentage(selectedCategory.percentageBasisPoints)} del gasto mensual · {selectedCategory.movementCount} movimiento{selectedCategory.movementCount === 1 ? '' : 's'}</p>
        {categoryTransactions.length > 0 ? <TransactionsList transactions={categoryTransactions} categories={transactions.categories} currentUserId={currentUserId} editable onUpdate={onUpdate} onDelete={onDelete} /> : <p className="transaction-state empty">No hay movimientos disponibles en esta categoría.</p>}
      </> : <p className="transaction-state empty">Esta categoría ya no tiene movimientos en el período seleccionado.</p>}
    </section>
  }

  if (analytics.totalExpenseCents === 0n) return <section className="expense-stats-empty"><strong>Sin gastos este mes</strong><p>Cuando registres gastos aparecerá aquí su distribución por categoría.</p></section>

  return <section className="expense-stats" aria-labelledby="expense-stats-title">
    <div className="expense-stats-total"><div><p className="eyebrow">TOTAL REAL DEL MES</p><h2 id="expense-stats-title">Gastos por categoría</h2></div><strong>{formatPen(analytics.totalExpenseCents)}</strong></div>
    <p className="expense-stats-help">Incluye todos los gastos del espacio en el mes seleccionado.</p>
    <div className="category-bars">
      {analytics.categories.map((category) => <button type="button" key={category.categoryId} onClick={() => setSelectedCategoryId(category.categoryId)} aria-label={`Ver movimientos de ${category.categoryName}`}>
        <span className="category-bar-heading"><b>{category.categoryName}</b><strong>{formatPen(category.amountCents)}</strong></span>
        <span className="category-bar-track"><i style={{ width: `${Number(category.percentageBasisPoints) / 100}%` }} /></span>
        <span className="category-bar-foot"><small>{category.movementCount} movimiento{category.movementCount === 1 ? '' : 's'}</small><em>{formatExpensePercentage(category.percentageBasisPoints)} del total</em></span>
      </button>)}
    </div>
  </section>
}

export default ExpenseCategoryStats
