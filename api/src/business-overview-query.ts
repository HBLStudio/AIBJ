import type { Pool } from 'pg'
import { WEB_WORKSPACE_ROLE_CODES } from './access-request-card.js'
import { personUnionIdSql } from './quote-store-records.js'
import { testRecordListSql } from './test-record-scope.js'
import { overviewRegularActivitySql, overviewRegularLaborSql } from './business-overview-test-scope.js'
import { contractVoidedSql, laborVoidedSql } from './contract-void-status.js'
import {
  assembleBacklogStages,
  assembleBusinessOverview,
  overviewWindow,
  previousWindow,
  type BusinessOverview,
  type OverviewCount,
  type OverviewDayCount,
  type OverviewMixCount,
  type OverviewRange,
  type OverviewRosterPerson,
} from './business-overview.js'
import {
  overviewAvgApproveSql,
  overviewLaborAvgApproveSql,
  overviewLaborCreatedSql,
  overviewNewCustomersSql,
  overviewOrdersSql,
} from './business-overview-period-sql.js'

const workspaceRoleList = WEB_WORKSPACE_ROLE_CODES.map((code) => `'${code}'`).join(', ')
const notDeletedQuote = `q.deleted_at IS NULL AND ${testRecordListSql('q')} AND COALESCE(q.payload #>> '{fields,删除标记}', '') IS DISTINCT FROM '已删除'`

export const overviewCreatedSql = `
  SELECT to_char((q.created_at AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
         COALESCE(${personUnionIdSql('业务员')}, '') AS union_id,
         MAX(COALESCE(u.name, NULLIF(BTRIM(q.payload #>> '{fields,业务员,0,name}'), ''), '未分配')) AS name,
         COUNT(*)::int AS quotes_created
    FROM quotes q
    LEFT JOIN users u ON u.feishu_union_id = ${personUnionIdSql('业务员')}
   WHERE ${notDeletedQuote}
     AND (q.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY 1, 2`

export const overviewApprovedSql = `
  SELECT to_char((a.created_at AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
         COALESCE(${personUnionIdSql('报价员')}, '') AS union_id,
         MAX(COALESCE(u.name, NULLIF(BTRIM(q.payload #>> '{fields,报价员,0,name}'), ''), '未分配')) AS name,
         COUNT(DISTINCT a.entity_id)::int AS quotes_approved
    FROM audit_logs a
    JOIN quotes q ON q.id = a.entity_id
    LEFT JOIN users u ON u.feishu_union_id = ${personUnionIdSql('报价员')}
   WHERE a.entity_type = 'quote'
     AND a.action = 'quote.approve'
     AND ${notDeletedQuote}
     AND (a.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY 1, 2`

export const overviewReturnedSql = `
  SELECT to_char((a.created_at AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
         COUNT(DISTINCT a.entity_id)::int AS quotes_returned
    FROM audit_logs a
    JOIN quotes q ON q.id = a.entity_id
   WHERE a.entity_type = 'quote'
     AND a.action = 'quote.return'
     AND ${notDeletedQuote}
     AND (a.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY 1`

// 只计这段新建且未删除的报价。无报价的生产单不进材质款式。
export const overviewMixSql = `
  SELECT to_char((q.created_at AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
         BTRIM(COALESCE(q.payload #>> '{fields,材质}', '')) AS material,
         BTRIM(COALESCE(q.payload #>> '{fields,款式}', '')) AS style,
         COUNT(*)::int AS mix_total
    FROM quotes q
   WHERE ${notDeletedQuote}
     AND (q.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY 1, 2, 3`

export const overviewFromDateSql = `
  SELECT to_char(MIN(day), 'YYYY-MM-DD') AS overview_from_date
    FROM (
      SELECT MIN((q.created_at AT TIME ZONE 'Asia/Shanghai')::date) AS day
        FROM quotes q
       WHERE ${notDeletedQuote}
      UNION ALL
      SELECT MIN((l.created_at AT TIME ZONE 'Asia/Shanghai')::date)
        FROM labor_fee_confirmations l
       WHERE l.deleted_at IS NULL AND ${overviewRegularLaborSql()}
      UNION ALL
      SELECT MIN((p.created_at AT TIME ZONE 'Asia/Shanghai')::date)
        FROM production_orders p
       WHERE ${testRecordListSql('p')}
      UNION ALL
      SELECT MIN((a.created_at AT TIME ZONE 'Asia/Shanghai')::date)
        FROM audit_logs a
       WHERE ((a.entity_type = 'quote' AND EXISTS (SELECT 1 FROM quotes q WHERE q.id = a.entity_id AND ${notDeletedQuote}))
          OR (a.entity_type = 'labor_fee_confirmation' AND EXISTS (SELECT 1 FROM labor_fee_confirmations l WHERE l.id = a.entity_id AND l.deleted_at IS NULL AND ${overviewRegularLaborSql()})))
         AND a.action IN ('quote.approve', 'quote.return', 'labor.approve')
    ) first_days
   WHERE day IS NOT NULL`

function currentStintEnteredAtSql(
  entityType: 'quote' | 'labor_fee_confirmation' | 'supplier_contract',
  entityIdSql: string,
  statusSql: string,
  fallbackSql: string,
) {
  return `COALESCE((
    SELECT MIN(stage_entered.created_at)
      FROM audit_logs stage_entered
     WHERE stage_entered.entity_type = '${entityType}'
       AND stage_entered.entity_id = ${entityIdSql}
       AND stage_entered.after_value->>'status' = ${statusSql}
       AND stage_entered.created_at > COALESCE((
         SELECT MAX(stage_left.created_at)
           FROM audit_logs stage_left
          WHERE stage_left.entity_type = '${entityType}'
            AND stage_left.entity_id = ${entityIdSql}
            AND NULLIF(stage_left.after_value->>'status', '') IS NOT NULL
            AND stage_left.after_value->>'status' IS DISTINCT FROM ${statusSql}
       ), '-infinity'::timestamptz)
  ), ${fallbackSql})`
}

const overviewProductionOrderJoin = `LEFT JOIN LATERAL (
  SELECT po.workflow_status AS production_order_workflow_status,
         po.void_status AS production_order_void_status,
         po.remake_result AS production_order_remake_result
    FROM production_orders po
   WHERE po.deleted_at IS NULL
     AND ${testRecordListSql('po')}
     AND (
       po.id = pq.production_order_id
       OR (pq.production_record_id IS NOT NULL AND po.feishu_record_id = pq.production_record_id)
     )
   ORDER BY CASE WHEN po.id = pq.production_order_id THEN 0 ELSE 1 END, po.updated_at DESC, po.id DESC
   LIMIT 1
) production_order ON true`

export const overviewStageItemsSql = `
WITH overview_stage_items AS (
  SELECT 'businessConfirmation'::text AS overview_stage,
         ${currentStintEnteredAtSql('quote', 'q.id', `'business_confirmation'`, 'q.created_at')} AS entered_at,
         COALESCE(NULLIF(BTRIM(salesperson.name), ''), NULLIF(BTRIM(q.payload #>> '{fields,业务员,0,name}'), ''), '未分配') AS holder_name
    FROM quotes q
    LEFT JOIN users salesperson ON salesperson.feishu_union_id = ${personUnionIdSql('业务员')}
   WHERE ${notDeletedQuote}
     AND q.status = 'business_confirmation'
  UNION ALL
  SELECT 'quoteReview'::text,
         ${currentStintEnteredAtSql('quote', 'q.id', `'quote_review'`, 'COALESCE(q.updated_at, q.created_at)')},
         COALESCE(NULLIF(BTRIM(quoter.name), ''), NULLIF(BTRIM(q.payload #>> '{fields,报价员,0,name}'), ''), '未分配')
    FROM quotes q
    LEFT JOIN users quoter ON quoter.feishu_union_id = ${personUnionIdSql('报价员')}
   WHERE ${notDeletedQuote}
     AND q.status = 'quote_review'
  UNION ALL
  SELECT 'laborBossReview'::text,
         ${currentStintEnteredAtSql('labor_fee_confirmation', 'l.id', `'老板审核'`, 'COALESCE(l.updated_at, l.created_at)')},
         '未分配'::text
    FROM labor_fee_confirmations l
    JOIN production_quotes pq ON pq.id = l.production_quote_id
    ${overviewProductionOrderJoin}
   WHERE l.deleted_at IS NULL AND ${overviewRegularLaborSql()}
     AND pq.deleted_at IS NULL
     AND ${testRecordListSql('pq')}
     AND pq.labor_status = '老板审核'
     AND NOT (${laborVoidedSql})
  UNION ALL
  SELECT 'contractNotIssued'::text,
         ${currentStintEnteredAtSql('supplier_contract', 'c.id', `'未下发'`, 'COALESCE(c.created_at, c.updated_at)')},
         COALESCE(NULLIF(BTRIM(purchaser.name), ''), '未分配')
    FROM supplier_contracts c
    JOIN production_quotes pq ON pq.id = c.production_quote_id
    LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id
    ${overviewProductionOrderJoin}
   WHERE c.deleted_at IS NULL
     AND ${testRecordListSql('c')}
     AND pq.deleted_at IS NULL
     AND ${testRecordListSql('pq')}
     AND pq.labor_status = '审核通过'
     AND COALESCE(NULLIF(BTRIM(pq.contract_status), ''), '未下发') = '未下发'
     AND NOT (${contractVoidedSql})
),
overview_stage_holders AS (
  SELECT DISTINCT ON (overview_stage) overview_stage, holder_name
    FROM (
      SELECT overview_stage, holder_name, COUNT(*)::int AS held
        FROM overview_stage_items
       GROUP BY 1, 2
    ) counted
   ORDER BY overview_stage, held DESC, holder_name
)
SELECT items.overview_stage,
       MIN(items.entered_at) AS oldest_entered_at,
       MAX(holders.holder_name) AS holder_name
  FROM overview_stage_items items
  LEFT JOIN overview_stage_holders holders ON holders.overview_stage = items.overview_stage
 GROUP BY items.overview_stage`

export const overviewBacklogSql = `
  SELECT
    (SELECT COUNT(*)::int FROM quotes q
      WHERE ${notDeletedQuote} AND q.status = 'business_confirmation') AS backlog_business_confirmation,
    (SELECT COUNT(*)::int FROM quotes q
      WHERE ${notDeletedQuote} AND q.status = 'quote_review') AS backlog_quote_review,
    (SELECT COUNT(*)::int
       FROM labor_fee_confirmations l
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       ${overviewProductionOrderJoin}
      WHERE l.deleted_at IS NULL AND ${overviewRegularLaborSql()}
        AND pq.deleted_at IS NULL
        AND ${testRecordListSql('pq')}
        AND pq.labor_status = '老板审核'
        AND NOT (${laborVoidedSql})) AS backlog_labor_boss,
    (SELECT COUNT(*)::int
       FROM supplier_contracts c
       JOIN production_quotes pq ON pq.id = c.production_quote_id
       ${overviewProductionOrderJoin}
      WHERE c.deleted_at IS NULL
        AND ${testRecordListSql('c')}
        AND pq.deleted_at IS NULL
        AND ${testRecordListSql('pq')}
        AND pq.labor_status = '审核通过'
        AND COALESCE(NULLIF(BTRIM(pq.contract_status), ''), '未下发') = '未下发'
        AND NOT (${contractVoidedSql})) AS backlog_contract_open`

export const overviewLaborSql = `
  SELECT to_char((a.created_at AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD') AS day,
         COUNT(DISTINCT a.entity_id)::int AS labor_approved
    FROM audit_logs a
    JOIN labor_fee_confirmations l ON l.id = a.entity_id AND l.deleted_at IS NULL AND ${overviewRegularLaborSql()}
   WHERE a.entity_type = 'labor_fee_confirmation'
     AND a.action = 'labor.approve'
     AND (a.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
   GROUP BY 1`

export const overviewActiveSql = `
  SELECT COUNT(DISTINCT u.id)::int AS active_people
    FROM users u
   WHERE u.is_active = true
     AND EXISTS (
       SELECT 1
         FROM role_assignments ra
         JOIN roles r ON r.id = ra.role_id
        WHERE ra.user_id = u.id
          AND ra.is_active = true
          AND r.code IN (${workspaceRoleList})
     )
     AND (
       EXISTS (
         SELECT 1 FROM auth_sessions s
          WHERE s.union_id = u.feishu_union_id
            AND (s.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
       )
       OR EXISTS (
         SELECT 1 FROM audit_logs a
          WHERE a.actor_id = u.id
            AND ${overviewRegularActivitySql()}
            AND (a.created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN $1::date AND $2::date
       )
     )`

export const overviewEmployedSql = `
  SELECT COUNT(DISTINCT u.id)::int AS employed_people
    FROM users u
    JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
    JOIN roles r ON r.id = ra.role_id
   WHERE u.is_active = true
     AND r.code IN (${workspaceRoleList})`

export const overviewRosterSql = `
  SELECT u.feishu_union_id AS union_id,
         u.name,
         u.avatar_url,
         BOOL_OR(r.code = 'sales') AS is_sales,
         BOOL_OR(r.code = 'quoter') AS is_quoter
    FROM users u
    JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
    JOIN roles r ON r.id = ra.role_id
   WHERE u.is_active = true
     AND r.code IN ('sales', 'quoter')
   GROUP BY u.id`

function asNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function asText(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function asBool(value: unknown) {
  return value === true || value === 't' || value === 'true'
}

function countRows(rows: Array<Record<string, unknown>>, totalKey: string): OverviewCount[] {
  return rows.map((row) => ({
    day: asText(row.day),
    unionId: asText(row.union_id),
    name: asText(row.name),
    total: asNumber(row[totalKey]),
  }))
}

function dayRows(rows: Array<Record<string, unknown>>, totalKey: string): OverviewDayCount[] {
  return rows.map((row) => ({ day: asText(row.day), total: asNumber(row[totalKey]) }))
}

function mixRows(rows: Array<Record<string, unknown>>): OverviewMixCount[] {
  return rows.map((row) => ({
    day: asText(row.day),
    material: asText(row.material),
    style: asText(row.style),
    total: asNumber(row.mix_total),
  }))
}

function readMedian(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function asIso(value: unknown) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString()
  if (typeof value === 'string' && value) {
    const parsed = new Date(value)
    if (Number.isFinite(parsed.getTime())) return parsed.toISOString()
  }
  return null
}

async function resolveOverviewWindow(pool: Pool, range: OverviewRange, now: Date) {
  if (range !== 'all') return overviewWindow(range, now)
  const earliest = await pool.query<{ overview_from_date: string | null }>(overviewFromDateSql)
  return overviewWindow(range, now, asText(earliest.rows[0]?.overview_from_date) || undefined)
}

export async function loadBusinessOverview(pool: Pool, range: OverviewRange, now = new Date()): Promise<BusinessOverview> {
  const window = await resolveOverviewWindow(pool, range, now)
  const previous = previousWindow(range, now)
  const dates = [window.fromDate, window.toDate]
  const previousDates = [previous.fromDate, previous.toDate]
  const skipPrevious = range === 'all'
  const none = Promise.resolve({ rows: [] as Record<string, unknown>[] })
  const [
    created, approved, laborApproved, laborCreated, orders, roster,
    returned, mix, avgHours, laborAvgHours, customers, backlog, stageItems,
    previousCreated, previousApproved, previousReturned,
    previousLaborApproved, previousLaborCreated, previousOrders,
    previousAvgHours, previousLaborAvgHours, previousCustomers,
  ] = await Promise.all([
    pool.query<Record<string, unknown>>(overviewCreatedSql, dates),
    pool.query<Record<string, unknown>>(overviewApprovedSql, dates),
    pool.query<Record<string, unknown>>(overviewLaborSql, dates),
    pool.query<Record<string, unknown>>(overviewLaborCreatedSql, dates),
    pool.query<Record<string, unknown>>(overviewOrdersSql, dates),
    pool.query<Record<string, unknown>>(overviewRosterSql),
    pool.query<Record<string, unknown>>(overviewReturnedSql, dates),
    pool.query<Record<string, unknown>>(overviewMixSql, dates),
    pool.query<Record<string, unknown>>(overviewAvgApproveSql, dates),
    pool.query<Record<string, unknown>>(overviewLaborAvgApproveSql, dates),
    pool.query<Record<string, unknown>>(overviewNewCustomersSql, dates),
    pool.query<Record<string, unknown>>(overviewBacklogSql),
    pool.query<Record<string, unknown>>(overviewStageItemsSql),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewCreatedSql, previousDates),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewApprovedSql, previousDates),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewReturnedSql, previousDates),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewLaborSql, previousDates),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewLaborCreatedSql, previousDates),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewOrdersSql, previousDates),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewAvgApproveSql, previousDates),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewLaborAvgApproveSql, previousDates),
    skipPrevious ? none : pool.query<Record<string, unknown>>(overviewNewCustomersSql, previousDates),
  ])
  const people: OverviewRosterPerson[] = roster.rows.map((row) => ({
    unionId: asText(row.union_id),
    name: asText(row.name) || '未命名',
    avatarUrl: asText(row.avatar_url) || null,
    sales: asBool(row.is_sales),
    quoter: asBool(row.is_quoter),
  }))
  const stock = backlog.rows[0]
  return assembleBusinessOverview({
    generatedAt: now.toISOString(),
    window,
    created: countRows(created.rows, 'quotes_created'),
    approved: countRows(approved.rows, 'quotes_approved'),
    returned: dayRows(returned.rows, 'quotes_returned'),
    laborCreated: dayRows(laborCreated.rows, 'labor_created'),
    laborApproved: dayRows(laborApproved.rows, 'labor_approved'),
    orders: countRows(orders.rows, 'orders_created'),
    roster: people,
    previousCreated: countRows(previousCreated.rows, 'quotes_created'),
    previousApproved: countRows(previousApproved.rows, 'quotes_approved'),
    previousReturned: dayRows(previousReturned.rows, 'quotes_returned'),
    previousLaborCreated: dayRows(previousLaborCreated.rows, 'labor_created'),
    previousLaborApproved: dayRows(previousLaborApproved.rows, 'labor_approved'),
    previousOrders: countRows(previousOrders.rows, 'orders_created'),
    avgApproveHours: readMedian(avgHours.rows[0]?.avg_approve_hours),
    laborAvgApproveHours: readMedian(laborAvgHours.rows[0]?.labor_avg_approve_hours),
    newCustomers: asNumber(customers.rows[0]?.new_customers),
    previousAvgApproveHours: readMedian(previousAvgHours.rows[0]?.avg_approve_hours),
    previousLaborAvgApproveHours: readMedian(previousLaborAvgHours.rows[0]?.labor_avg_approve_hours),
    previousNewCustomers: asNumber(previousCustomers.rows[0]?.new_customers),
    backlog: {
      businessConfirmation: asNumber(stock?.backlog_business_confirmation),
      quoteReview: asNumber(stock?.backlog_quote_review),
      laborBossReview: asNumber(stock?.backlog_labor_boss),
      contractNotIssued: asNumber(stock?.backlog_contract_open),
    },
    backlogStages: assembleBacklogStages(stageItems.rows.map((row) => ({
      overviewStage: asText(row.overview_stage),
      oldestEnteredAt: asIso(row.oldest_entered_at),
      holderName: asText(row.holder_name) || null,
    }))),
    mix: mixRows(mix.rows),
  })
}
