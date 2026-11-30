import { useEffect, useState, type FormEvent } from 'react'
import type { Category, FinancialTransaction, TransactionType } from '../hooks/useTransactions'
import { formatPen, toCents } from '../lib/financialSummary'

type TransactionsListProps = {
  transactions: FinancialTransaction[]
  categories: Category[]
  currentUserId: string
  editable?: boolean
  onUpdate: (id: string, values: { transaction_type: TransactionType; amount: number; category_id: string; description: string | null; occurred_on: string }) => Promise<string | null>
  onDelete: (id: string) => Promise<string | null>
}

const formatAmount = (amount: string | number, type: TransactionType) => `${type === 'income' ? '+' : '-'} S/ ${Number(amount).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function formatCreditCardAmount(transaction: FinancialTransaction) {
  const cents = toCents(transaction.amount)
  return cents < 0n ? `− ${formatPen(-cents)}` : formatPen(cents)
}

const formatDate = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' })

const formatCreatedAt = (value: string) => new Date(value).toLocaleString('es-PE', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })

function TransactionsList({ transactions, categories, currentUserId, editable = false, onUpdate, onDelete }: TransactionsListProps) {
  const [editing, setEditing] = useState<FinancialTransaction | null>(null)
  const [viewing, setViewing] = useState<FinancialTransaction | null>(null)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!viewing) return
    document.body.classList.add('transaction-detail-open')
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setViewing(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.classList.remove('transaction-detail-open')
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [viewing])

  useEffect(() => {
    if (!openMenuId) return
    document.body.classList.add('transaction-menu-open')
    return () => document.body.classList.remove('transaction-menu-open')
  }, [openMenuId])

  const saveEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editing || busyId) return
    const form = new FormData(event.currentTarget)
    const transactionType = form.get('transaction_type') as TransactionType
    setBusyId(editing.id)
    const result = await onUpdate(editing.id, {
      transaction_type: transactionType,
      amount: Number(form.get('amount')),
      category_id: String(form.get('category_id')),
      description: String(form.get('description')).trim() || null,
      occurred_on: String(form.get('occurred_on')),
    })
    setBusyId(null)
    if (result) { setError(result); return }
    setEditing(null)
  }

  const remove = async (id: string) => {
    if (busyId || !window.confirm('¿Eliminar este movimiento? Esta acción no se puede deshacer.')) return
    setBusyId(id)
    setError(null)
    const result = await onDelete(id)
    setBusyId(null)
    if (result) setError(result)
    else if (viewing?.id === id) setViewing(null)
  }

  if (transactions.length === 0) return <p className="transaction-state">Todavía no hay movimientos en este espacio.</p>

  return <><div className="transactions compact-transactions">{error && <p className="transaction-state error" role="alert">{error}</p>}{transactions.map((transaction) => {
    const isOwner = transaction.created_by === currentUserId
    const isCreditCard = transaction.source === 'credit_card'
    const canManage = editable && isOwner && !isCreditCard
    if (editing?.id === transaction.id) {
      const compatibleCategories = categories.filter((category) => category.transaction_type === editing.transaction_type)
      return <form className="transaction-edit" key={transaction.id} onSubmit={saveEdit}><select name="transaction_type" defaultValue={editing.transaction_type} onChange={(event) => setEditing((current) => current && { ...current, transaction_type: event.target.value as TransactionType, category_id: '' })} disabled={busyId === transaction.id}><option value="expense">Gasto</option><option value="income">Ingreso</option></select><input name="amount" type="number" min="0.01" step="0.01" defaultValue={editing.amount} required disabled={busyId === transaction.id} /><select name="category_id" value={editing.category_id} onChange={(event) => setEditing((current) => current && { ...current, category_id: event.target.value })} required disabled={busyId === transaction.id}><option value="" disabled>Categoria</option>{compatibleCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select><input name="occurred_on" type="date" defaultValue={editing.occurred_on} required disabled={busyId === transaction.id} /><input name="description" defaultValue={editing.description ?? ''} placeholder="Descripción" disabled={busyId === transaction.id} /><div><button type="button" onClick={() => setEditing(null)} disabled={busyId === transaction.id}>Cancelar</button><button type="submit" disabled={!editing.category_id || busyId === transaction.id}>{busyId === transaction.id ? 'Guardando…' : 'Guardar'}</button></div></form>
    }
    return <article className={`transaction compact-transaction${editable ? ' has-actions' : ''}${canManage ? ' has-menu' : ''}${isCreditCard ? ' credit-card-movement' : ''}`} key={transaction.id}>
      <button className="transaction-open" type="button" onClick={() => setViewing(transaction)} aria-label={`Ver detalle de ${transaction.description || transaction.categories?.name || 'movimiento'}`}>
        <span className={`transaction-icon ${isCreditCard ? 'credit' : transaction.transaction_type === 'income' ? 'income' : 'expense'}`}>{isCreditCard ? 'TC' : transaction.transaction_type === 'income' ? '↑' : '↓'}</span>
        <span className="transaction-info"><strong>{transaction.description || transaction.categories?.name || 'Movimiento'}{isCreditCard && <em className="movement-badge">TC</em>}</strong><span>{transaction.categories?.name ?? 'Sin categoría'} · {new Date(`${transaction.occurred_on}T12:00:00`).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' })}{isCreditCard ? ' · Tarjeta de crédito' : ''}</span></span>
        <span className="transaction-value"><b className={isCreditCard ? (toCents(transaction.amount) < 0n ? 'income' : 'expense') : transaction.transaction_type === 'income' ? 'income' : 'expense'}>{isCreditCard ? formatCreditCardAmount(transaction) : formatAmount(transaction.amount, transaction.transaction_type)}</b></span>
      </button>
      {canManage && <details className="transaction-menu" open={openMenuId === transaction.id} onToggle={(event) => { if (event.currentTarget.open) setOpenMenuId(transaction.id); else setOpenMenuId((current) => current === transaction.id ? null : current) }} onClick={(event) => event.stopPropagation()}>
        <summary aria-label={`Más acciones para ${transaction.description || 'este movimiento'}`}><span aria-hidden="true">•••</span></summary>
        <div>
          <button type="button" onClick={() => { setOpenMenuId(null); setError(null); setViewing(null); setEditing(transaction) }}>Editar</button>
          <button type="button" className="danger" onClick={() => { setOpenMenuId(null); void remove(transaction.id) }} disabled={busyId === transaction.id}>{busyId === transaction.id ? 'Eliminando…' : 'Eliminar'}</button>
        </div>
      </details>}
      {editable && !canManage && <span className="transaction-action-slot" aria-hidden="true" />}
    </article>
  })}</div>

  {viewing && <div className="transaction-detail-backdrop" role="presentation" onMouseDown={() => setViewing(null)}>
    <section className="transaction-detail" role="dialog" aria-modal="true" aria-labelledby="transaction-detail-title" onMouseDown={(event) => event.stopPropagation()}>
      <header><div><p className="eyebrow">DETALLE DEL MOVIMIENTO</p><h2 id="transaction-detail-title">{viewing.source === 'credit_card' ? (viewing.creditCardEntryType === 'correction' ? 'Corrección con tarjeta' : 'Gasto con tarjeta') : viewing.transaction_type === 'income' ? 'Ingreso' : 'Gasto'}</h2></div><button className="close-button" type="button" onClick={() => setViewing(null)} aria-label="Cerrar detalle">×</button></header>
      <div className="transaction-detail-amount"><span className={`transaction-icon ${viewing.source === 'credit_card' ? 'credit' : viewing.transaction_type}`}>{viewing.source === 'credit_card' ? 'TC' : viewing.transaction_type === 'income' ? '↑' : '↓'}</span><strong className={viewing.source === 'credit_card' ? (toCents(viewing.amount) < 0n ? 'income' : 'expense') : viewing.transaction_type}>{viewing.source === 'credit_card' ? formatCreditCardAmount(viewing) : formatAmount(viewing.amount, viewing.transaction_type)}</strong></div>
      <dl>
        <div><dt>Descripción</dt><dd>{viewing.description || 'Sin descripción'}</dd></div>
        <div><dt>Categoría</dt><dd>{viewing.categories?.name ?? 'Sin categoría'}</dd></div>
        <div><dt>Fecha efectiva</dt><dd>{formatDate(viewing.occurred_on)}</dd></div>
        <div><dt>Tipo</dt><dd>{viewing.source === 'credit_card' ? (viewing.creditCardEntryType === 'correction' ? 'Corrección de consumo TC' : 'Gasto con tarjeta de crédito') : viewing.transaction_type === 'income' ? 'Ingreso' : 'Gasto'}</dd></div>
        <div><dt>Registrado</dt><dd>{formatCreatedAt(viewing.created_at)}</dd></div>
        <div><dt>Autor</dt><dd>{viewing.created_by === currentUserId ? 'Tú' : 'Otro integrante del espacio'}</dd></div>
      </dl>
      <footer><button type="button" onClick={() => setViewing(null)}>Cerrar</button></footer>
    </section>
  </div>}
  </>
}

export default TransactionsList
