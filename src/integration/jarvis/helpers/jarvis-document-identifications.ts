export interface JarvisDocumentIdentification { id: number; code?: string | null; name: string }
const aliases: Record<string, string> = { '31': 'NIT', '13': 'CC', '22': 'CE', '41': 'PA', NIT: 'NIT', CC: 'CC', CE: 'CE', PA: 'PA', PP: 'PA' }
export function documentIdentificationValue(row: JarvisDocumentIdentification): string {
  const code = String(row.code ?? '').trim().toUpperCase()
  return aliases[code] ?? (code || `NEXT:${row.id}`)
}
export function documentIdentificationOptions(rows: JarvisDocumentIdentification[]) {
  return rows.map(row => ({ ...row, value: documentIdentificationValue(row), label: `${row.code ? `${row.code} — ` : ''}${row.name}` }))
    .sort((a, b) => Number(b.value === 'NIT') - Number(a.value === 'NIT'))
}
