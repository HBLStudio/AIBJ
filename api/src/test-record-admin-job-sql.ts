import { unscopedNotificationAlertSql } from './test-record-bypass-sql.js'
import { operationsSyncRecordVisibleSql, sourceRecordMatchSql } from './test-record-operations-log-sql.js'
import { testRecordListSql } from './test-record-scope.js'

function operationalJobSql(type: string) {
  return `(${type} IN ('noop', 'feishu.role.sync', 'feishu.contact.sync', 'feishu.reference.sync',
    'feishu.reference.write', 'feishu.pearl_price.sync', 'supplier.roster.duplicates.check',
    'ops.disk.retention', 'ops.health.check', 'ops.database.check', 'production.progress.summary')
    OR ${type} LIKE 'feishu.access_request.%' OR ${type} ~ '^(service|health|database)[.]')`
}

function allMatchesFormalSql(table: string, alias: string, match: string) {
  return `(EXISTS (SELECT 1 FROM ${table} ${alias} WHERE ${match})
    AND NOT EXISTS (SELECT 1 FROM ${table} ${alias} WHERE ${match} AND NOT (${testRecordListSql(alias)})))`
}

function businessReferenceSql(type: string, id: string, table = 'NULL::text', base = 'NULL::text') {
  const quoteMatch = sourceRecordMatchSql('quote', 'job_q', id, table, base)
  const productionQuoteMatch = sourceRecordMatchSql('production_quote', 'job_pq', id, table, base)
  return `CASE ${type}
    WHEN 'quote' THEN ${allMatchesFormalSql('quotes', 'job_q', quoteMatch)}
    WHEN 'production_order' THEN ${allMatchesFormalSql('production_orders', 'job_po',
      sourceRecordMatchSql('production_order', 'job_po', id, table, base))}
    WHEN 'production_quote' THEN ${allMatchesFormalSql('production_quotes', 'job_pq', productionQuoteMatch)}
    WHEN 'labor_fee_confirmation' THEN EXISTS (
      SELECT 1 FROM labor_fee_confirmations job_l JOIN production_quotes job_pq ON job_pq.id = job_l.production_quote_id
      WHERE job_l.id::text = ${id} AND ${testRecordListSql('job_pq')})
    WHEN 'supplier_contract' THEN EXISTS (
      SELECT 1 FROM supplier_contracts job_c JOIN production_quotes job_pq ON job_pq.id = job_c.production_quote_id
      WHERE job_c.id::text = ${id} AND ${testRecordListSql('job_pq')})
    ELSE FALSE END`
}

function jobReferencesSql(alias: string) {
  const type = `${alias}.job_type`
  const payload = `${alias}.payload`
  return `${payloadReferencesSql(payload, type)}
    UNION ALL
    SELECT 'production_order', progress_item.production_order_id::text, NULL::text, NULL::text
      FROM production_progress_delivery_items progress_item
      WHERE ${type} = 'production.progress.deliver' AND progress_item.delivery_id::text = ${payload}->>'deliveryId'
    UNION ALL
    SELECT CASE WHEN ${operationalJobSql(type)}
      AND job_o.aggregate_type IN ('reference','reference_record','user','role','access_request','service_health','database')
      THEN 'non_business' ELSE job_o.aggregate_type END, job_o.aggregate_id::text, NULL::text, NULL::text
      FROM outbox_messages job_o WHERE job_o.id::text = ${payload}->>'outboxId'
    UNION ALL
    SELECT nested.kind, nested.id, nested.table_id, nested.app_token FROM outbox_messages job_o
      CROSS JOIN LATERAL (${payloadReferencesSql('job_o.payload', type)}) nested
      WHERE job_o.id::text = ${payload}->>'outboxId'`
}

/** Timeline membership is typed; a quotation and a production source may share an external number. */
export function adminJobRecordMatchSql(alias: string, kind: 'quote' | 'production' | 'labor' | 'contract', localId: string) {
  const ref = 'timeline_ref'
  const quote = sourceRecordMatchSql('quote', 'timeline_q', `${ref}.id`, `${ref}.table_id`, `${ref}.app_token`)
  const productionOrder = sourceRecordMatchSql('production_order', 'timeline_po', `${ref}.id`, `${ref}.table_id`, `${ref}.app_token`)
  const production = sourceRecordMatchSql('production_quote', 'timeline_pq', `${ref}.id`, `${ref}.table_id`, `${ref}.app_token`)
  const match = kind === 'quote'
    ? `(${ref}.kind = 'quote' AND EXISTS (SELECT 1 FROM quotes timeline_q
        WHERE timeline_q.id::text = ${localId} AND ${quote}))`
    : kind === 'production'
      ? `(${ref}.kind = 'production_order' AND EXISTS (SELECT 1 FROM production_orders timeline_po
          WHERE timeline_po.id::text = ${localId} AND ${productionOrder}))`
      : `(${ref}.kind = '${kind === 'labor' ? 'labor_fee_confirmation' : 'supplier_contract'}' AND ${ref}.id = ${localId})
        OR (${ref}.kind = 'production_quote' AND EXISTS (
          SELECT 1 FROM ${kind === 'labor' ? 'labor_fee_confirmations' : 'supplier_contracts'} timeline_record
          JOIN production_quotes timeline_pq ON timeline_pq.id = timeline_record.production_quote_id
          WHERE timeline_record.id::text = ${localId} AND ${production}))`
  return `EXISTS (SELECT 1 FROM (${jobReferencesSql(alias)}) ${ref} WHERE ${match})`
}

function payloadReferencesSql(payload: string, jobType: string) {
  const recordType = `CASE
    WHEN ${jobType} LIKE 'feishu.new_quote.%' THEN 'production_quote'
    WHEN ${jobType} LIKE 'feishu.production_order.%' THEN 'production_order'
    WHEN ${jobType} LIKE 'feishu.quote.%' OR ${jobType} = 'quote.recognition.timeout' THEN 'quote'
    WHEN ${jobType} IN ('feishu.role.sync','feishu.reference.sync','feishu.reference.write','feishu.pearl_price.sync')
      THEN 'non_business'
    ELSE 'unknown' END`
  const fields = [
    ['quoteId', 'quote'], ['orderId', 'production_order'], ['productionOrderId', 'production_order'],
    ['productionQuoteId', 'production_quote'], ['laborFeeConfirmationId', 'labor_fee_confirmation'],
    ['laborId', 'labor_fee_confirmation'], ['contractId', 'supplier_contract'], ['supplierContractId', 'supplier_contract'],
    ['notificationId', 'notification'], ['outboxId', 'outbox'], ['syncRecordId', 'sync_record'],
    ['exportId', 'contract_export'], ['exportRecordId', 'contract_export'],
    ['aggregateId', 'unknown'], ['jobId', 'unknown'], ['saveRecordId', 'unknown'],
  ]
  return `SELECT field.kind, field.id, NULL::text AS table_id, NULL::text AS app_token
    FROM (VALUES ${fields.map(([key, kind]) => `('${kind}', ${payload}->>'${key}')`).join(',')}) field(kind,id)
    UNION ALL SELECT ${recordType}, ${payload}->>'recordId',
      NULLIF(${payload}->>'tableId', ''), NULLIF(${payload}->>'appToken', '')`
}

/** Ordinary diagnostics require every supplied business association to be formal.
 * Missing/unknown business associations cannot justify returning their saved raw error.
 * Service health and queue totals are separate; a task type alone never proves a linked test record is safe.
 */
export function adminJobVisibleSql(alias: string) {
  const type = `${alias}.job_type`
  const notificationBusiness = businessReferenceSql('job_n.entity_type', 'job_n.entity_id::text')
  const business = businessReferenceSql('job_ref.kind', 'job_ref.id', 'job_ref.table_id', 'job_ref.app_token')
  return `(SELECT (count(*) > 0 OR ${operationalJobSql(type)})
    AND COALESCE(bool_and(CASE job_ref.kind
      WHEN 'non_business' THEN TRUE
      WHEN 'outbox' THEN EXISTS (SELECT 1 FROM outbox_messages job_ob WHERE job_ob.id::text = job_ref.id)
      WHEN 'notification' THEN EXISTS (SELECT 1 FROM notifications job_n
        WHERE job_n.id::text = job_ref.id AND NOT (${unscopedNotificationAlertSql('job_n')})
          AND (${notificationBusiness}
            OR (job_n.entity_id IS NULL AND job_n.notification_type ~ '^(ops|service|health|database)[.]')
            OR (job_n.entity_type NOT IN ('quote','production_order','labor_fee_confirmation','supplier_contract')
              AND job_n.notification_type LIKE 'supplier.roster.%')))
      WHEN 'sync_record' THEN EXISTS (SELECT 1 FROM feishu_sync_records job_sync
        WHERE job_sync.id::text = job_ref.id AND (${operationsSyncRecordVisibleSql('job_sync')}))
      WHEN 'contract_export' THEN EXISTS (SELECT 1 FROM contract_export_records job_e
        WHERE job_e.id::text = job_ref.id
          AND EXISTS (SELECT 1 FROM contract_export_items job_i WHERE job_i.export_id = job_e.id)
          AND NOT EXISTS (SELECT 1 FROM contract_export_items job_i
            LEFT JOIN production_quotes job_pq ON job_pq.id = job_i.production_quote_id
            WHERE job_i.export_id = job_e.id AND (job_pq.id IS NULL OR NOT (${testRecordListSql('job_pq')}))))
      ELSE ${business} END), TRUE)
    FROM (
      ${jobReferencesSql(alias)}
    ) job_ref WHERE NULLIF(BTRIM(job_ref.id), '') IS NOT NULL)`
}
