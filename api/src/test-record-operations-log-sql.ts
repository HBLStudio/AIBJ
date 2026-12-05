import { testRecordSql } from './test-record-scope.js'

/** A missing or ambiguous business source cannot justify exposing its saved error body. */
function matchedFormalSql(from: string, match: string, payloadAlias: string) {
  return `(EXISTS (SELECT 1 FROM ${from} WHERE ${match})
    AND NOT EXISTS (SELECT 1 FROM ${from} WHERE ${match} AND ${testRecordSql(payloadAlias)}))`
}

/** An external record number alone is not a source identity when a table/base is supplied. */
export function sourceRecordMatchSql(kind: 'quote' | 'production_order' | 'production_quote', alias: string, id: string, table = 'NULL::text', base = 'NULL::text') {
  if (kind === 'production_quote') {
    return `(${alias}.id::text = ${id}
      OR (${alias}.feishu_record_id = ${id}
        AND (${table} IS NULL OR ${alias}.source_table_id = ${table})
        AND (${base} IS NULL OR ${alias}.source_base_token = ${base})))`
  }
  const source = `source_link.entity_type = '${kind}' AND source_link.entity_id = ${alias}.id
    AND (${table} IS NULL OR source_link.table_id = ${table})
    AND (${base} IS NULL OR source_link.app_token = ${base})`
  return `(${alias}.id::text = ${id}
    OR (${alias}.feishu_record_id = ${id}
      AND ${table} IS NULL AND ${base} IS NULL)
    OR EXISTS (SELECT 1 FROM feishu_record_links source_link
      WHERE ${source} AND source_link.record_id = ${id}))`
}

export function operationsSyncRecordMatchSql(alias: string, kind: 'quote' | 'production' | 'labor' | 'contract', localId: string) {
  const id = `${alias}.record_id`
  const table = `${alias}.table_id`
  if (kind === 'quote') {
    return `EXISTS (SELECT 1 FROM quotes timeline_source_q
      WHERE timeline_source_q.id::text = ${localId}
        AND ${sourceRecordMatchSql('quote', 'timeline_source_q', id, table)})`
  }
  if (kind === 'production') {
    return `EXISTS (SELECT 1 FROM production_orders timeline_source_po
      WHERE timeline_source_po.id::text = ${localId}
        AND ${sourceRecordMatchSql('production_order', 'timeline_source_po', id, table)})`
  }
  return `EXISTS (
    SELECT 1 FROM ${kind === 'labor' ? 'labor_fee_confirmations' : 'supplier_contracts'} timeline_source_record
    JOIN production_quotes timeline_source_pq ON timeline_source_pq.id = timeline_source_record.production_quote_id
    WHERE timeline_source_record.id::text = ${localId}
      AND (${sourceRecordMatchSql('production_quote', 'timeline_source_pq', id, table)}
        OR timeline_source_record.id::text = ${id}))`
}

export function operationsSyncRecordVisibleSql(alias: string) {
  const quoteMatch = sourceRecordMatchSql('quote', 'sync_q', `${alias}.record_id`, `${alias}.table_id`)
  const productionQuoteMatch = sourceRecordMatchSql('production_quote', 'sync_pq', `${alias}.record_id`, `${alias}.table_id`)
  return `CASE ${alias}.local_table_name
    WHEN 'quotes' THEN ${matchedFormalSql('quotes sync_q', quoteMatch, 'sync_q')}
    WHEN 'labor_fee_confirmations' THEN ${matchedFormalSql('production_quotes sync_pq', productionQuoteMatch, 'sync_pq')}
    WHEN 'production_quotes' THEN ${matchedFormalSql('production_quotes sync_pq', productionQuoteMatch, 'sync_pq')}
    WHEN 'production_orders' THEN ${matchedFormalSql('production_orders sync_po',
      sourceRecordMatchSql('production_order', 'sync_po', `${alias}.record_id`, `${alias}.table_id`), 'sync_po')}
    WHEN 'supplier_contracts' THEN ${matchedFormalSql(
      'supplier_contracts sync_c JOIN production_quotes sync_pq ON sync_pq.id = sync_c.production_quote_id',
      `(sync_c.id::text = ${alias}.record_id OR ${productionQuoteMatch})`, 'sync_pq')}
    WHEN 'users' THEN TRUE
    WHEN 'reference_records' THEN TRUE
    ELSE FALSE END`
}
