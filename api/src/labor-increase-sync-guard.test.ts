import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { pushProductionOrderToFeishu } from './production-order-sync.js'
import { createNewQuoteInFeishu } from './new-quote-create.js'
import { increaseProductionFallback } from './labor-increase-source.js'

test('local price increase production and labor cannot enter external creation through a leftover job', async () => {
  const config = { FEISHU_PRODUCTION_ORDER_BASE_TOKEN: 'base', FEISHU_PRODUCTION_ORDER_TABLE_ID: 'table',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'base', FEISHU_NEW_QUOTE_TABLE_ID: 'table' } as AppConfig
  for (const type of ['production', 'labor']) {
    let reads = 0
    const pool = { query: async (sql: string) => {
      assert.match(sql, /^SELECT/)
      reads++
      return { rows: [{ payload: type === 'production' ? { increaseSyncTarget: 'local' } : { source: { increase_sync_target: 'local' } } }] }
    } } as unknown as Pool
    await assert.rejects(type === 'production'
      ? pushProductionOrderToFeishu(pool, config, 'id')
      : createNewQuoteInFeishu(pool, config, 'id'), /local_labor_sync_forbidden/)
    assert.equal(reads, 1)
  }
})

test('an explicitly cleared quantity is preserved while only a missing field uses the saved quantity', () => {
  for (const empty of [null, '']) {
    assert.equal(increaseProductionFallback({ fields: { 下单数量: empty, 数量: 12 } }, '').orderQuantity, '')
  }
  assert.equal(increaseProductionFallback({ fields: { 数量: 12 } }, '').orderQuantity, 12)
  assert.equal(increaseProductionFallback({ fields: { 下单数量: 0, 数量: 12 } }, '').orderQuantity, 0)
})
