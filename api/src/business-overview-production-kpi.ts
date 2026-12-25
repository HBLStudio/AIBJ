import type { Pool } from 'pg'
import {
  productionKpiMonth, productionKpiSkuTotal,
  type ProductionKpi, type ProductionKpiCounts, type ProductionKpiGroup, type ProductionKpiSalesRow,
} from '../../shared/production-kpi.js'
import { productionVoidedSql, productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { productionTimelinessTimes, type ProductionTimelinessEvent } from '../../shared/production-timeliness.js'
import { productionListOrderTypeSql, productionListSkuSql } from './production-order-list-query.js'
import { progressQuoteJoinSql } from './production-progress-query.js'
import { productionTimelinessEventsSql } from './production-timeliness-query.js'
import { testRecordListSql } from './test-record-scope.js'

const followerId = "COALESCE(po.handler_union_id, NULLIF(BTRIM(po.payload->>'handlerId'), ''))"

// Select orders with a possible event in the requested month, then read the
// full event history so a later return or new confirmation can supersede it.
const productionKpiSql = `
WITH candidate_orders AS (
  SELECT DISTINCT a.entity_id
  FROM audit_logs a
  WHERE a.entity_type = 'production_order'
    AND split_part(a.action, ':', 1) IN ('production_order.confirm_cad', 'production_order.confirm_supplier')
    AND a.created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Shanghai')
    AND a.created_at < (($1::date + INTERVAL '1 month') AT TIME ZONE 'Asia/Shanghai')
)
SELECT po.id, ${productionListSkuSql} AS sku, ${productionListOrderTypeSql} AS order_type,
       ${followerId} AS follower_id, follower.name AS follower_name,
       po.salesperson_union_id AS sales_id, salesperson.name AS sales_name,
       ${productionTimelinessEventsSql} AS events
FROM candidate_orders candidate
JOIN production_orders po ON po.id = candidate.entity_id
LEFT JOIN quotes q ON q.id = po.quote_id
LEFT JOIN users follower ON follower.feishu_union_id = ${followerId}
LEFT JOIN users salesperson ON salesperson.feishu_union_id = po.salesperson_union_id
${progressQuoteJoinSql}
WHERE po.deleted_at IS NULL AND ${productionWorkspaceVisibleSql('po')} AND NOT ${productionVoidedSql('po')}
  AND ${testRecordListSql('po')} AND ${testRecordListSql('q')} AND NOT COALESCE(current_pq.is_test, false)`

type ProductionKpiOrder = {
  id: string
  sku: string
  order_type: string
  follower_id: string | null
  follower_name: string | null
  sales_id: string | null
  sales_name: string | null
  events: ProductionTimelinessEvent[]
}

type Metric = keyof ProductionKpiCounts
type Completion = { order: ProductionKpiOrder; timestamp: number }

function emptyCounts(): ProductionKpiCounts {
  return { cad: 0, bulk: 0, sample: 0 }
}

function personName(id: string | null, name: string | null) {
  return name?.trim() || (id ? '未命名' : '未分配')
}

function comparePeople(left: ProductionKpiSalesRow, right: ProductionKpiSalesRow) {
  return productionKpiSkuTotal(right.counts) - productionKpiSkuTotal(left.counts)
    || right.counts.cad - left.counts.cad
    || left.name.localeCompare(right.name, 'zh-CN')
    || (left.id ?? '').localeCompare(right.id ?? '')
}

export async function loadProductionKpi(db: Pick<Pool, 'query'>, month: string, now: Date): Promise<ProductionKpi> {
  const { rows } = await db.query<ProductionKpiOrder>(productionKpiSql, [month + '-01'])
  const completions: Record<Metric, Map<string, Completion>> = { cad: new Map(), bulk: new Map(), sample: new Map() }

  for (const order of rows) {
    const sku = order.sku.trim().toUpperCase()
    if (!sku) continue
    const times = productionTimelinessTimes(order.events)
    const record = (metric: Metric, at: string | null) => {
      if (!at) return
      const timestamp = Date.parse(at)
      if (timestamp > now.getTime() || productionKpiMonth(new Date(timestamp)) !== month) return
      const previous = completions[metric].get(sku)
      if (!previous || timestamp > previous.timestamp || (timestamp === previous.timestamp && order.id > previous.order.id)) {
        completions[metric].set(sku, { order, timestamp })
      }
    }
    record('cad', times.cadConfirmedAt)
    if (order.order_type === '大货') record('bulk', times.supplierConfirmedAt)
    if (order.order_type === '样品') record('sample', times.supplierConfirmedAt)
  }

  const totals = emptyCounts()
  const grouped = new Map<string | null, Omit<ProductionKpiGroup, 'sales'> & { sales: Map<string | null, ProductionKpiSalesRow> }>()
  for (const metric of ['cad', 'bulk', 'sample'] as const) {
    totals[metric] = completions[metric].size
    for (const { order } of completions[metric].values()) {
      let group = grouped.get(order.follower_id)
      if (!group) {
        group = { id: order.follower_id, name: personName(order.follower_id, order.follower_name), counts: emptyCounts(), sales: new Map() }
        grouped.set(group.id, group)
      }
      let sales = group.sales.get(order.sales_id)
      if (!sales) {
        sales = { id: order.sales_id, name: personName(order.sales_id, order.sales_name), counts: emptyCounts() }
        group.sales.set(sales.id, sales)
      }
      group.counts[metric] += 1
      sales.counts[metric] += 1
    }
  }
  const groups = [...grouped.values()].sort(comparePeople).map((group) => ({
    ...group, sales: [...group.sales.values()].sort(comparePeople),
  }))
  return { month, generatedAt: now.toISOString(), totals, groups }
}
