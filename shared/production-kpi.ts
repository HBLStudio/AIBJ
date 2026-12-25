export type ProductionKpiCounts = { cad: number; bulk: number; sample: number }
export type ProductionKpiPerson = { id: string | null; name: string }
export type ProductionKpiSalesRow = ProductionKpiPerson & { counts: ProductionKpiCounts }
export type ProductionKpiGroup = ProductionKpiPerson & { counts: ProductionKpiCounts; sales: ProductionKpiSalesRow[] }
export type ProductionKpi = {
  month: string
  generatedAt: string
  totals: ProductionKpiCounts
  groups: ProductionKpiGroup[]
}

const monthFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' })

export function productionKpiMonth(date = new Date()) {
  return monthFormat.format(date).padStart(7, '0')
}

export function isProductionKpiMonth(month: unknown): month is string {
  return typeof month === 'string' && /^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(month)
}

export function shiftProductionKpiMonth(month: string, offset: number) {
  const date = new Date(month + '-01T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + offset)
  return date.toISOString().slice(0, 7)
}

export function productionKpiSkuTotal(counts: ProductionKpiCounts) {
  return counts.bulk + counts.sample
}
