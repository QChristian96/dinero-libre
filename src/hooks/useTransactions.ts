import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { toCents } from '../lib/financialSummary'
import { CATEGORY_BUDGETS_ENABLED } from '../lib/features'
import type { MealType } from '../lib/mealTypes'
import { fetchAllTransactionPages } from '../lib/transactionPagination'

export type TransactionType = 'income' | 'expense'

export type Category = { id: string; name: string; transaction_type: TransactionType }

export type FinancialTransaction = {
  id: string
  space_id: string
  created_by: string
  transaction_type: TransactionType
  amount: string | number
  category_id: string
  description: string | null
  occurred_on: string
  created_at: string
  categories: { name: string } | null
  meal_type?: MealType | null
  source?: 'transaction' | 'credit_card' | 'deferred'
  creditCardEntryType?: 'consumption' | 'correction'
}

export type TransactionValues = Pick<FinancialTransaction, 'transaction_type' | 'amount' | 'category_id' | 'description' | 'occurred_on'> & {
  meal_type?: MealType | null
}

export type TransactionInput = TransactionValues & { idempotency_key: string }

type TransactionState = { spaceId: string | null; periodKey: string; categories: Category[]; transactions: FinancialTransaction[]; isLoading: boolean; error: string | null }

function getPeriodBounds(periodKey: string) {
  if (!/^\d{4}-\d{2}$/.test(periodKey)) return null
  const [year, month] = periodKey.split('-').map(Number)
  if (month < 1 || month > 12) return null
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  return { start: `${periodKey}-01`, end: `${nextYear}-${String(nextMonth).padStart(2, '0')}-01` }
}

export function useTransactions(spaceId: string | null, periodKey = '') {
  const [state, setState] = useState<TransactionState>({ spaceId: null, periodKey: '', categories: [], transactions: [], isLoading: true, error: null })
  const requestRef = useRef(0)

  const reload = useCallback(async () => {
    const requestId = ++requestRef.current
    const isCurrent = () => requestId === requestRef.current

    if (!spaceId) {
      if (isCurrent()) setState({ spaceId: null, periodKey, categories: [], transactions: [], isLoading: false, error: null })
      return false
    }
    if (!supabase) {
      if (isCurrent()) setState({ spaceId, periodKey, categories: [], transactions: [], isLoading: false, error: 'No se pudo conectar con Supabase.' })
      return false
    }

    const client = supabase
    const periodBounds = getPeriodBounds(periodKey)
    setState((current) => ({ ...current, spaceId, periodKey, transactions: [], isLoading: true, error: null }))
    const categoriesPromise = client.from('categories').select('id, name, transaction_type').order('name')
    try {
      const transactionData = await fetchAllTransactionPages(
        async (from, to, includeCount) => {
          const columns = `id, space_id, created_by, transaction_type, amount, category_id, description, occurred_on, created_at, categories(name)${CATEGORY_BUDGETS_ENABLED ? ', meal_type' : ''}`
          let query = client.from('transactions').select(columns, { count: includeCount ? 'exact' : undefined }).eq('space_id', spaceId)
          if (periodBounds) query = query.gte('occurred_on', periodBounds.start).lt('occurred_on', periodBounds.end)
          return await query.order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)
        },
        isCurrent,
      )
      const categoriesResult = await categoriesPromise
      if (!isCurrent()) return false
      if (categoriesResult.error || transactionData === null) {
        setState((current) => ({ ...current, spaceId, periodKey, transactions: [], isLoading: false, error: 'No pudimos cargar los movimientos de este espacio. Inténtalo nuevamente.' }))
        return false
      }

      const rawTransactions = transactionData as unknown as Array<Omit<FinancialTransaction, 'categories'> & { categories: { name: string }[] | null }>
      const transactions = rawTransactions.map((transaction) => ({ ...transaction, categories: Array.isArray(transaction.categories) ? transaction.categories[0] ?? null : transaction.categories }))
      setState({ spaceId, periodKey, categories: (categoriesResult.data ?? []) as Category[], transactions, isLoading: false, error: null })
      return true
    } catch {
      if (isCurrent()) setState((current) => ({ ...current, spaceId, periodKey, transactions: [], isLoading: false, error: 'No pudimos cargar los movimientos de este espacio. Inténtalo nuevamente.' }))
      return false
    }
  }, [periodKey, spaceId])

  useEffect(() => {
    const load = () => { void reload() }
    load()
    return () => { requestRef.current += 1 }
  }, [reload])

  const refresh = useCallback(() => { void reload() }, [reload])
  const createTransaction = useCallback(async (input: TransactionInput) => {
    if (!supabase || !spaceId) return 'Selecciona un espacio antes de registrar un movimiento.'
    const payload = {
      space_id: spaceId,
      ...input,
      ...(CATEGORY_BUDGETS_ENABLED ? { meal_type: input.meal_type ?? null } : {}),
    }
    const { error } = await supabase.from('transactions').insert(payload)
    if (error?.code === '23505') {
      // Un reintento idéntico es correcto; una colisión con datos diferentes
      // no puede reportarse como movimiento guardado.
      const duplicateQuery = supabase.from('transactions')
      const baseFields = 'space_id, transaction_type, amount, category_id, description, occurred_on'
      const lookup = CATEGORY_BUDGETS_ENABLED
        ? await duplicateQuery
          .select('space_id, transaction_type, amount, category_id, description, occurred_on, meal_type')
          .eq('space_id', spaceId)
          .eq('idempotency_key', input.idempotency_key)
          .maybeSingle()
        : await duplicateQuery
          .select(baseFields)
          .eq('space_id', spaceId)
          .eq('idempotency_key', input.idempotency_key)
          .maybeSingle()
      if (lookup.error || !lookup.data) return 'No pudimos confirmar este movimiento. Actualiza la lista antes de reintentar.'
      const existing = lookup.data as {
        space_id: string
        transaction_type: TransactionType
        amount: string | number
        category_id: string
        description: string | null
        occurred_on: string
        meal_type?: MealType | null
      }
      const sameMovement = existing.space_id === spaceId
        && existing.transaction_type === input.transaction_type
        && toCents(existing.amount) === toCents(input.amount)
        && existing.category_id === input.category_id
        && (existing.description ?? null) === (input.description?.trim() || null)
        && existing.occurred_on === input.occurred_on
        && (!CATEGORY_BUDGETS_ENABLED || (existing.meal_type ?? null) === (input.meal_type ?? null))
      if (!sameMovement) return 'Esta operación ya existe con otros datos. Revisa los movimientos antes de volver a guardarla.'
      refresh()
      return null
    }
    if (error) return 'No pudimos guardar el movimiento. Verifica los datos e inténtalo nuevamente.'
    refresh()
    return null
  }, [refresh, spaceId])

  const updateTransaction = useCallback(async (id: string, values: TransactionValues) => {
    if (!supabase) return 'No se pudo actualizar el movimiento.'
    const payload = {
      ...values,
      ...(CATEGORY_BUDGETS_ENABLED ? { meal_type: values.meal_type ?? null } : {}),
    }
    const { data, error } = await supabase.from('transactions').update(payload).eq('id', id).select('id')
    if (error || !data?.length) return 'No pudimos actualizar este movimiento. Es posible que ya no tengas permiso.'
    refresh()
    return null
  }, [refresh])

  const deleteTransaction = useCallback(async (id: string) => {
    if (!supabase) return 'No se pudo eliminar el movimiento.'
    const { data, error } = await supabase.from('transactions').delete().eq('id', id).select('id')
    if (error || !data?.length) return 'No pudimos eliminar este movimiento. Es posible que ya no tengas permiso.'
    refresh()
    return null
  }, [refresh])

  const isCurrentScope = state.spaceId === spaceId && state.periodKey === periodKey
  return { ...state, transactions: isCurrentScope ? state.transactions : [], isLoading: state.isLoading || !isCurrentScope, refresh, reload, createTransaction, updateTransaction, deleteTransaction }
}
