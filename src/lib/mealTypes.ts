export type MealType = 'home' | 'prepared'

export const MEAL_TYPE_OPTIONS: Array<{ value: MealType; label: string; shortLabel: string }> = [
  { value: 'home', label: 'Comida en casa', shortLabel: 'Casa' },
  { value: 'prepared', label: 'Preparada / fuera', shortLabel: 'Fuera' },
]

export function normalizeMealType(value: unknown): MealType | null {
  return value === 'home' || value === 'prepared' ? value : null
}

export function getMealTypeLabel(value: MealType | null | undefined) {
  return MEAL_TYPE_OPTIONS.find((option) => option.value === value)?.label ?? null
}

export function getMealTypeShortLabel(value: MealType | null | undefined) {
  return MEAL_TYPE_OPTIONS.find((option) => option.value === value)?.shortLabel ?? null
}
