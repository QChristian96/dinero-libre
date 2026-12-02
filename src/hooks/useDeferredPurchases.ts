import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { DeferredPurchase, DeferredPayment } from '../lib/deferredPurchases'

export const DEFERRED_PURCHASES_ENABLED = import.meta.env.VITE_DEFERRED_PURCHASES_ENABLED === 'true'

type State = {
  scope: string
  purchases: DeferredPurchase[]
  payments: DeferredPayment[]
  isLoading: boolean
  error: string | null
}

export function useDeferredPurchases(spaceId: string | null) {
  const scope = `${spaceId ?? ''}:${DEFERRED_PURCHASES_ENABLED ? 'on' : 'off'}`
  const [state, setState] = useState<State>({ scope: '', purchases: [], payments: [], isLoading: true, error: null })
  const requestRef = useRef(0)

  const reload = useCallback(async () => {
    const request = ++requestRef.current
    const current = () => requestRef.current === request
    if (!DEFERRED_PURCHASES_ENABLED || !spaceId) {
      if (current()) setState({ scope, purchases: [], payments: [], isLoading: false, error: null })
      return true
    }
    if (!supabase) {
      if (current()) setState({ scope, purchases: [], payments: [], isLoading: false, error: 'No se pudo conectar con Supabase.' })
      return false
    }
    setState((previous) => ({ ...previous, scope, isLoading: true, error: null }))
    const purchaseResult = await supabase.from('deferred_purchases')
      .select('id, space_id, amount, category_id, description, occurred_on, due_on, created_by, created_at')
      .eq('space_id', spaceId)
      .order('occurred_on', { ascending: false })
    if (!current()) return false
    if (purchaseResult.error) {
      setState({ scope, purchases: [], payments: [], isLoading: false, error: 'No pudimos consultar las compras pendientes. Comprueba la migración 016.' })
      return false
    }
    const purchases = (purchaseResult.data ?? []) as DeferredPurchase[]
    const ids = purchases.map((purchase) => purchase.id)
    const result = ids.length
      ? await supabase.from('deferred_purchase_payments')
        .select('id, deferred_purchase_id, transaction_id, amount, occurred_on')
        .in('deferred_purchase_id', ids)
      : { data: [] as DeferredPayment[], error: null }
    if (!current()) return false
    if (result.error) {
      setState({ scope, purchases: [], payments: [], isLoading: false, error: 'No pudimos consultar los abonos de tus compras.' })
      return false
    }
    setState({ scope, purchases, payments: (result.data ?? []) as DeferredPayment[], isLoading: false, error: null })
    return true
  }, [scope, spaceId])

  useEffect(() => {
    const load = () => { void reload() }
    load()
    return () => { requestRef.current += 1 }
  }, [reload])

  const createPurchase = useCallback(async (input: {
    amount: number; category_id: string; description: string | null;
    occurred_on: string; due_on: string | null; idempotency_key: string
  }) => {
    if (!DEFERRED_PURCHASES_ENABLED) return 'Esta función todavía no está habilitada.'
    if (!supabase || !spaceId || state.scope !== scope || state.isLoading || state.error) return 'Espera a que termine de cargar el espacio.'
    const { error } = await supabase.from('deferred_purchases').insert({
      ...input,
      space_id: spaceId,
    })
    if (error?.code === '23505') {
      const { data: prior, error: lookupError } = await supabase.from('deferred_purchases')
        .select('amount,category_id,description,occurred_on,due_on')
        .eq('idempotency_key', input.idempotency_key)
        .eq('space_id', spaceId)
        .maybeSingle()
      if (lookupError || !prior) return 'No pudimos verificar la compra. Revisa los movimientos antes de intentar otra vez.'
      const same = Number(prior.amount) === input.amount
        && prior.category_id === input.category_id
        && (prior.description ?? null) === (input.description ?? null)
        && prior.occurred_on === input.occurred_on
        && (prior.due_on ?? null) === (input.due_on ?? null)
      if (!same) return 'La clave del intento corresponde a otra compra. Revisa los movimientos.'
    } else if (error) return 'No pudimos registrar esta compra a crédito. Revisa los datos e inténtalo nuevamente.'
    await reload()
    return null
  }, [reload, scope, spaceId, state.error, state.isLoading, state.scope])

  const recordPayment = useCallback(async (purchaseId: string, amountCents: bigint, occurredOn: string, key: string) => {
    if (!DEFERRED_PURCHASES_ENABLED) return 'Esta función todavía no está habilitada.'
    if (!supabase || !spaceId || state.scope !== scope || state.isLoading || state.error) return 'Espera a que termine de cargar el espacio.'
    if (!state.purchases.some((purchase) => purchase.id === purchaseId)) return 'Esta compra no pertenece al espacio seleccionado.'
    const { error } = await supabase.rpc('record_deferred_purchase_payment', {
      p_purchase_id: purchaseId,
      p_amount_cents: amountCents.toString(),
      p_occurred_on: occurredOn,
      p_idempotency_key: key,
    })
    if (error) {
      if (/exceeds remaining debt/i.test(error.message)) return 'El abono supera el importe que falta pagar.'
      if (/date cannot precede/i.test(error.message)) return 'La fecha del abono no puede ser anterior a la compra.'
      if (error.code === '23505') return 'Este intento ya existe con otros datos. Revisa los abonos.'
      return 'No pudimos registrar el abono. Revisa la conexión e inténtalo nuevamente.'
    }
    await reload()
    return null
  }, [reload, scope, spaceId, state.error, state.isLoading, state.purchases, state.scope])

  const current = state.scope === scope
  return {
    enabled: DEFERRED_PURCHASES_ENABLED,
    purchases: current ? state.purchases : [],
    payments: current ? state.payments : [],
    isLoading: state.isLoading || !current,
    error: current ? state.error : null,
    reload,
    refresh: reload,
    createPurchase,
    recordPayment,
  }
}
