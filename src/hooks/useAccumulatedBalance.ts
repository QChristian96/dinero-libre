import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { getMonthBounds, parseIntegerCents } from '../lib/reconciliation'

export type ReconciliationReason = 'cash_count' | 'bank_statement' | 'missing_movement' | 'correction' | 'other' | 'reversal'

export type AccumulatedBalance = {
  openingBalanceCents: bigint
  ordinaryIncomeCents: bigint
  expenseCents: bigint
  reconciliationAdjustmentCents: bigint
  accumulatedBalanceCents: bigint
}

export type BalanceReconciliation = {
  id: string
  spaceId: string
  effectiveOn: string
  calculatedBalanceCents: bigint
  reportedBalanceCents: bigint
  adjustmentCents: bigint
  reason: ReconciliationReason
  note: string | null
  reversalOf: string | null
  createdBy: string
  idempotencyKey: string
  createdAt: string
}

type BalanceState = {
  scope: string
  balance: AccumulatedBalance | null
  reconciliations: BalanceReconciliation[]
  isLoading: boolean
  error: string | null
  historyError: string | null
}

type RawBalance = {
  opening_balance_cents: unknown
  ordinary_income_cents: unknown
  expense_cents: unknown
  reconciliation_adjustment_cents: unknown
  accumulated_balance_cents: unknown
}

type RawReconciliation = {
  id: string
  space_id: string
  effective_on: string
  calculated_balance_cents: unknown
  reported_balance_cents: unknown
  adjustment_cents: unknown
  reason: ReconciliationReason
  note: string | null
  reversal_of: string | null
  created_by: string
  idempotency_key: string
  created_at: string
}

function firstRow<T>(data: unknown) {
  if (Array.isArray(data)) return (data[0] ?? null) as T | null
  return data && typeof data === 'object' ? data as T : null
}

function parseBalance(row: RawBalance): AccumulatedBalance {
  return {
    openingBalanceCents: parseIntegerCents(row.opening_balance_cents),
    ordinaryIncomeCents: parseIntegerCents(row.ordinary_income_cents),
    expenseCents: parseIntegerCents(row.expense_cents),
    reconciliationAdjustmentCents: parseIntegerCents(row.reconciliation_adjustment_cents),
    accumulatedBalanceCents: parseIntegerCents(row.accumulated_balance_cents),
  }
}

function parseReconciliation(row: RawReconciliation): BalanceReconciliation {
  return {
    id: row.id,
    spaceId: row.space_id,
    effectiveOn: row.effective_on,
    calculatedBalanceCents: parseIntegerCents(row.calculated_balance_cents),
    reportedBalanceCents: parseIntegerCents(row.reported_balance_cents),
    adjustmentCents: parseIntegerCents(row.adjustment_cents),
    reason: row.reason,
    note: row.note,
    reversalOf: row.reversal_of,
    createdBy: row.created_by,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
  }
}

function reconciliationError(code?: string) {
  if (code === '23514') return 'El saldo informado ya coincide con el saldo calculado o la operación no es válida.'
  if (code === '23505') return 'La conciliación ya fue registrada o la clave del intento entra en conflicto.'
  if (code === '42501') return 'Ya no tienes permiso para conciliar este espacio.'
  if (code === '22023' || code === '22003') return 'Revisa la fecha, el saldo y la observación antes de continuar.'
  return 'No pudimos completar la conciliación. Revisa la conexión e inténtalo nuevamente.'
}

export function useAccumulatedBalance(spaceId: string | null, monthValue: string) {
  const cutoffDate = getMonthBounds(monthValue).end
  const scope = `${spaceId ?? ''}:${cutoffDate}`
  const [state, setState] = useState<BalanceState>({ scope: '', balance: null, reconciliations: [], isLoading: true, error: null, historyError: null })
  const requestRef = useRef(0)

  const reload = useCallback(async () => {
    const requestId = ++requestRef.current
    const isCurrent = () => requestId === requestRef.current
    if (!spaceId) {
      if (isCurrent()) setState({ scope, balance: null, reconciliations: [], isLoading: false, error: null, historyError: null })
      return false
    }
    if (!supabase) {
      if (isCurrent()) setState({ scope, balance: null, reconciliations: [], isLoading: false, error: 'No se pudo conectar con Supabase.', historyError: null })
      return false
    }

    setState((current) => ({ ...current, scope, balance: null, isLoading: true, error: null, historyError: null }))
    const [balanceResult, historyResult] = await Promise.all([
      supabase.rpc('get_accumulated_balance', { p_space_id: spaceId, p_through_date: cutoffDate }),
      supabase.from('balance_reconciliations').select('id, space_id, effective_on, calculated_balance_cents, reported_balance_cents, adjustment_cents, reason, note, reversal_of, created_by, idempotency_key, created_at').eq('space_id', spaceId).order('effective_on', { ascending: false }).order('created_at', { ascending: false }),
    ])
    if (!isCurrent()) return false

    let balance: AccumulatedBalance | null = null
    let balanceError: string | null = null
    let reconciliations: BalanceReconciliation[] = []
    let historyError: string | null = null
    try {
      const row = firstRow<RawBalance>(balanceResult.data)
      if (balanceResult.error || !row) balanceError = 'No pudimos cargar el saldo acumulado de este espacio.'
      else balance = parseBalance(row)
    } catch {
      balanceError = 'El saldo acumulado recibido no tiene un formato válido.'
    }
    try {
      if (historyResult.error) historyError = 'No pudimos cargar el historial de conciliaciones.'
      else reconciliations = ((historyResult.data ?? []) as RawReconciliation[]).map(parseReconciliation)
    } catch {
      historyError = 'El historial de conciliaciones recibido no tiene un formato válido.'
    }

    setState({ scope, balance, reconciliations, isLoading: false, error: balanceError, historyError })
    return !balanceError
  }, [cutoffDate, scope, spaceId])

  useEffect(() => {
    const load = () => { void reload() }
    load()
    return () => { requestRef.current += 1 }
  }, [reload])

  const getBalanceAt = useCallback(async (effectiveOn: string) => {
    if (!supabase || !spaceId) return { balance: null, error: 'Selecciona un espacio antes de conciliar.' }
    const { data, error } = await supabase.rpc('get_accumulated_balance', { p_space_id: spaceId, p_through_date: effectiveOn })
    if (error) return { balance: null, error: 'No pudimos calcular el saldo para esa fecha.' }
    try {
      const row = firstRow<RawBalance>(data)
      return row ? { balance: parseBalance(row), error: null } : { balance: null, error: 'No recibimos un saldo calculado.' }
    } catch {
      return { balance: null, error: 'El saldo calculado no tiene un formato válido.' }
    }
  }, [spaceId])

  const recordReconciliation = useCallback(async (input: { effectiveOn: string; reportedBalanceCents: bigint; reason: Exclude<ReconciliationReason, 'reversal'>; note: string | null; idempotencyKey: string }) => {
    if (!supabase || !spaceId) return { reconciliation: null, error: 'Selecciona un espacio antes de conciliar.' }
    const { data, error } = await supabase.rpc('record_balance_reconciliation', {
      p_space_id: spaceId,
      p_effective_on: input.effectiveOn,
      p_reported_balance_cents: input.reportedBalanceCents.toString(),
      p_reason: input.reason,
      p_note: input.note,
      p_idempotency_key: input.idempotencyKey,
    })
    if (error) return { reconciliation: null, error: reconciliationError(error.code) }
    try {
      const row = firstRow<RawReconciliation>(data)
      if (!row) return { reconciliation: null, error: 'El servidor no devolvió la conciliación registrada.' }
      const reconciliation = parseReconciliation(row)
      await reload()
      return { reconciliation, error: null }
    } catch {
      return { reconciliation: null, error: 'La conciliación fue respondida con un formato inválido.' }
    }
  }, [reload, spaceId])

  const reverseReconciliation = useCallback(async (reconciliationId: string, effectiveOn: string, note: string, idempotencyKey: string) => {
    if (!supabase) return { reconciliation: null, error: 'No se pudo conectar con Supabase.' }
    const { data, error } = await supabase.rpc('reverse_balance_reconciliation', {
      p_reconciliation_id: reconciliationId,
      p_effective_on: effectiveOn,
      p_note: note,
      p_idempotency_key: idempotencyKey,
    })
    if (error) return { reconciliation: null, error: reconciliationError(error.code) }
    try {
      const row = firstRow<RawReconciliation>(data)
      if (!row) return { reconciliation: null, error: 'El servidor no devolvió la reversión registrada.' }
      const reconciliation = parseReconciliation(row)
      await reload()
      return { reconciliation, error: null }
    } catch {
      return { reconciliation: null, error: 'La reversión fue respondida con un formato inválido.' }
    }
  }, [reload])

  const isCurrentScope = state.scope === scope
  return {
    ...state,
    balance: isCurrentScope ? state.balance : null,
    reconciliations: isCurrentScope ? state.reconciliations : [],
    isLoading: state.isLoading || !isCurrentScope,
    cutoffDate,
    refresh: () => { void reload() },
    reload,
    getBalanceAt,
    recordReconciliation,
    reverseReconciliation,
  }
}
