// Configuraciones efectivas sin modificar registros históricos.
export type RecurringConfigurationVersion = {
  id: string
  recurring_expense_id: string
  effective_month: string
  scope: 'month' | 'future'
  name: string
  planned_amount: string | number
  due_day: number
  updated_at: string
}

export function resolveRecurringConfiguration<T extends {
  id: string
  name: string
  planned_amount: string | number
  due_day: number
}>(expense: T, versions: RecurringConfigurationVersion[], month: string): T {
  // Orden: la excepción de un mes prevalece; de lo contrario, la última
  // configuración efectiva "desde" ese mes. La base queda para meses antiguos.
  const applicable = versions.filter((version) =>
    version.recurring_expense_id === expense.id && (
      version.scope === 'month'
        ? version.effective_month.slice(0, 7) === month
        : version.effective_month.slice(0, 7) <= month
    ),
  )
  const currentOverride = applicable.find((version) => version.scope === 'month')
  const latestFuture = applicable
    .filter((version) => version.scope === 'future')
    .sort((a, b) => b.effective_month.localeCompare(a.effective_month))[0]
  const chosen = currentOverride ?? latestFuture
  return chosen ? {
    ...expense,
    name: chosen.name,
    planned_amount: chosen.planned_amount,
    due_day: chosen.due_day,
  } : expense
}
