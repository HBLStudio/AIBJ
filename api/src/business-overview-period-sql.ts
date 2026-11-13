import { personUnionIdSql } from './quote-store-records.js'
import { testRecordListSql } from './test-record-scope.js'
import { overviewRegularLaborSql } from './business-overview-test-scope.js'

const notDeletedQuote = `q.deleted_at IS NULL AND ${testRecordListSql('q')} AND COALESCE(q.payload #>> '{fields,删除标记}', '') IS DISTINCT FROM '已删除'`

function overviewPersonUnionSql(expr: string) {
  return `CASE WHEN ${expr} LIKE 'ou_%' THEN NULL ELSE NULLIF(BTRIM(${expr}), '') END`
}

const quoteSalesUnionSql = personUnionIdSql('业务员')
const orderUploaderUnionSql = `COALESCE(
         ${overviewPersonUnionSql('p.handler_union_id')},
         ${overviewPersonUnionSql(`p.payload->>'handlerId'`)},
         ${overviewPersonUnionSql(`p.payload->>'salespersonUnionId'`)},
         ${overviewPersonUnionSql('creator.feishu_union_id')}
       )`

function trimmedMeanSql(durationSql: string, resultAlias: string) {
  return `
WITH durations AS (
${durationSql}
), ranked AS (
  SELECT hours,
         ROW_NUMBER() OVER (ORDER BY hours) AS n,
         COUNT(*) OVER () AS c
    FROM durations
)
SELECT AVG(hours) AS ${resultAlias}
  FROM ranked
 WHERE n > FLOOR(c * 0.05)
   AND n <= c - FLOOR(c * 0.05)`
}

export const overviewNewCustomersSql = `
  SELECT COUNT(*)::int AS new_customers
    FROM (
      SELECT BTRIM(q.payload #>> '{fields,客户名称}') AS customer_name,
             MIN((q.created_at AT TIME ZONE 'Asia/Shanghai')::date) AS first_day
        FROM quotes q
       WHERE ${notDeletedQuote}
         AND BTRIM(COALESCE(q.payload #>> '{fields,客户名称}', '')) <> ''
       GROUP BY 1
    ) first_seen
   WHERE first_day BETWEEN $1::date AND $2::date`

export const overviewLaborCreatedSql = `
  SELECT to_char((l.created_at AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
         COUNT(*)::int AS labor_created
    FROM labor_fee_confirmations l
   WHERE l.deleted_at IS NULL AND ${overviewRegularLaborSql()}
     AND (l.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY 1`

export const overviewOrdersSql = `
  SELECT to_char((p.created_at AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
         COALESCE(${quoteSalesUnionSql}, CASE WHEN p.quote_id IS NULL THEN ${orderUploaderUnionSql} END, '') AS union_id,
         MAX(COALESCE(
           u.name,
           NULLIF(BTRIM(q.payload #>> '{fields,业务员,0,name}'), ''),
           CASE WHEN p.quote_id IS NULL THEN COALESCE(uploader.name, creator.name) END,
           '未分配'
         )) AS name,
         COUNT(*)::int AS orders_created
    FROM production_orders p
    LEFT JOIN quotes q ON q.id = p.quote_id AND ${testRecordListSql('q')}
    LEFT JOIN users creator ON creator.id = p.created_by
    LEFT JOIN users u ON u.feishu_union_id = ${quoteSalesUnionSql}
    LEFT JOIN users uploader ON uploader.feishu_union_id = ${orderUploaderUnionSql}
   WHERE ${testRecordListSql('p')}
     AND (p.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY 1, 2`

export const overviewAvgApproveSql = trimmedMeanSql(`
  SELECT GREATEST(EXTRACT(EPOCH FROM (MIN(a.created_at) - q.created_at)) / 3600.0, 0) AS hours
    FROM audit_logs a
    JOIN quotes q ON q.id = a.entity_id
   WHERE a.entity_type = 'quote'
     AND a.action = 'quote.approve'
     AND ${notDeletedQuote}
     AND (a.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY q.id, q.created_at
`, 'avg_approve_hours')

export const overviewLaborAvgApproveSql = trimmedMeanSql(`
  SELECT GREATEST(EXTRACT(EPOCH FROM (MIN(a.created_at) - l.created_at)) / 3600.0, 0) AS hours
    FROM audit_logs a
    JOIN labor_fee_confirmations l ON l.id = a.entity_id AND l.deleted_at IS NULL AND ${overviewRegularLaborSql()}
   WHERE a.entity_type = 'labor_fee_confirmation'
     AND a.action = 'labor.approve'
     AND (a.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY l.id, l.created_at
`, 'labor_avg_approve_hours')
