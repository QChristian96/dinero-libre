import { useCallback, useEffect, useState } from 'react'
import { CATEGORY_BUDGETS_ENABLED } from '../lib/features'
import { supabase } from '../lib/supabase'

export type CategoryBudget = {
  id: string
  space_id: string
  year: number
  month: number
  category_id: string
  amount: string | number
  created_by: string
  created_at: string
  updated_at: string
}

type CategoryBudgetState = {
  scope: string
  budgets: CategoryBudget[]
  isLoading: boolean
  error: string | null
}

function getPeriod(monthValue: string) {
  const [year, month] = monthValue.split('-').map(Number)
  return { year, month }
}

function categoryBudgetError(message: string, code?: string) {
  if (code === '42P01' || /relation .* does not exist|schema cache/i.test(message)) {
    return 'La tabla de presupuestos por categoría no está disponible. Aplica la migración 013 y activa VITE_CATEGORY_BUDGETS_ENABLED.'
  }
  return 'No pudimos cargar los presupuestos por categoría de este período.'
}

export function useCategoryBudgets(spaceId: string | null, monthValue: string) {
  const scope = `${spaceId ?? ''}:${monthValue}`
  const [state, setState] = useState<CategoryBudgetState>({ scope: '', budgets: [], isLoading: CATEGORY_BUDGETS_ENABLED, error: null })
  const [requestVersion, setRequestVersion] = useState(0)
  const { year, month } = getPeriod(monthValue)

  useEffect(() => {
    let active = true
    const load = async () => {
      if (!CATEGORY_BUDGETS_ENABLED || !spaceId) {
        if (active) setState({ scope, budgets: [], isLoading: false, error: null })
        return
      }
      if (!supabase) {
        if (active) setState({ scope, budgets: [], isLoading: false, error: 'No se pudo conectar con Supabase.' })
        return
      }

      if (active) setState({ scope, budgets: [], isLoading: true, error: null })
      const { data, error } = await supabase.from('category_budgets')
        .select('id, space_id, year, month, category_id, amount, created_by, created_at, updated_at')
        .eq('space_id', spaceId)
        .eq('year', year)
        .eq('month', month)
        .order('category_id')
      if (!active) return
      if (error) {
        setState({ scope, budgets: [], isLoading: false, error: categoryBudgetError(error.message, error.code) })
        return
      }
      setState({ scope, budgets: (data ?? []) as CategoryBudget[], isLoading: false, error: null })
    }
    void load()
    return () => { active = false }
  }, [month, requestVersion, scope, spaceId, year])

  const refresh = useCallback(() => setRequestVersion((version) => version + 1), [])

  const saveBudget = useCallback(async (categoryId: string, amount: number) => {
    if (!CATEGORY_BUDGETS_ENABLED) return 'Los presupuestos por categoría aún no están habilitados.'
    if (!supabase || !spaceId) return 'Selecciona un espacio antes de configurar el presupuesto.'
    if (state.scope !== scope || state.isLoading || state.error) return 'Cambiaste de espacio o mes. Revisa el período antes de guardar.'
    if (!categoryId) return 'Selecciona una categoría de gasto.'
    if (!Number.isFinite(amount) || amount <= 0) return 'Ingresa un presupuesto mayor que cero.'

    const existing = state.budgets.find((budget) => budget.category_id === categoryId)
    if (existing) {
      const { data, error } = await supabase.from('category_budgets').update({ amount }).eq('id', existing.id).select('id')
      if (error || !data?.length) return 'No pudimos actualizar el presupuesto de esta categoría. Es posible que ya no tengas permiso.'
    } else {
      const { error } = await supabase.from('category_budgets').insert({ space_id: spaceId, year, month, category_id: categoryId, amount })
      if (error?.code === '23505') {
        refresh()
        return 'El presupuesto de esta categoría ya fue configurado por otro miembro. Inténtalo nuevamente para actualizarlo.'
      }
      if (error) return categoryBudgetError(error.message, error.code)
    }
    refresh()
    return null
  }, [month, refresh, scope, spaceId, state, year])

  const deleteBudget = useCallback(async (categoryId: string) => {
    if (!CATEGORY_BUDGETS_ENABLED) return 'Los presupuestos por categoría aún no están habilitados.'
    if (!supabase) return 'No se pudo conectar con Supabase.'
    if (!spaceId || state.scope !== scope || state.isLoading || state.error) return 'Cambiaste de espacio o mes. Revisa el período antes de quitar el presupuesto.'
    const existing = state.budgets.find((budget) => budget.category_id === categoryId)
    if (!existing) return 'No hay presupuesto para eliminar en esta categoría.'
    const { data, error } = await supabase.from('category_budgets').delete().eq('id', existing.id).select('id')
    if (error || !data?.length) return 'No pudimos eliminar el presupuesto de esta categoría. Es posible que ya no tengas permiso.'
    refresh()
    return null
  }, [refresh, scope, spaceId, state])

  const current = state.scope === scope
  return { enabled: CATEGORY_BUDGETS_ENABLED, ...state, budgets: current ? state.budgets : [], isLoading: state.isLoading || !current, refresh, saveBudget, deleteBudget }
}
