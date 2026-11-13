import assert from 'node:assert/strict'
import test from 'node:test'
import * as overview from './business-overview-query.js'
import * as period from './business-overview-period-sql.js'
import * as monthly from './business-overview-monthly-sql.js'
import { testRecordListSql, testRecordSql } from './test-record-scope.js'
import { TEST_RECORD_OWNER_FIELD } from '../../shared/test-records.js'
import { overviewRegularLaborSql } from './business-overview-test-scope.js'

test('every business statistic excludes marked records at each actual business source', () => {
  const queries = { ...overview, ...period, ...monthly }
  for (const [name, sql] of Object.entries(queries)) {
    if (typeof sql !== 'string') continue
    const sources = [...sql.matchAll(/(?:FROM|JOIN)\s+(quotes|production_orders|production_quotes|labor_fee_confirmations|supplier_contracts)\s+([a-z_]+)\b/g)]
    for (const [, table, alias] of sources) {
      if (table === 'labor_fee_confirmations') {
        assert.ok(sql.includes(`${alias}.snapshot->>'${TEST_RECORD_OWNER_FIELD}'`), `${name}: missing labor snapshot exclusion`)
        continue
      }
      assert.ok(sql.includes(testRecordListSql(alias!)) || (name === 'overviewActiveSql' && sql.includes(testRecordSql(alias!))), `${name}: missing exclusion for ${table} ${alias}`)
    }
  }
})

test('labor statistics exclude a newly marked live parent even with an old unmarked snapshot', () => {
  assert.match(overviewRegularLaborSql(), /FROM production_quotes/)
  assert.match(overviewRegularLaborSql(), /l\.production_quote_id/)
})

test('test business audit activity does not contribute to active people, while logins remain counted', () => {
  assert.match(overview.overviewActiveSql, /FROM auth_sessions/)
  assert.match(overview.overviewActiveSql, /a\.entity_type/)
  assert.match(overview.overviewActiveSql, /FROM quotes/)
  assert.match(overview.overviewActiveSql, /FROM production_orders/)
  assert.match(overview.overviewActiveSql, /FROM production_quotes/)
  assert.match(overview.overviewActiveSql, /FROM supplier_contracts/)
})
