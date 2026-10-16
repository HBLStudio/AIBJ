import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyExtraContractNotifyVisibility,
  EXTRA_CONTRACT_NOTIFY_SUPPLIERS,
  EXTRA_CONTRACT_NOTIFY_USER_NAME,
  loadExtraContractNotifyUnionIds,
  supplierMatchesExtraContractNotify,
} from './supplier-contract-extra-notify.js'

test('only 广州番禺玉锦福 and 向先生 qualify for extra contract notify', () => {
  assert.deepEqual([...EXTRA_CONTRACT_NOTIFY_SUPPLIERS], ['广州番禺玉锦福', '向先生'])
  assert.equal(EXTRA_CONTRACT_NOTIFY_USER_NAME, '黄亚晓')
  assert.equal(supplierMatchesExtraContractNotify('广州番禺玉锦福'), true)
  assert.equal(supplierMatchesExtraContractNotify(' 向先生 '), true)
  assert.equal(supplierMatchesExtraContractNotify('军盛黄铜', '广州番禺玉锦福'), true)
  assert.equal(supplierMatchesExtraContractNotify('军盛黄铜'), false)
  assert.equal(supplierMatchesExtraContractNotify(''), false)
  assert.equal(supplierMatchesExtraContractNotify(null, undefined), false)
})

test('loadExtraContractNotifyUnionIds reads the active named user', async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      return { rows: [{ feishu_union_id: 'on-huang' }] }
    },
  }
  assert.deepEqual(await loadExtraContractNotifyUnionIds(pool), ['on-huang'])
  assert.equal(calls[0]?.values?.[0], '黄亚晓')
  assert.match(calls[0]?.sql ?? '', /u\.name = \$1/)
  assert.match(calls[0]?.sql ?? '', /u\.is_active = true/)
})

test('extra contract visibility keeps purchaser scope and adds the two suppliers for 黄亚晓', () => {
  const conditions: string[] = []
  const values: Array<string | number | string[]> = ['on-buy']
  applyExtraContractNotifyVisibility(conditions, values, '$1')
  assert.deepEqual(values, ['on-buy', ['广州番禺玉锦福', '向先生'], '黄亚晓'])
  assert.match(conditions.join(' '), /purchaser_union_id = \$1/)
  assert.match(conditions.join(' '), /supplier_name/)
  assert.match(conditions.join(' '), /u\.name = \$3/)
})
