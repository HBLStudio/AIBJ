import { testRecordSql } from './test-record-scope.js'

/** Business failure aggregates contain raw errors without per-record membership.
 * Independent service/database monitors are not business sources; sync_job alone grants no reason to hide them.
 */
export function unscopedNotificationAlertSql(alias: string) {
  return `(COALESCE(${alias}.notification_type = 'alert.aggregate.summary', false)
    OR COALESCE(${alias}.entity_type = 'alert_aggregate', false)
    OR (COALESCE(${alias}.source = 'alert_aggregate', false)
      AND NOT COALESCE((
        (${alias}.entity_type = 'quote' AND EXISTS (SELECT 1 FROM quotes alert_q WHERE alert_q.id = ${alias}.entity_id))
        OR (${alias}.entity_type = 'production_order' AND EXISTS (SELECT 1 FROM production_orders alert_po WHERE alert_po.id = ${alias}.entity_id))
        OR (${alias}.entity_type = 'labor_fee_confirmation' AND EXISTS (
          SELECT 1 FROM labor_fee_confirmations alert_l JOIN production_quotes alert_pq ON alert_pq.id = alert_l.production_quote_id
          WHERE alert_l.id = ${alias}.entity_id))
        OR (${alias}.entity_type = 'supplier_contract' AND EXISTS (
          SELECT 1 FROM supplier_contracts alert_c JOIN production_quotes alert_pq ON alert_pq.id = alert_c.production_quote_id
          WHERE alert_c.id = ${alias}.entity_id))
      ), false)))`
}

/** Include deleted rows: historical notifications and archive bytes still contain their data. */
export function notificationTestRecordSql(typeSql: string, idSql: string) {
  return `COALESCE((
    (${typeSql} = 'quote' AND EXISTS (
      SELECT 1 FROM quotes test_q WHERE test_q.id = ${idSql} AND ${testRecordSql('test_q')}))
    OR (${typeSql} = 'production_order' AND EXISTS (
      SELECT 1 FROM production_orders test_po WHERE test_po.id = ${idSql} AND ${testRecordSql('test_po')}))
    OR (${typeSql} = 'labor_fee_confirmation' AND EXISTS (
      SELECT 1 FROM labor_fee_confirmations test_l
      LEFT JOIN production_quotes test_pq ON test_pq.id = test_l.production_quote_id
      WHERE test_l.id = ${idSql} AND ${testRecordSql('test_pq')}))
    OR (${typeSql} = 'supplier_contract' AND EXISTS (
      SELECT 1 FROM supplier_contracts test_c
      LEFT JOIN production_quotes test_pq ON test_pq.id = test_c.production_quote_id
      WHERE test_c.id = ${idSql} AND ${testRecordSql('test_pq')}))
  ), false)`
}

/** Never filter individual items out of an immutable, already generated workbook. */
export function archiveTestRecordSql(exportIdSql: string) {
  return `EXISTS (
    SELECT 1 FROM contract_export_items test_i
    LEFT JOIN production_quotes test_pq ON test_pq.id = test_i.production_quote_id
    WHERE test_i.export_id = ${exportIdSql}
      AND ${testRecordSql('test_pq')})`
}
