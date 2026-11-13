import { payloadFieldTextSql } from './labor-list-query.js'
import { personUnionIdSql } from './quote-store-records.js'
import { testRecordListSql } from './test-record-scope.js'
import { overviewRegularLaborSql } from './business-overview-test-scope.js'

const notDeletedQuote = `q.deleted_at IS NULL AND ${testRecordListSql('q')} AND COALESCE(q.payload #>> '{fields,删除标记}', '') IS DISTINCT FROM '已删除'`
const relatedQuoteIdSql = `NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', '关联报价ID')}), '')`
const relatedQuoteJoin = `LEFT JOIN LATERAL (
  SELECT q.payload
    FROM quotes q
   WHERE q.deleted_at IS NULL
     AND ${testRecordListSql('q')}
     AND q.feishu_record_id = ${relatedQuoteIdSql}
   ORDER BY q.updated_at DESC, q.id DESC
   LIMIT 1
) related_quote ON true`
const laborSalesUnionSql = `COALESCE(${personUnionIdSql('业务员', 'related_quote')}, ${personUnionIdSql('业务员', 'pq')}, '')`
const laborSalesNameSql = `COALESCE(u.name, NULLIF(BTRIM(related_quote.payload #>> '{fields,业务员,0,name}'), ''), NULLIF(BTRIM(pq.payload #>> '{fields,业务员,0,name}'), ''), '未分配')`

function skuGrainSql(eventsSql: string, totalAlias: string) {
  return `
WITH sku_events AS (
${eventsSql}
)
SELECT grain,
       union_id,
       MAX(name) AS name,
       MAX(avatar_url) AS avatar_url,
       COUNT(DISTINCT entity_id)::int AS ${totalAlias}
  FROM (
    SELECT to_char(day, 'YYYY-MM-DD') AS grain, union_id, name, avatar_url, entity_id
      FROM sku_events
    UNION ALL
    SELECT to_char(day, 'YYYY-MM'), union_id, name, avatar_url, entity_id
      FROM sku_events
  ) grains
 GROUP BY 1, 2`
}

function quoteAuditEventsSql(field: '报价员' | '业务员', action: 'quote.submit_review' | 'quote.approve') {
  return `
  SELECT (a.created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,
         COALESCE(${personUnionIdSql(field)}, '') AS union_id,
         COALESCE(u.name, NULLIF(BTRIM(q.payload #>> '{fields,${field},0,name}'), ''), '未分配') AS name,
         u.avatar_url,
         a.entity_id
    FROM audit_logs a
    JOIN quotes q ON q.id = a.entity_id
    LEFT JOIN users u ON u.feishu_union_id = ${personUnionIdSql(field)}
   WHERE a.entity_type = 'quote'
     AND a.action = '${action}'
     AND ${notDeletedQuote}
     AND (a.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date`
}

function laborSalesEventsSql(dayExpr: string, extraFrom: string, extraWhere: string) {
  return `
  SELECT (${dayExpr})::date AS day,
         ${laborSalesUnionSql} AS union_id,
         ${laborSalesNameSql} AS name,
         u.avatar_url,
         l.id AS entity_id
    FROM labor_fee_confirmations l
    JOIN production_quotes pq ON pq.id = l.production_quote_id AND pq.deleted_at IS NULL AND ${testRecordListSql('pq')}
    ${relatedQuoteJoin}
    LEFT JOIN users u ON u.feishu_union_id = NULLIF(${laborSalesUnionSql}, '')
    ${extraFrom}
   WHERE l.deleted_at IS NULL AND ${overviewRegularLaborSql()}
     ${extraWhere}
     AND (${dayExpr})::date BETWEEN $1::date AND $2::date`
}

export const overviewSkuQuoterSubmittedSql = skuGrainSql(quoteAuditEventsSql('报价员', 'quote.submit_review'), 'sku_quoter_submitted')
export const overviewSkuQuoterApprovedSql = skuGrainSql(quoteAuditEventsSql('报价员', 'quote.approve'), 'sku_quoter_approved')
export const overviewSkuSalesSubmittedSql = skuGrainSql(quoteAuditEventsSql('业务员', 'quote.submit_review'), 'sku_sales_submitted')
export const overviewSkuSalesOrderedSql = skuGrainSql(
  laborSalesEventsSql(`l.created_at AT TIME ZONE 'Asia/Shanghai'`, '', ''),
  'sku_sales_ordered',
)
export const overviewSkuSalesProducedSql = skuGrainSql(
  laborSalesEventsSql(
    `a.created_at AT TIME ZONE 'Asia/Shanghai'`,
    `JOIN audit_logs a ON a.entity_id = l.id`,
    `AND a.entity_type = 'labor_fee_confirmation' AND a.action = 'labor.approve'`,
  ),
  'sku_sales_produced',
)
