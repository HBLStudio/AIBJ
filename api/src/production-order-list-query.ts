import { fieldTypesFromExpressions, type ColumnFilterExpression } from './list-column-filters.js'
import { relatedOrderStatusOptions } from './related-order-status.js'

export const productionListFromSql = `production_orders po
         LEFT JOIN quotes q ON q.id = po.quote_id
         LEFT JOIN users follower ON follower.feishu_union_id = COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', ''))
         LEFT JOIN users sales ON sales.feishu_union_id = po.salesperson_union_id`

export const productionRelatedQuoteStatusSql = `(
  SELECT pq.contract_status
    FROM production_quotes pq
   WHERE (pq.production_record_id = po.feishu_record_id OR pq.production_order_id = po.id)
     AND pq.deleted_at IS NULL
   ORDER BY pq.updated_at DESC, pq.id DESC
   LIMIT 1
)`

export const productionListSkuSql = `COALESCE(NULLIF(BTRIM(po.sku), ''), NULLIF(BTRIM(po.payload->>'sku'), ''), NULLIF(BTRIM(q.payload #>> '{fields,SKU}'), ''), '')`

export const productionListMabangOrderSql = `COALESCE(NULLIF(BTRIM(po.payload->>'mabangOrder'), ''), NULLIF(BTRIM(po.payload #>> '{fields,马帮订单}'), ''), '')`

export const productionListRequirementsSql = `COALESCE(NULLIF(BTRIM(po.payload->>'productionRequirements'), ''), NULLIF(BTRIM(q.payload #>> '{fields,产品描述}'), ''), '')`

export const productionListOrderTypeSql = `COALESCE(po.order_type,
    CASE
      WHEN po.payload->'orderType' @> '"大货"'::jsonb OR po.payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
      WHEN po.payload->'orderType' @> '"样品"'::jsonb OR po.payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
    END, '')`

export function productionStatusSql(alias = 'po') {
  return `COALESCE(NULLIF(BTRIM(${alias}.workflow_status), ''), '待提交CAD')`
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
  orderStatus: { expression: `COALESCE(${productionRelatedQuoteStatusSql}, '')`, type: 'select', options: relatedOrderStatusOptions },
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
  orderStatus: `COALESCE(${productionRelatedQuoteStatusSql}, '')`,
  cadResult: 'po.cad_result',
  sampleResult: 'po.sample_result',
  handler: 'follower.name',
  salesperson: 'sales.name',
  createMethod: productionCreateMethodLabelSql,
  createdAt: 'po.created_at',
  recordId: 'COALESCE(po.feishu_record_id, po.id::text)',
}
