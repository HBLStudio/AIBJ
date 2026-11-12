import { effectiveContractStatusSql } from './labor-workspace-access.js'
import { quoteDesignSalespersonSql } from './quote-design-view.js'

export const relatedOrderStatusOptions = [
  '未下发供应商',
  '已下发供应商',
  '合同已变更',
  '撤回工费审核',
  '工费报价处理中',
  '工费待审核',
  '工费审核通过',
  '工费退回报价',
  '工费退回跟单',
  '已下生产单',
] as const

export const relatedContractStatusOptions = [
  '未下发供应商',
  '已下发供应商',
  '合同已变更',
  '撤回工费审核',
] as const

export const relatedContractStatusSql = `CASE ${effectiveContractStatusSql}
  WHEN '已下发' THEN '已下发供应商'
  WHEN '已变更' THEN '合同已变更'
  WHEN '已撤回' THEN '撤回工费审核'
  ELSE '未下发供应商'
END`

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

export function quoteCategorySummarySql(whereSql: string, includeStatuses = false) {
  return `WITH scoped_quotes AS (
         SELECT q.id, q.feishu_record_id, q.payload${includeStatuses ? ', q.status' : ''}
           FROM quotes q
          WHERE ${whereSql}
       ), related_status_candidates AS (
         SELECT q.id AS quote_id, pq.contract_status, pq.updated_at, pq.id AS production_quote_id
           FROM scoped_quotes q
           JOIN production_quotes pq
             ON pq.deleted_at IS NULL
            AND q.feishu_record_id IS NOT NULL
            AND BTRIM(q.feishu_record_id::text) <> ''
            AND NULLIF(BTRIM(pq.payload #>> '{fields,关联报价ID}'), '') = q.feishu_record_id
         UNION ALL
         SELECT q.id AS quote_id, pq.contract_status, pq.updated_at, pq.id AS production_quote_id
           FROM scoped_quotes q
           JOIN production_orders po ON po.deleted_at IS NULL AND po.quote_id = q.id
           JOIN production_quotes pq
             ON pq.deleted_at IS NULL
            AND pq.production_order_id = po.id
         UNION ALL
         SELECT q.id AS quote_id, pq.contract_status, pq.updated_at, pq.id AS production_quote_id
           FROM scoped_quotes q
           JOIN production_orders po ON po.deleted_at IS NULL AND po.quote_id = q.id
           JOIN production_quotes pq
             ON pq.deleted_at IS NULL
            AND po.feishu_record_id IS NOT NULL
            AND pq.production_record_id = po.feishu_record_id
       ), latest_related_status AS (
         SELECT DISTINCT ON (quote_id)
                quote_id,
                COALESCE(NULLIF(BTRIM(contract_status), ''), '未下发') AS contract_status
           FROM related_status_candidates
          ORDER BY quote_id, updated_at DESC, production_quote_id DESC
       ), ordered_quotes AS (
         SELECT DISTINCT po.quote_id
           FROM production_orders po
          WHERE po.deleted_at IS NULL
            AND po.quote_id IS NOT NULL
       )
       SELECT COUNT(*)::text AS all,
              COUNT(*) FILTER (WHERE q.payload #>> '{fields,识别状态}' = '识别中')::text AS recognizing,
              COUNT(*) FILTER (WHERE COALESCE(rs.contract_status, '未下发') = '已下发')::text AS sent,
              COUNT(*) FILTER (WHERE NULLIF(BTRIM(q.payload #>> '{fields,旧系统ID}'), '') IS NOT NULL)::text AS legacy_import,
              COUNT(*) FILTER (WHERE oq.quote_id IS NOT NULL)::text AS production_ordered,
              COUNT(*) FILTER (WHERE ${quoteDesignSalespersonSql()})::text AS design${includeStatuses ? `,
              (SELECT COALESCE(jsonb_object_agg(status, total), '{}'::jsonb)
                 FROM (SELECT status, COUNT(*)::text AS total FROM scoped_quotes GROUP BY status) status_counts) AS status_counts` : ''}
         FROM scoped_quotes q
         LEFT JOIN latest_related_status rs ON rs.quote_id = q.id
         LEFT JOIN ordered_quotes oq ON oq.quote_id = q.id`
}

// Resolve latest related labor/contract statuses once for the whole quote set.
function allQuoteRelatedStatusRowsSql() {
  return `SELECT DISTINCT ON (quote_id) quote_id, contract_status, labor_status
    FROM (
      SELECT linked_quote.id AS quote_id, pq.contract_status, pq.labor_status, pq.updated_at, pq.id
        FROM production_quotes pq
        JOIN quotes linked_quote ON linked_quote.feishu_record_id = NULLIF(BTRIM(pq.payload #>> '{fields,关联报价ID}'), '')
       WHERE pq.deleted_at IS NULL AND linked_quote.deleted_at IS NULL
      UNION ALL
      SELECT po.quote_id, pq.contract_status, pq.labor_status, pq.updated_at, pq.id
        FROM production_orders po
        JOIN production_quotes pq ON pq.production_order_id = po.id AND pq.deleted_at IS NULL
       WHERE po.deleted_at IS NULL
      UNION ALL
      SELECT po.quote_id, pq.contract_status, pq.labor_status, pq.updated_at, pq.id
        FROM production_orders po
        JOIN production_quotes pq ON pq.production_record_id = po.feishu_record_id AND pq.deleted_at IS NULL
       WHERE po.deleted_at IS NULL AND po.feishu_record_id IS NOT NULL
    ) candidates
    ORDER BY quote_id, updated_at DESC, id DESC`
}

export function quoteSentFilterSql() {
  return `q.id IN (SELECT related.quote_id FROM (${allQuoteRelatedStatusRowsSql()}) related
    WHERE COALESCE(NULLIF(BTRIM(related.contract_status), ''), '未下发') = '已下发')`
}

export function quoteOrderStatusFilterSql(valuesSql: string) {
  return `q.id IN (
    SELECT candidate.id FROM quotes candidate
      LEFT JOIN (${allQuoteRelatedStatusRowsSql()}) pq ON pq.quote_id = candidate.id
     WHERE candidate.deleted_at IS NULL
       AND ${relatedLaborStatusSql(quoteHasProductionOrderSql('candidate'))} = ANY(${valuesSql}::text[])
  )`
}

function relatedLaborStatusSql(hasProductionOrderSql?: string) {
  return `CASE
    WHEN COALESCE(NULLIF(BTRIM(pq.contract_status), ''), '未下发') = '已下发' THEN '已下发供应商'
    WHEN COALESCE(NULLIF(BTRIM(pq.contract_status), ''), '未下发') = '已变更' THEN '合同已变更'
    WHEN COALESCE(NULLIF(BTRIM(pq.contract_status), ''), '未下发') = '已撤回' THEN '撤回工费审核'
    ${hasProductionOrderSql ? `WHEN ${hasProductionOrderSql} THEN '已下生产单'` : ''}
    WHEN pq.labor_status = '报价处理' THEN '工费报价处理中'
    WHEN pq.labor_status = '老板审核' THEN '工费待审核'
    WHEN pq.labor_status = '审核通过' THEN '工费审核通过'
    WHEN pq.labor_status = '退回报价' THEN '工费退回报价'
    WHEN pq.labor_status = '退回跟单' THEN '工费退回跟单'
    ELSE '未下发供应商' END`
}

export function quoteHasProductionOrderSql(quoteAlias = 'q') {
  return `EXISTS (
    SELECT 1 FROM production_orders po
     WHERE po.deleted_at IS NULL AND po.quote_id = ${quoteAlias}.id
  )`
}

export function quoteOrderStatusSql(quoteAlias = 'q') {
  const hasProductionOrder = quoteHasProductionOrderSql(quoteAlias)
  const latestLaborStatus = quoteRelatedLaborStatusSql({
    quoteIdExpr: `${quoteAlias}.id`,
    feishuRecordIdExpr: `${quoteAlias}.feishu_record_id`,
  }, hasProductionOrder)
  return `COALESCE(${latestLaborStatus}, CASE
    WHEN ${hasProductionOrder} THEN '已下生产单'
    ELSE '未下发供应商'
  END)`
}

export function quoteRelatedLaborStatusSql(input: { quoteIdExpr: string; feishuRecordIdExpr: string }, hasProductionOrderSql?: string) {
  return `(
    WITH related AS (
      SELECT pq.id, pq.updated_at, pq.contract_status, pq.labor_status
        FROM production_quotes pq
       WHERE pq.deleted_at IS NULL
         AND ${input.feishuRecordIdExpr} IS NOT NULL
         AND BTRIM(${input.feishuRecordIdExpr}::text) <> ''
         AND NULLIF(BTRIM(pq.payload #>> '{fields,关联报价ID}'), '') = ${input.feishuRecordIdExpr}
      UNION ALL
      SELECT pq.id, pq.updated_at, pq.contract_status, pq.labor_status
        FROM production_orders po
        JOIN production_quotes pq ON pq.production_order_id = po.id AND pq.deleted_at IS NULL
       WHERE po.deleted_at IS NULL AND po.quote_id = ${input.quoteIdExpr}
      UNION ALL
      SELECT pq.id, pq.updated_at, pq.contract_status, pq.labor_status
        FROM production_orders po
        JOIN production_quotes pq ON pq.production_record_id = po.feishu_record_id AND pq.deleted_at IS NULL
       WHERE po.deleted_at IS NULL AND po.quote_id = ${input.quoteIdExpr}
         AND po.feishu_record_id IS NOT NULL
    )
    SELECT ${relatedLaborStatusSql(hasProductionOrderSql)}
      FROM related pq
     ORDER BY pq.updated_at DESC, pq.id DESC
     LIMIT 1
  )`
}
