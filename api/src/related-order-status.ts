import { effectiveContractStatusSql } from './labor-workspace-access.js'

export const relatedOrderStatusOptions = ['未下发', '已下发', '已变更', '已撤回'] as const

export function productionRelatedOrderStatusSql(productionRecordIdExpr = 'po.feishu_record_id', productionOrderIdExpr = 'po.id') {
  return `(
    SELECT ${effectiveContractStatusSql}
      FROM production_quotes pq
     WHERE (pq.production_record_id = ${productionRecordIdExpr}
         OR pq.production_order_id = ${productionOrderIdExpr})
       AND pq.deleted_at IS NULL
     ORDER BY pq.updated_at DESC
     LIMIT 1
  )`
}

export function quoteRelatedOrderStatusSql(input: { quoteIdExpr: string; feishuRecordIdExpr: string }) {
  return `(
    SELECT ${effectiveContractStatusSql}
      FROM production_quotes pq
     WHERE pq.deleted_at IS NULL
       AND (
         (${input.feishuRecordIdExpr} IS NOT NULL AND BTRIM(${input.feishuRecordIdExpr}::text) <> ''
           AND NULLIF(BTRIM(pq.payload #>> '{fields,关联报价ID}'), '') = ${input.feishuRecordIdExpr})
         OR EXISTS (
           SELECT 1 FROM production_orders po
            WHERE po.deleted_at IS NULL
              AND po.quote_id = ${input.quoteIdExpr}
              AND (pq.production_record_id = po.feishu_record_id OR pq.production_order_id = po.id)
         )
       )
     ORDER BY pq.updated_at DESC
     LIMIT 1
  )`
}

export function quoteOrderStatusSql(quoteAlias = 'q') {
  return quoteRelatedOrderStatusSql({
    quoteIdExpr: `${quoteAlias}.id`,
    feishuRecordIdExpr: `${quoteAlias}.feishu_record_id`,
  })
}
