export const MEKANO_FIXED_FIELDS = {
  seller: 'NA', costCenter: 'C1', userCode: 'SUPERVISOR',
  conditionedPercentage: 0, conditionedValue: 0,
  quantityIn: 1, quantityOut: 0, gross: 0,
} as const

export function mekanoDueDate(issueDate: string | null): string | null {
  if (!issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) return null
  const date = new Date(`${issueDate}T00:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== issueDate) return null
  date.setUTCDate(date.getUTCDate() + 30)
  return date.toISOString().slice(0, 10)
}

export const mekanoPartyNit = (value: string) => String(value ?? '').trim().split('-')[0].replace(/\D/g, '')
