import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { toCents } from '../lib/financialSummary'
import { CATEGORY_BUDGETS_ENABLED } from '../lib/features'
import { normalizeMealType, type MealType } from '../lib/mealTypes'
import type { CreditCardEntry, CreditCardEntryType, CreditCardRecurringPayment } from '../lib/creditCard'

export const CREDIT_CARD_ENABLED = import.meta.env.VITE_CREDIT_CARD_ENABLED === 'true'

export type CreditCard = {
  id: string
  space_id: string
  name: string
  created_by: string
  created_at: string
}

export type CreateCreditCardInput = {
  name: string
  openingBalanceCents: bigint
  openingDate: string | null
  idempotencyKey: string
}

export type CreditCardConsumptionInput = {
  amount_cents: string
  category_id: string
  occurred_on: string
  idempotency_key: string
  description?: string | null
  meal_type?: MealType | null
  recurring_expense_id?: string | null
}

type RawCreditCardEntry = {
  id: string
  credit_card_id: string
  entry_type: CreditCardEntryType
  amount: string | number
  category_id: string | null
  meal_type?: string | null
  corrects_entry_id: string | null
  correction_sign: number | null
  description: string | null
  occurred_on: string
  created_by: string
  idempotency_key: string
  created_at: string
}

type RawCreditCardLink = {
  credit_card_entry_id: string
  recurring_expense_id: string
  year: number
  month: number
}

type CreditCardState = {
  scope: string
  card: CreditCard | null
  entries: CreditCardEntry[]
  links: CreditCardRecurringPayment[]
  isLoading: boolean
  error: string | null
}

type RpcError = { code?: string; message: string } | null

function parseEntry(row: RawCreditCardEntry): CreditCardEntry {
  const sign = Number(row.correction_sign)
  return {
    id: row.id,
    creditCardId: row.credit_card_id,
    entryType: row.entry_type,
    amountCents: toCents(row.amount),
    categoryId: row.category_id,
    mealType: normalizeMealType(row.meal_type),
    occurredOn: row.occurred_on,
    idempotencyKey: row.idempotency_key,
    correctsEntryId: row.corrects_entry_id,
    correctionSign: sign === -1 ? -1 : sign === 1 ? 1 : null,
    description: row.description,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }
}

function creditCardError(error: RpcError, fallback: string) {
  if (!error) return fallback
  const message = error.message ?? ''
  if (/could not find the function|schema cache|does not exist/i.test(message)) {
    return 'La función de tarjeta de crédito no está disponible. Verifica la migración 012 y la variable VITE_CREDIT_CARD_ENABLED.'
  }
  if (/already corrected/i.test(message)) return 'Este consumo ya fue corregido.'
  if (/already paid/i.test(message)) return 'La obligación ya está pagada en ese período.'
  if (/already exists/i.test(message)) return 'Ya existe una tarjeta para este espacio.'
  if (/negative debt/i.test(message)) return 'La operación dejaría la deuda en negativo. Revisa el importe o la fecha.'
  if (/exceeds pending debt/i.test(message)) return 'El pago supera la deuda pendiente a esa fecha.'
  if (/fixed recurring expense amount/i.test(message)) return 'El importe debe coincidir con el de la obligación fija.'
  if (/fixed recurring expense/i.test(message)) return 'El consumo está vinculado a una obligación fija y no puede corregirse a otro importe.'
  if (/consumption category/i.test(message)) return 'Elige una categoría de gasto válida.'
  if (/payment period cannot be before/i.test(message)) return 'La fecha es anterior al inicio de la obligación.'
  if (/correction date cannot be before/i.test(message)) return 'La fecha de corrección no puede ser anterior al consumo original.'
  if (/corrected amount must differ/i.test(message)) return 'El importe corregido debe ser distinto al original.'
  if (/only credit card consumptions/i.test(message)) return 'Solo se pueden corregir consumos con tarjeta.'
  if (/recurring expense is not active/i.test(message)) return 'La obligación está inactiva y no puede pagarse.'
  if (/obligation can only be paid once per batch/i.test(message)) return 'No repitas la misma obligación en el mismo lote.'
  if (/unique idempotency key/i.test(message)) return 'Hay claves repetidas en el lote. Vuelve a intentarlo.'
  if (/not authorized|authentication is required/i.test(message) || error.code === '42501') {
    return 'Ya no tienes permiso para operar con la tarjeta de este espacio.'
  }
  if (/invalid credit card|payload/i.test(message) || error.code === '22023' || error.code === '22003') {
    return 'Revisa el importe, la categoría y la fecha antes de continuar.'
  }
  if (error.code === '23505') return 'La operación ya fue registrada o entra en conflicto con un registro existente.'
  if (error.code === '23514') return 'El importe o la fecha no son válidos para esta operación.'
  return fallback
}

export function useCreditCard(spaceId: string | null) {
  const scope = `${spaceId ?? ''}:${CREDIT_CARD_ENABLED ? 'on' : 'off'}`
  const [state, setState] = useState<CreditCardState>({ scope: '', card: null, entries: [], links: [], isLoading: true, error: null })
  const requestRef = useRef(0)

  const reload = useCallback(async () => {
    const requestId = ++requestRef.current
    const isCurrent = () => requestId === requestRef.current

    if (!CREDIT_CARD_ENABLED || !spaceId) {
      if (isCurrent()) setState({ scope, card: null, entries: [], links: [], isLoading: false, error: null })
      return false
    }
    if (!supabase) {
      if (isCurrent()) setState({ scope, card: null, entries: [], links: [], isLoading: false, error: 'No se pudo conectar con Supabase.' })
      return false
    }

    const client = supabase
    setState((current) => current.scope === scope
      ? { ...current, isLoading: true, error: null }
      : { scope, card: null, entries: [], links: [], isLoading: true, error: null })
    const cardResult = await client.from('credit_cards').select('id, space_id, name, created_by, created_at').eq('space_id', spaceId).maybeSingle()
    if (!isCurrent()) return false
    if (cardResult.error) {
      setState({ scope, card: null, entries: [], links: [], isLoading: false, error: creditCardError(cardResult.error, 'No pudimos cargar la tarjeta de este espacio.') })
      return false
    }

    const card = cardResult.data as CreditCard | null
    if (!card) {
      setState({ scope, card: null, entries: [], links: [], isLoading: false, error: null })
      return true
    }

    const entryColumns = `id, credit_card_id, entry_type, amount, category_id, corrects_entry_id, correction_sign, description, occurred_on, created_by, idempotency_key, created_at${CATEGORY_BUDGETS_ENABLED ? ', meal_type' : ''}`
    const entryResult = await client.from('credit_card_entries')
      .select(entryColumns)
      .eq('credit_card_id', card.id)
      .order('occurred_on', { ascending: true })
      .order('created_at', { ascending: true })
    if (!isCurrent()) return false
    if (entryResult.error) {
      setState({ scope, card, entries: [], links: [], isLoading: false, error: creditCardError(entryResult.error, 'No pudimos cargar los movimientos de la tarjeta.') })
      return false
    }

    const entries = ((entryResult.data ?? []) as unknown as RawCreditCardEntry[]).map(parseEntry)
    const entryIds = entries.map((entry) => entry.id)
    const linkResult = entryIds.length
      ? await client.from('credit_card_recurring_expense_payments')
        .select('credit_card_entry_id, recurring_expense_id, year, month')
        .in('credit_card_entry_id', entryIds)
      : { data: [] as RawCreditCardLink[], error: null }
    if (!isCurrent()) return false
    if (linkResult.error) {
      setState({ scope, card, entries, links: [], isLoading: false, error: creditCardError(linkResult.error, 'No pudimos cargar los vínculos de la tarjeta.') })
      return false
    }

    setState({
      scope,
      card,
      entries,
      links: ((linkResult.data ?? []) as RawCreditCardLink[]).map((link) => ({
        creditCardEntryId: link.credit_card_entry_id,
        recurringExpenseId: link.recurring_expense_id,
        year: link.year,
        month: link.month,
      })),
      isLoading: false,
      error: null,
    })
    return true
  }, [scope, spaceId])

  useEffect(() => {
    const load = () => { void reload() }
    load()
    return () => { requestRef.current += 1 }
  }, [reload])

  const refresh = useCallback(() => { void reload() }, [reload])

  const createCard = useCallback(async (input: CreateCreditCardInput) => {
    if (!CREDIT_CARD_ENABLED) return 'La tarjeta de crédito aún no está habilitada.'
    if (!supabase || !spaceId) return 'Selecciona un espacio antes de crear la tarjeta.'
    const { error } = await supabase.rpc('create_credit_card', {
      p_space_id: spaceId,
      p_name: input.name,
      p_opening_balance_cents: input.openingBalanceCents.toString(),
      p_opening_date: input.openingBalanceCents > 0n ? input.openingDate : null,
      p_idempotency_key: input.idempotencyKey,
    })
    if (error) {
      if (error.code === '23505') await reload()
      return creditCardError(error, 'No pudimos crear la tarjeta. Revisa los datos e inténtalo nuevamente.')
    }
    await reload()
    return null
  }, [reload, spaceId])

  const recordConsumptions = useCallback(async (consumptions: CreditCardConsumptionInput[]) => {
    if (!CREDIT_CARD_ENABLED) return 'La tarjeta de crédito aún no está habilitada.'
    if (!supabase || !state.card) return 'Configura una tarjeta antes de registrar consumos.'
    if (consumptions.length === 0) return 'Agrega al menos un consumo.'
    const { error } = await supabase.rpc('record_credit_card_consumptions', {
      p_credit_card_id: state.card.id,
      p_consumptions: consumptions.map((item) => ({
        amount_cents: item.amount_cents,
        category_id: item.category_id,
        occurred_on: item.occurred_on,
        idempotency_key: item.idempotency_key,
        description: item.description?.trim() || null,
        ...(CATEGORY_BUDGETS_ENABLED ? { meal_type: item.meal_type ?? null } : {}),
        recurring_expense_id: item.recurring_expense_id ?? null,
      })),
    })
    if (error) {
      if (error.code === '23505') await reload()
      return creditCardError(error, 'No pudimos registrar los consumos con tarjeta.')
    }

    if (CATEGORY_BUDGETS_ENABLED) {
      for (const item of consumptions.filter((consumption) => consumption.meal_type)) {
        const { error: mealTypeError } = await supabase.rpc('set_credit_card_consumption_meal_type', {
          p_idempotency_key: item.idempotency_key,
          p_meal_type: item.meal_type,
        })
        if (mealTypeError) {
          await reload()
          if (/could not find the function|schema cache|does not exist/i.test(mealTypeError.message)) {
            return 'El consumo fue registrado, pero no pudimos guardar el tipo de alimentación. Verifica la migración 013 y reintenta con el mismo formulario.'
          }
          return creditCardError(mealTypeError, 'El consumo fue registrado, pero no pudimos guardar el tipo de alimentación. Reintenta para completarlo.')
        }
      }
    }
    await reload()
    return null
  }, [reload, state.card])

  const recordPayment = useCallback(async (input: { amountCents: bigint; occurredOn: string; description: string | null; idempotencyKey: string }) => {
    if (!CREDIT_CARD_ENABLED) return 'La tarjeta de crédito aún no está habilitada.'
    if (!supabase || !state.card) return 'Configura una tarjeta antes de registrar un pago.'
    const { error } = await supabase.rpc('record_credit_card_payment', {
      p_credit_card_id: state.card.id,
      p_amount_cents: input.amountCents.toString(),
      p_occurred_on: input.occurredOn,
      p_description: input.description?.trim() || null,
      p_idempotency_key: input.idempotencyKey,
    })
    if (error) {
      if (error.code === '23505') await reload()
      return creditCardError(error, 'No pudimos registrar el pago de la tarjeta.')
    }
    await reload()
    return null
  }, [reload, state.card])

  const correctConsumption = useCallback(async (input: { entryId: string; correctedAmountCents: bigint; occurredOn: string; description: string | null; idempotencyKey: string }) => {
    if (!CREDIT_CARD_ENABLED) return 'La tarjeta de crédito aún no está habilitada.'
    if (!supabase) return 'No se pudo conectar con Supabase.'
    const { error } = await supabase.rpc('correct_credit_card_consumption', {
      p_entry_id: input.entryId,
      p_corrected_amount_cents: input.correctedAmountCents.toString(),
      p_occurred_on: input.occurredOn,
      p_description: input.description?.trim() || null,
      p_idempotency_key: input.idempotencyKey,
    })
    if (error) {
      if (error.code === '23505') await reload()
      return creditCardError(error, 'No pudimos corregir el consumo.')
    }
    await reload()
    return null
  }, [reload])

  // La RPC de efectivo (007/008) no consulta los vínculos TC. Antes de un pago
  // en efectivo verificamos esos vínculos para no duplicar una obligación que
  // ya fue atendida con tarjeta, incluso si el estado local quedó desactualizado.
  const checkCardPaidExpenses = useCallback(async (expenseIds: string[], monthValue: string) => {
    if (!CREDIT_CARD_ENABLED || expenseIds.length === 0) return { paidIds: [] as string[], error: null as string | null }
    if (!supabase) return { paidIds: [] as string[], error: 'No se pudo conectar con Supabase.' }
    const match = monthValue.match(/^(\d{4})-(\d{2})$/)
    if (!match) return { paidIds: [] as string[], error: 'El mes seleccionado no es válido.' }
    const { data, error } = await supabase.from('credit_card_recurring_expense_payments')
      .select('recurring_expense_id')
      .in('recurring_expense_id', expenseIds)
      .eq('year', Number(match[1]))
      .eq('month', Number(match[2]))
    if (error) {
      return { paidIds: [] as string[], error: creditCardError(error, 'No pudimos verificar si las obligaciones ya fueron pagadas con tarjeta.') }
    }
    return {
      paidIds: [...new Set(((data ?? []) as Array<{ recurring_expense_id: string }>).map((row) => row.recurring_expense_id))],
      error: null as string | null,
    }
  }, [])

  const isCurrentScope = state.scope === scope
  return {
    ...state,
    card: isCurrentScope ? state.card : null,
    entries: isCurrentScope ? state.entries : [],
    links: isCurrentScope ? state.links : [],
    isLoading: state.isLoading || !isCurrentScope,
    enabled: CREDIT_CARD_ENABLED,
    refresh,
    reload,
    createCard,
    recordConsumptions,
    recordPayment,
    correctConsumption,
    checkCardPaidExpenses,
  }
}
