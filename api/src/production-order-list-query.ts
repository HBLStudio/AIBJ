import { fieldTypesFromExpressions, type ColumnFilterExpression } from './list-column-filters.js'
import { relatedOrderStatusOptions } from './related-order-status.js'

export function productionCurrentQuoteLateralSql(orderAlias = 'po') {
  return `LEFT JOIN LATERAL (
           SELECT COUNT(*) > 1 AS ambiguous,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(pq.id))[1] END AS id,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(pq.contract_status))[1] END AS contract_status,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(pq.effective_quoter_union_id))[1] END AS effective_quoter_union_id,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(pq.purchaser_union_id))[1] END AS purchaser_union_id
             FROM production_quotes pq
            WHERE pq.deleted_at IS NULL
              AND (
                pq.production_order_id = ${orderAlias}.id
                OR (
                  NOT EXISTS (
                    SELECT 1 FROM production_quotes direct_pq
                     WHERE direct_pq.production_order_id = ${orderAlias}.id AND direct_pq.deleted_at IS NULL
                  )
                  AND ${orderAlias}.feishu_record_id IS NOT NULL
                  AND pq.production_record_id = ${orderAlias}.feishu_record_id
                )
              )
         ) current_pq ON true`
}

export const productionListFromSql = `production_orders po
         LEFT JOIN quotes q ON q.id = po.quote_id
         ${productionCurrentQuoteLateralSql('po')}
         LEFT JOIN users follower ON follower.feishu_union_id = COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', ''))
         LEFT JOIN users sales ON sales.feishu_union_id = po.salesperson_union_id`

export const productionRelatedQuoteStatusSql = 'current_pq.contract_status'
export const productionRelatedQuoteAmbiguousSql = 'COALESCE(current_pq.ambiguous, false)'

export const productionListSkuSql = `COALESCE(NULLIF(BTRIM(po.sku), ''), NULLIF(BTRIM(po.payload->>'sku'), ''), NULLIF(BTRIM(q.payload #>> '{fields,SKU}'), ''), '')`
export const productionListSkuSourceSql = `CASE WHEN NULLIF(BTRIM(po.sku), '') IS NOT NULL THEN 'production_order' WHEN NULLIF(BTRIM(po.payload->>'sku'), '') IS NOT NULL THEN 'production_payload' WHEN NULLIF(BTRIM(q.payload #>> '{fields,SKU}'), '') IS NOT NULL THEN 'related_quote' ELSE 'none' END`

export const productionSyncStatusSql = `CASE WHEN po.payload->>'productionFlow' = 'local' OR po.payload->>'origin' = 'test' THEN 'local_only' ELSE po.sync_status END`

export const productionListMabangOrderSql = `COALESCE(NULLIF(BTRIM(po.payload->>'mabangOrder'), ''), NULLIF(BTRIM(po.payload #>> '{fields,马帮订单}'), ''), '')`

export const productionListRequirementsSql = `COALESCE(NULLIF(BTRIM(po.payload->>'productionRequirements'), ''), NULLIF(BTRIM(q.payload #>> '{fields,产品描述}'), ''), '')`

export const productionListOrderTypeSql = `COALESCE(po.order_type,
    CASE
      WHEN po.payload->'orderType' @> '"大货"'::jsonb OR po.payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
      WHEN po.payload->'orderType' @> '"样品"'::jsonb OR po.payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
    END, '')`

export function productionStatusSql(alias = 'po') {
  return `COALESCE(NULLIF(BTRIM(${alias}.workflow_status), ''), CASE WHEN ${alias}.handler_union_id IS NULL THEN '待指派跟单员' ELSE '待提交CAD' END)`
}

export const productionCreateMethodLabelSql = `CASE po.create_method
    WHEN 'manual' THEN '手工新建'
    WHEN 'excel' THEN 'Excel 直建'
    WHEN 'price_increase' THEN '涨价'
    WHEN 'sample_to_bulk' THEN '样品转大货'
    ELSE '报价系统'
  END`

export const productionColumnFilterExpressions = {
  mabangOrder: { expression: productionListMabangOrderSql, type: 'text' },
  sku: { expression: productionListSkuSql, type: 'text' },
  productionRequirements: { expression: productionListRequirementsSql, type: 'text' },
  orderType: { expression: productionListOrderTypeSql, type: 'select' },
  status: { expression: productionStatusSql(), type: 'select' },
  orderStatus: { expression: `CASE WHEN ${productionRelatedQuoteAmbiguousSql} THEN '关联工费记录不唯一' ELSE COALESCE(${productionRelatedQuoteStatusSql}, '') END`, type: 'select', options: [...relatedOrderStatusOptions, '关联工费记录不唯一'] },
  cadResult: { expression: `COALESCE(po.cad_result, '')`, type: 'select' },
  sampleResult: { expression: `COALESCE(po.sample_result, '')`, type: 'select' },
  handler: { expression: `COALESCE(follower.name, '')`, type: 'select' },
  salesperson: { expression: `COALESCE(sales.name, '')`, type: 'select' },
  createMethod: { expression: productionCreateMethodLabelSql, type: 'select' },
  createdAt: { expression: 'po.created_at', type: 'date' },
  recordId: { expression: `COALESCE(po.feishu_record_id, po.id::text)`, type: 'text' },
  image: {
    expression: `CASE WHEN jsonb_typeof(po.payload->'productImages') = 'array' AND jsonb_array_length(COALESCE(po.payload->'productImages', '[]'::jsonb)) > 0 THEN '1' ELSE '' END`,
    type: 'image',
  },
} as const satisfies Record<string, ColumnFilterExpression>

export const productionColumnFilterFieldTypes = fieldTypesFromExpressions(productionColumnFilterExpressions)

export const productionSortExpressions: Record<string, string> = {
  mabangOrder: productionListMabangOrderSql,
  sku: productionListSkuSql,
  productionRequirements: productionListRequirementsSql,
  orderType: productionListOrderTypeSql,
  status: productionStatusSql(),
  orderStatus: `CASE WHEN ${productionRelatedQuoteAmbiguousSql} THEN '关联工费记录不唯一' ELSE COALESCE(${productionRelatedQuoteStatusSql}, '') END`,
  cadResult: 'po.cad_result',
  sampleResult: 'po.sample_result',
  handler: 'follower.name',
  salesperson: 'sales.name',
  createMethod: productionCreateMethodLabelSql,
  createdAt: 'po.created_at',
  recordId: 'COALESCE(po.feishu_record_id, po.id::text)',
}
