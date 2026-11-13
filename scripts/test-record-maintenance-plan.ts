import { isTestRecord } from '../shared/test-records.js'

export type BusinessRow = { id: string; payload?: unknown; [field: string]: unknown }
export type TestRecordInventory = {
  quotes: BusinessRow[]
  production_orders: BusinessRow[]
  production_quotes: BusinessRow[]
}
export type TestRecordMaintenancePlan = Record<keyof TestRecordInventory, string[]>

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function relatedId(row: BusinessRow) {
  const value = object(object(row.payload).fields).关联报价ID
  const item = Array.isArray(value) ? value[0] : value
  return typeof item === 'string' ? item : typeof object(item).text === 'string' ? object(item).text as string : null
}

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function buildTestRecordMaintenancePlan(inventory: TestRecordInventory): TestRecordMaintenancePlan {
  const marked = Object.fromEntries(Object.entries(inventory).map(([table, rows]) =>
    [table, new Set(rows.filter(isTestRecord).map(row => row.id))])) as Record<keyof TestRecordInventory, Set<string>>
  const quoteIds = new Set(inventory.quotes.filter(row => marked.quotes.has(row.id))
    .flatMap(row => [row.id, row.feishu_record_id].filter(nonblank)))
  let changed = true
  while (changed) {
    changed = false
    const mark = (table: keyof TestRecordInventory, row: BusinessRow) => {
      if (!marked[table].has(row.id)) { marked[table].add(row.id); changed = true }
    }
    const ordersByExternalId = new Set(inventory.production_orders.filter(row => marked.production_orders.has(row.id))
      .map(row => row.feishu_record_id).filter(nonblank))
    for (const order of inventory.production_orders) {
      if (marked.quotes.has(String(order.quote_id)) || marked.production_orders.has(String(order.source_production_order_id))) {
        mark('production_orders', order)
      }
    }
    for (const labor of inventory.production_quotes) {
      if (marked.production_orders.has(String(labor.production_order_id))
        || (nonblank(labor.production_record_id) && ordersByExternalId.has(labor.production_record_id))
        || marked.production_quotes.has(String(labor.source_production_quote_id))
        || (nonblank(relatedId(labor)) && quoteIds.has(relatedId(labor)!))) mark('production_quotes', labor)
      if (marked.production_quotes.has(labor.id)) {
        for (const order of inventory.production_orders) {
          if (order.id === labor.production_order_id
            || (nonblank(labor.production_record_id) && order.feishu_record_id === labor.production_record_id)) mark('production_orders', order)
        }
      }
    }
  }
  return Object.fromEntries(Object.entries(marked).map(([table, ids]) => [table, [...ids].sort()])) as TestRecordMaintenancePlan
}
