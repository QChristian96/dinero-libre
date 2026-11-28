export type ReconciliationState = 'active' | 'reversed' | 'reversal'

export function parseIntegerCents(value: unknown) {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('Unsafe cents value')
    return BigInt(value)
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value)
  throw new Error('Invalid cents value')
}

export function parsePenInputToCents(value: string) {
  const normalized = value.trim().replace(',', '.')
  const match = normalized.match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/)
  if (!match) return null
  const [, sign, whole, decimals = ''] = match
  const cents = BigInt(whole) * 100n + BigInt(decimals.padEnd(2, '0'))
  return sign === '-' ? -cents : cents
}

export function getMonthBounds(monthValue: string) {
  const match = monthValue.match(/^(\d{4})-(\d{2})$/)
  if (!match) throw new Error('Invalid month')
  const year = Number(match[1])
  const month = Number(match[2])
  if (month < 1 || month > 12) throw new Error('Invalid month')
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    start: `${monthValue}-01`,
    end: `${monthValue}-${String(lastDay).padStart(2, '0')}`,
  }
}

export function getReconciliationCutoff(monthValue: string, today: string) {
  const bounds = getMonthBounds(monthValue)
  if (bounds.start > today) return null
  return bounds.end < today ? bounds.end : today
}

export function getReconciliationState(reconciliationId: string, reversalOf: string | null, reversedIds: Set<string>): ReconciliationState {
  if (reversalOf) return 'reversal'
  return reversedIds.has(reconciliationId) ? 'reversed' : 'active'
}

export function createSubmissionGuard() {
  let inFlight = false
  return {
    async run<T>(operation: () => Promise<T>): Promise<{ started: true; value: T } | { started: false }> {
      if (inFlight) return { started: false }
      inFlight = true
      try {
        return { started: true, value: await operation() }
      } finally {
        inFlight = false
      }
    },
  }
}
