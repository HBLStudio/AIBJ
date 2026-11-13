import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { testRecordListSql, testRecordSql } from './test-record-scope.js'

// Keep historical snapshot marks and always check the current source record.
export function overviewRegularLaborSql(alias = 'l') {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('invalid_record_alias')
  return `(NOT (COALESCE(${alias}.snapshot->>'${TEST_RECORD_OWNER_FIELD}' = '${TEST_RECORD_OWNER_UNION_ID}', false))
    AND EXISTS (SELECT 1 FROM production_quotes overview_labor_parent
      WHERE overview_labor_parent.id = ${alias}.production_quote_id AND ${testRecordListSql('overview_labor_parent')}))`
}

/** Login activity and unrelated administration still count as normal activity. */
export function overviewRegularActivitySql() {
  const sources = [
    ['quote', 'quotes', 'overview_activity_quote'],
    ['production_order', 'production_orders', 'overview_activity_order'],
    ['production_quote', 'production_quotes', 'overview_activity_production_quote'],
  ] as const
  const conditions = sources.map(([type, table, alias]) =>
    `NOT EXISTS (SELECT 1 FROM ${table} ${alias}
      WHERE a.entity_type = '${type}' AND ${alias}.id = a.entity_id AND ${testRecordSql(alias)})`)
  conditions.push(`NOT EXISTS (SELECT 1 FROM labor_fee_confirmations overview_activity_labor
    WHERE a.entity_type = 'labor_fee_confirmation' AND overview_activity_labor.id = a.entity_id
      AND NOT ${overviewRegularLaborSql('overview_activity_labor')})`)
  conditions.push(`NOT EXISTS (SELECT 1 FROM supplier_contracts overview_activity_contract
    LEFT JOIN production_quotes overview_activity_contract_parent ON overview_activity_contract_parent.id = overview_activity_contract.production_quote_id
    WHERE a.entity_type = 'supplier_contract' AND overview_activity_contract.id = a.entity_id
      AND (${testRecordSql('overview_activity_contract')} OR ${testRecordSql('overview_activity_contract_parent')}))`)
  return `(${conditions.join(' AND ')})`
}
