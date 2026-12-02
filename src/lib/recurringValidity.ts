export type RecurringApplicability = 'applies' | 'not_started' | 'ended' | 'unknown'

export function monthToStartDate(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null
  return `${month}-01`
}

export function startDateToMonth(startsOn: string | null | undefined) {
  if (!startsOn || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(startsOn)) return null
  return startsOn.slice(0, 7)
}

export function getRecurringApplicability(startsOn: string | null | undefined, month: string, endsOn?: string | null): RecurringApplicability {
  const startMonth = startDateToMonth(startsOn)
  const endMonth = startDateToMonth(endsOn)
  if (startMonth && month < startMonth) return 'not_started'
  if (endMonth && month > endMonth) return 'ended'
  return startMonth ? 'applies' : 'unknown'
}

export function getEarliestPaymentMonth(payments: Array<{ year: number; month: number }>) {
  let earliest: string | null = null
  for (const payment of payments) {
    const value = `${payment.year}-${String(payment.month).padStart(2, '0')}`
    if (!earliest || value < earliest) earliest = value
  }
  return earliest
}

export function formatStartMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  if (!year || !monthNumber) return month
  return new Date(year, monthNumber - 1, 1, 12).toLocaleDateString('es-PE', { month: 'short', year: 'numeric' })
}
