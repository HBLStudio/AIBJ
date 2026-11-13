import { testRecordSql } from './test-record-scope.js'

/** A missing or ambiguous business source cannot justify exposing its saved error body. */
function matchedFormalSql(from: string, match: string, payloadAlias: string) {
  return `(EXISTS (SELECT 1 FROM ${from} WHERE ${match})
    AND NOT EXISTS (SELECT 1 FROM ${from} WHERE ${match} AND ${testRecordSql(payloadAlias)}))`
}

export function operationsSyncRecordVisibleSql(alias: string) {
  const quoteMatch = `(sync_q.id::text = ${alias}.record_id OR sync_q.feishu_record_id = ${alias}.record_id
    OR EXISTS (SELECT 1 FROM feishu_record_links sync_link
      WHERE sync_link.entity_type = 'quote' AND sync_link.entity_id = sync_q.id
        AND sync_link.table_id = ${alias}.table_id AND sync_link.record_id = ${alias}.record_id))`
  const productionQuoteMatch = `(sync_pq.id::text = ${alias}.record_id
    OR (sync_pq.source_table_id = ${alias}.table_id AND sync_pq.feishu_record_id = ${alias}.record_id))`
  return `CASE ${alias}.local_table_name
    WHEN 'quotes' THEN ${matchedFormalSql('quotes sync_q', quoteMatch, 'sync_q')}
    WHEN 'labor_fee_confirmations' THEN ${matchedFormalSql('production_quotes sync_pq', productionQuoteMatch, 'sync_pq')}
    WHEN 'production_quotes' THEN ${matchedFormalSql('production_quotes sync_pq', productionQuoteMatch, 'sync_pq')}
    WHEN 'production_orders' THEN ${matchedFormalSql('production_orders sync_po',
      `(sync_po.id::text = ${alias}.record_id OR sync_po.feishu_record_id = ${alias}.record_id)`, 'sync_po')}
    WHEN 'supplier_contracts' THEN ${matchedFormalSql(
      'supplier_contracts sync_c JOIN production_quotes sync_pq ON sync_pq.id = sync_c.production_quote_id',
      `(sync_c.id::text = ${alias}.record_id OR ${productionQuoteMatch})`, 'sync_pq')}
    WHEN 'users' THEN TRUE
    WHEN 'reference_records' THEN TRUE
    ELSE FALSE END`
}
