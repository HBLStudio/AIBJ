import type { Pool } from 'pg'
import { productionWorkspaceVisibleSql, productionVoidSql } from '../../shared/production-workspace-views.js'
import { testRecordSql } from './test-record-scope.js'
import { productionBusinessRequirementsSql, productionFollowerRequirementsSql, productionFollowerSkuSql, productionListOrderTypeSql } from './production-order-list-query.js'
import { progressDue, validateProgressDate } from './production-progress-rules.js'

// Same direct-then-external unique association as the production workspace, without unrelated history reads.
export const progressQuoteJoinSql = `LEFT JOIN LATERAL (
  SELECT CASE WHEN count(*) = 1 THEN (array_agg(pq.id))[1] END AS id, count(*) > 1 AS ambiguous,
    bool_or(${testRecordSql('pq')}) AS is_test
  FROM production_quotes pq WHERE pq.deleted_at IS NULL AND
    (pq.production_order_id = po.id OR (po.feishu_record_id IS NOT NULL AND pq.production_record_id = po.feishu_record_id
      AND NOT EXISTS (SELECT 1 FROM production_quotes direct WHERE direct.production_order_id = po.id AND direct.deleted_at IS NULL)))
) current_pq ON true`

// Intentionally independent from legacy list completion: contract issuance does not finish bulk production.
export const progressOpenSql = `po.deleted_at IS NULL AND ${productionWorkspaceVisibleSql('po')}
  AND ${productionListOrderTypeSql} IN ('样品', '大货') AND NOT ${productionVoidSql('po')}
  AND COALESCE(po.workflow_status, '') <> '已完成' AND COALESCE(po.shipped, '') <> '已发货'
  AND COALESCE(po.sample_result, '') <> '入库发货'
  AND NOT ${testRecordSql('po')} AND NOT COALESCE(current_pq.is_test, false) AND NOT current_pq.ambiguous`

export type ProgressRow = {
  id: string; handler: string; follower: string; sales: string; supplier: string; sku: string; type: string
  payload: Record<string, unknown>; started_at: Date; days: number; business_requirements: string; follower_requirements: string
}
export type ProgressRequirementsSource = 'business' | 'follower'

export async function loadProgressRows(db: Pick<Pool, 'query'>, date: string, source: ProgressRequirementsSource,
  options: { orderIds?: string[]; recipient?: string } = {}): Promise<ProgressRow[]> {
  validateProgressDate(date)
  if (options.orderIds && !options.orderIds.length) return []
  const result = await db.query<ProgressRow>(`SELECT po.id,
    COALESCE(NULLIF(BTRIM(po.handler_union_id), ''), NULLIF(BTRIM(po.payload->>'handlerId'), '')) AS handler,
    follower.name AS follower, COALESCE(sales.name, '') AS sales,
    COALESCE(po.payload->>'supplier', '') AS supplier, ${productionFollowerSkuSql} AS sku,
    ${productionListOrderTypeSql} AS type,
    (CASE WHEN po.payload ? 'orderQuantity' THEN jsonb_build_object('orderQuantity', po.payload->'orderQuantity') ELSE '{}'::jsonb END
      || jsonb_build_object('fields', jsonb_build_object('采购下单完成的时间', po.payload #> '{fields,采购下单完成的时间}')
        || CASE WHEN po.payload->'fields' ? '下单数量' THEN jsonb_build_object('下单数量', po.payload #> '{fields,下单数量}') ELSE '{}'::jsonb END
        || CASE WHEN po.payload->'fields' ? E'下单\\n数量' THEN jsonb_build_object(E'下单\\n数量', po.payload->'fields'->E'下单\\n数量') ELSE '{}'::jsonb END)) AS payload,
    ps.started_at,
    ($1::date - (ps.started_at AT TIME ZONE 'Asia/Shanghai')::date)::int AS days,
    ${productionBusinessRequirementsSql} AS business_requirements, ${productionFollowerRequirementsSql} AS follower_requirements
    FROM production_progress_starts ps JOIN production_orders po ON po.id = ps.production_order_id
    ${progressQuoteJoinSql}
    LEFT JOIN quotes q ON q.id = po.quote_id
    JOIN users follower ON follower.feishu_union_id = COALESCE(NULLIF(BTRIM(po.handler_union_id), ''), NULLIF(BTRIM(po.payload->>'handlerId'), '')) AND follower.is_active = true
    LEFT JOIN users sales ON sales.feishu_union_id = po.salesperson_union_id
    WHERE ${progressOpenSql} AND ps.started_at < (($1::date - 5)::timestamp AT TIME ZONE 'Asia/Shanghai')
      AND ($2::uuid[] IS NULL OR po.id = ANY($2::uuid[]))
      AND ($3::text IS NULL OR follower.feishu_union_id = $3)
    ORDER BY follower.name, ps.started_at, po.id`, [date, options.orderIds ?? null, options.recipient ?? null])
  return result.rows.filter(row => progressDue(row.type, source === 'business' ? row.business_requirements : row.follower_requirements, row.days))
}
