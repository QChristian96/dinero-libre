import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { findRecurringMonthlyAmount, type RecurringMonthlyAmount } from '../lib/recurringMonthlyAmounts'
import { getRecurringApplicability } from '../lib/recurringValidity'
import { resolveRecurringConfiguration, type RecurringConfigurationVersion } from '../lib/recurringConfiguration'

export const RECURRING_VALIDITY_ENABLED = import.meta.env.VITE_RECURRING_VALIDITY_ENABLED === 'true'
export const RECURRING_MONTHLY_AMOUNTS_ENABLED = import.meta.env.VITE_RECURRING_MONTHLY_AMOUNTS_ENABLED === 'true'
// Activar solamente después de aplicar/validar la migración 014.
export const RECURRING_END_MONTH_ENABLED = RECURRING_VALIDITY_ENABLED && import.meta.env.VITE_RECURRING_END_MONTH_ENABLED === 'true'
// Activar solo cuando la migración 015 esté aplicada y validada.
export const RECURRING_CONFIGURATION_VERSIONS_ENABLED = RECURRING_END_MONTH_ENABLED && import.meta.env.VITE_RECURRING_CONFIGURATION_VERSIONS_ENABLED === 'true'

export type RecurringExpense = { id: string; space_id: string; name: string; planned_amount: string | number; monthly_planned_amount: string | number | null; monthly_amount_updated_at: string | null; due_day: number; is_active: boolean; amount_mode: 'fixed' | 'variable'; starts_on: string | null; ends_on: string | null; created_by: string; created_at: string; updated_at: string }
export type RecurringExpensePayment = { id: string; recurring_expense_id: string; year: number; month: number; transaction_id: string; linked_by: string; linked_at: string }
export type RecurringPaymentPayload = { recurring_expense_id: string; amount_cents: string; category_id: string; occurred_on: string; idempotency_key: string; description?: string }
export type RecurringExpenseInput = { name: string; planned_amount: number; due_day: number; is_active: boolean; amount_mode: 'fixed' | 'variable'; starts_on: string | null; ends_on?: string | null }
type RecurringState = { spaceId: string | null; expenses: RecurringExpense[]; payments: RecurringExpensePayment[]; monthlyAmounts: RecurringMonthlyAmount[]; isLoading: boolean; error: string | null }

function getPeriod(value: string) { const [year, month] = value.split('-').map(Number); return { year, month } }

function toLegacyInput(input: RecurringExpenseInput) {
  return {
    name: input.name,
    planned_amount: input.planned_amount,
    due_day: input.due_day,
    is_active: input.is_active,
    amount_mode: input.amount_mode,
  }
}

export function useRecurringExpenses(spaceId: string | null, monthValue: string) {
  const [state, setState] = useState<RecurringState>({ spaceId: null, expenses: [], payments: [], monthlyAmounts: [], isLoading: true, error: null })
  const [isRecordingPayments, setIsRecordingPayments] = useState(false)
  const requestRef = useRef(0)
  const { year, month } = getPeriod(monthValue)

  const reload = useCallback(async () => {
    const requestId = ++requestRef.current
    const isCurrent = () => requestId === requestRef.current
    if (!spaceId) { if (isCurrent()) setState({ spaceId: null, expenses: [], payments: [], monthlyAmounts: [], isLoading: false, error: null }); return false }
    if (!supabase) { if (isCurrent()) setState({ spaceId, expenses: [], payments: [], monthlyAmounts: [], isLoading: false, error: 'No se pudo conectar con Supabase.' }); return false }

    setState((current) => ({ ...current, spaceId, expenses: [], payments: [], monthlyAmounts: [], isLoading: true, error: null }))
    const expenseQuery = RECURRING_END_MONTH_ENABLED
      ? supabase.from('recurring_expenses').select('id, space_id, name, planned_amount, due_day, is_active, amount_mode, starts_on, ends_on, created_by, created_at, updated_at')
      : RECURRING_VALIDITY_ENABLED
        ? supabase.from('recurring_expenses').select('id, space_id, name, planned_amount, due_day, is_active, amount_mode, starts_on, created_by, created_at, updated_at')
      : supabase.from('recurring_expenses').select('id, space_id, name, planned_amount, due_day, is_active, amount_mode, created_by, created_at, updated_at')
    const { data: expenseData, error: expenseError } = await expenseQuery.eq('space_id', spaceId).order('due_day').order('name')
    if (!isCurrent()) return false
    if (expenseError) {
      const migrationMissing = /amount_mode|starts_on|ends_on/i.test(expenseError.message)
      setState({ spaceId, expenses: [], payments: [], monthlyAmounts: [], isLoading: false, error: migrationMissing ? 'La actualización de obligaciones aún no está aplicada en la base de datos.' : 'No pudimos cargar las obligaciones mensuales.' })
      return false
    }

    const baseExpenses = (expenseData ?? []).map((expense) => {
      const record = expense as unknown as Record<string, unknown>
      return {
        ...record,
        starts_on: RECURRING_VALIDITY_ENABLED && typeof record.starts_on === 'string' ? record.starts_on : null,
        ends_on: RECURRING_END_MONTH_ENABLED && typeof record.ends_on === 'string' ? record.ends_on : null,
        monthly_planned_amount: null,
        monthly_amount_updated_at: null,
      } as RecurringExpense
    })
    const ids = baseExpenses.map((expense) => expense.id)
    const [paymentResult, monthlyAmountResult, configurationResult] = ids.length
      ? await Promise.all([
          supabase.from('recurring_expense_payments').select('id, recurring_expense_id, year, month, transaction_id, linked_by, linked_at').in('recurring_expense_id', ids).eq('year', year).eq('month', month),
          RECURRING_MONTHLY_AMOUNTS_ENABLED
            ? supabase.from('recurring_expense_monthly_amounts').select('recurring_expense_id, year, month, planned_amount, created_by, updated_by, created_at, updated_at').in('recurring_expense_id', ids).eq('year', year).eq('month', month)
            : Promise.resolve({ data: [], error: null }),
          RECURRING_CONFIGURATION_VERSIONS_ENABLED
            ? supabase.from('recurring_expense_configuration_versions').select('id, recurring_expense_id, effective_month, scope, name, planned_amount, due_day, updated_at').in('recurring_expense_id', ids).lte('effective_month', `${monthValue}-01`)
            : Promise.resolve({ data: [], error: null }),
        ])
      : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }]
    if (!isCurrent()) return false
    if (paymentResult.error) { setState({ spaceId, expenses: [], payments: [], monthlyAmounts: [], isLoading: false, error: 'No pudimos cargar los pagos vinculados.' }); return false }
    if (monthlyAmountResult.error) { setState({ spaceId, expenses: [], payments: [], monthlyAmounts: [], isLoading: false, error: 'La actualización de importes mensuales aún no está aplicada en la base de datos.' }); return false }
    if (configurationResult.error) { setState({ spaceId, expenses: [], payments: [], monthlyAmounts: [], isLoading: false, error: 'No pudimos consultar las versiones de obligaciones. Comprueba la migración 015.' }); return false }
    const monthlyAmounts = (monthlyAmountResult.data ?? []) as RecurringMonthlyAmount[]
    const versions = (configurationResult.data ?? []) as RecurringConfigurationVersion[]
    const expenses = baseExpenses.map((base) => {
      const expense = RECURRING_CONFIGURATION_VERSIONS_ENABLED ? resolveRecurringConfiguration(base, versions, monthValue) : base
      const monthlyAmount = findRecurringMonthlyAmount(monthlyAmounts, expense.id, monthValue)
      return {
        ...expense,
        monthly_planned_amount: monthlyAmount?.planned_amount ?? null,
        monthly_amount_updated_at: monthlyAmount?.updated_at ?? null,
      }
    })
    setState({ spaceId, expenses, payments: (paymentResult.data ?? []) as RecurringExpensePayment[], monthlyAmounts, isLoading: false, error: null })
    return true
  }, [month, monthValue, spaceId, year])

  useEffect(() => {
    const load = () => { void reload() }
    load()
    return () => { requestRef.current += 1 }
  }, [reload])
  const refresh = useCallback(() => { void reload() }, [reload])
  const createExpense = useCallback(async (input: RecurringExpenseInput) => {
    if (!supabase || !spaceId) return 'Selecciona un espacio antes de crear una obligación.'
    const payload = RECURRING_END_MONTH_ENABLED ? input : RECURRING_VALIDITY_ENABLED ? { name: input.name, planned_amount: input.planned_amount, due_day: input.due_day, is_active: input.is_active, amount_mode: input.amount_mode, starts_on: input.starts_on } : toLegacyInput(input)
    const { error } = await supabase.from('recurring_expenses').insert({ space_id: spaceId, ...payload })
    if (error) return RECURRING_END_MONTH_ENABLED && /ends_on|schema cache|column/i.test(error.message) ? 'La modalidad «Solo este mes» requiere aplicar la migración 014 antes de activarla.' : 'No pudimos crear la obligación. Revisa los datos e inténtalo nuevamente.'
    refresh(); return null
  }, [refresh, spaceId])
  const updateExpense = useCallback(async (id: string, input: RecurringExpenseInput) => {
    if (!supabase) return 'No pudimos actualizar la obligación.'
    // En modo versionado este método solo gestiona estado/vigencia. Editar
    // nombre, importe o vencimiento debe usar saveConfiguration y nunca
    // sobrescribir la configuración base desde una vista mensual.
    const payload = RECURRING_CONFIGURATION_VERSIONS_ENABLED
      ? { is_active: input.is_active, ends_on: input.ends_on ?? null }
      : RECURRING_END_MONTH_ENABLED ? input
        : RECURRING_VALIDITY_ENABLED ? { name: input.name, planned_amount: input.planned_amount, due_day: input.due_day, is_active: input.is_active, amount_mode: input.amount_mode, starts_on: input.starts_on }
          : toLegacyInput(input)
    const { data, error } = await supabase.from('recurring_expenses').update(payload).eq('id', id).select('id')
    if (error) {
      if (/cannot be cleared/i.test(error.message)) return 'El mes de inicio ya definido no puede quedar vacío.'
      if (/existing payment/i.test(error.message)) return 'El mes de inicio no puede ser posterior a un pago ya vinculado.'
      if (/remove monthly planned amounts/i.test(error.message)) return 'Usa el importe referencial en los meses configurados antes de cambiar esta obligación a fija.'
      if (/existing monthly planned amount/i.test(error.message)) return 'El mes de inicio no puede ser posterior a un importe mensual ya configurado.'
      return 'No pudimos actualizar la obligación. Es posible que ya no tengas permiso.'
    }
    if (!data?.length) return 'No pudimos actualizar la obligación. Es posible que ya no tengas permiso.'
    refresh(); return null
  }, [refresh])
  const saveConfiguration = useCallback(async (id: string, scope: 'month' | 'future', effectiveMonth: string, input: Pick<RecurringExpenseInput, 'name' | 'planned_amount' | 'due_day'>) => {
    if (!RECURRING_CONFIGURATION_VERSIONS_ENABLED) return 'Los cambios por mes aún no están habilitados.'
    if (!supabase || !spaceId) return 'No pudimos guardar el cambio.'
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(effectiveMonth)) return 'Selecciona un mes válido.'
    const table = supabase.from('recurring_expense_configuration_versions')
    const { data: existing, error: lookupError } = await table
      .select('id')
      .eq('recurring_expense_id', id)
      .eq('effective_month', `${effectiveMonth}-01`)
      .eq('scope', scope)
      .maybeSingle()
    if (lookupError) return 'No pudimos verificar la configuración vigente.'
    // No usar UPSERT: ON CONFLICT podría reescribir created_by/created_at
    // al editar una versión existente desde otro miembro del espacio.
    const values = { name: input.name, planned_amount: input.planned_amount, due_day: input.due_day }
    const { error } = existing
      ? await table.update(values).eq('id', existing.id)
      : await table.insert({ recurring_expense_id: id, effective_month: `${effectiveMonth}-01`, scope, ...values })
    if (error) {
      if (error.code === '23505') { refresh(); return 'Otra persona guardó una configuración para este mes. Actualiza y revísala antes de continuar.' }
      if (/paid periods/i.test(error.message)) return 'Este cambio afectaría meses que ya tienen pagos. Elige un mes posterior.'
      return 'No pudimos guardar el cambio. Verifica los permisos y vuelve a intentarlo.'
    }
    refresh(); return null
  }, [refresh, spaceId])
  // Borrado definitivo: las FK de pagos históricos (efectivo y TC) lo impiden.
  // No borramos gastos vinculados ni deshacemos pagos. Para registros con historial
  // se usa is_active=false, que los conserva y permite ocultarlos del listado normal.
  const deleteExpense = useCallback(async (id: string) => {
    if (!supabase || !spaceId) return 'Selecciona un espacio antes de eliminar una obligación.'
    const { data, error } = await supabase.from('recurring_expenses')
      .delete()
      .eq('id', id)
      .eq('space_id', spaceId)
      .select('id')
    if (error) {
      if (error.code === '23503' || /foreign key|violates.*constraint/i.test(error.message)) {
        return 'Esta obligación tiene pagos vinculados y no puede eliminarse. Usa «Dejar de usar» para conservar el historial.'
      }
      return 'No pudimos eliminar la obligación. Revisa los permisos e inténtalo nuevamente.'
    }
    if (!data?.length) return 'La obligación ya no existe o no tienes permiso para eliminarla.'
    refresh()
    return null
  }, [refresh, spaceId])
  const linkPayment = useCallback(async (recurringExpenseId: string, transactionId: string) => {
    if (!supabase) return 'No pudimos vincular el pago.'
    const { error } = await supabase.from('recurring_expense_payments').insert({ recurring_expense_id: recurringExpenseId, year, month, transaction_id: transactionId })
    if (error) {
      const beforeStart = /start month|before the recurring expense start/i.test(error.message)
      return beforeStart
        ? 'El gasto no puede ser de un mes anterior al inicio de la obligación.'
        : 'No pudimos vincular el gasto. Verifica que sea del mismo espacio y período.'
    }
    refresh(); return null
  }, [month, refresh, year])
  const unlinkPayment = useCallback(async (paymentId: string) => {
    if (!supabase) return 'No pudimos desvincular el pago.'
    const { data, error } = await supabase.from('recurring_expense_payments').delete().eq('id', paymentId).select('id')
    if (error || !data?.length) return 'No pudimos desvincular el pago. Es posible que ya no tengas permiso.'
    refresh(); return null
  }, [refresh])
  const saveMonthlyAmount = useCallback(async (recurringExpenseId: string, amount: number | null) => {
    if (!RECURRING_MONTHLY_AMOUNTS_ENABLED) return 'Los importes mensuales aún no están habilitados.'
    if (!supabase || !spaceId) return 'No pudimos guardar el importe de este mes.'
    const expense = state.spaceId === spaceId ? state.expenses.find((item) => item.id === recurringExpenseId) : null
    if (!expense || expense.amount_mode !== 'variable') return 'Solo las obligaciones variables admiten un importe específico por mes.'
    if (RECURRING_END_MONTH_ENABLED && ['not_started', 'ended'].includes(getRecurringApplicability(expense.starts_on, monthValue, expense.ends_on))) return 'Esta obligación no corresponde al mes seleccionado.'
    const current = findRecurringMonthlyAmount(state.monthlyAmounts, recurringExpenseId, monthValue)
    let result: { data: Array<{ recurring_expense_id: string }> | null; error: { code?: string; message: string } | null }
    if (amount === null) {
      if (!current) return null
      result = await supabase.from('recurring_expense_monthly_amounts')
        .delete()
        .eq('recurring_expense_id', recurringExpenseId)
        .eq('year', year)
        .eq('month', month)
        .eq('updated_at', current.updated_at)
        .select('recurring_expense_id')
    } else if (current) {
      result = await supabase.from('recurring_expense_monthly_amounts')
        .update({ planned_amount: amount })
        .eq('recurring_expense_id', recurringExpenseId)
        .eq('year', year)
        .eq('month', month)
        .eq('updated_at', current.updated_at)
        .select('recurring_expense_id')
    } else {
      result = await supabase.from('recurring_expense_monthly_amounts')
        .insert({ recurring_expense_id: recurringExpenseId, year, month, planned_amount: amount })
        .select('recurring_expense_id')
    }
    if (result.error) {
      if (result.error.code === '23505') { refresh(); return 'Otro integrante guardó un importe para este mes. Los datos se actualizarán para que puedas revisarlos.' }
      if (/after payment is linked/i.test(result.error.message)) return 'El importe previsto ya no puede cambiar porque este período tiene un pago vinculado.'
      if (/before the recurring expense start/i.test(result.error.message)) return 'No puedes definir un importe antes del mes de inicio de la obligación.'
      return 'No pudimos guardar el importe de este mes.'
    }
    if (!result.data?.length) { refresh(); return 'El importe cambió en otro dispositivo. Los datos se actualizarán para que puedas revisarlos.' }
    refresh()
    return null
  }, [month, monthValue, refresh, spaceId, state.expenses, state.monthlyAmounts, state.spaceId, year])
  const recordPayments = useCallback(async (payments: RecurringPaymentPayload[]) => {
    if (!supabase) return 'No pudimos registrar los pagos.'
    setIsRecordingPayments(true)
    try {
      const { error } = await supabase.rpc('record_recurring_expense_payments', { p_payments: payments })
      if (error) {
        const migrationMissing = /could not find the function|does not exist/i.test(error.message)
        if (migrationMissing) return 'La función de pagos aún no está aplicada en la base de datos.'
        if (/already paid by credit card/i.test(error.message)) return 'Una obligación ya fue pagada con tarjeta en este período. Actualiza la lista antes de reintentar.'
        if (/already paid for this period/i.test(error.message)) return 'Una obligación ya está pagada en este período. Actualiza la lista antes de reintentar.'
        const beforeStart = /start month|before the recurring expense start/i.test(error.message)
        if (beforeStart) return 'Uno de los pagos es anterior al mes de inicio de su obligación.'
        return 'No pudimos registrar los pagos. Revisa los importes, categorías y fechas e inténtalo nuevamente.'
      }
      return null
    } catch {
      return 'No pudimos registrar los pagos. Revisa la conexión e inténtalo nuevamente.'
    } finally {
      setIsRecordingPayments(false)
    }
  }, [])

  const isCurrentSpace = state.spaceId === spaceId
  return { ...state, expenses: isCurrentSpace ? state.expenses : [], payments: isCurrentSpace ? state.payments : [], monthlyAmounts: isCurrentSpace ? state.monthlyAmounts : [], isLoading: state.isLoading || !isCurrentSpace, isRecordingPayments, validityEnabled: RECURRING_VALIDITY_ENABLED, endMonthEnabled: RECURRING_END_MONTH_ENABLED, monthlyAmountsEnabled: RECURRING_MONTHLY_AMOUNTS_ENABLED, configurationVersionsEnabled: RECURRING_CONFIGURATION_VERSIONS_ENABLED, refresh, reload, createExpense, updateExpense, saveConfiguration, deleteExpense, saveMonthlyAmount, linkPayment, unlinkPayment, recordPayments }
}
