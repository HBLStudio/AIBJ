import assert from 'node:assert/strict'
import test from 'node:test'
import { applyKGoldPlainChainCatalogSelection, mergeKGoldPlainChainCatalogFields } from './quote-product-catalog.js'

const snapshot = {
  businessId: 'KGSL-0001',
  sku: 'FC01-G-0.7-16',
  确认工费: 30,
  电镀费: 0,
  预估金重: 0.5,
  损耗: 1.03,
  补口费每克: 5.4,
}

test('merges catalog snapshot onto existing quote fields without dropping 规格', () => {
  const fields: Record<string, unknown> = {
    SKU: 'wrong-sku',
    材质: '18K',
    款式: '素链-项链',
    识别结果: JSON.stringify({ 规格: '18inch', 品质要求: '普通品质', 倒模重量: '1.2' }),
  }
  mergeKGoldPlainChainCatalogFields(fields, snapshot)
  assert.equal(fields.触发识别, false)
  assert.equal(fields.跳过确认工费, true)
  assert.equal(fields.倒模重量, '0.5')
  assert.equal(fields.半成品重量, '')
  const recognition = JSON.parse(String(fields.识别结果)) as Record<string, unknown>
  assert.equal(recognition.规格, '18inch')
  assert.equal(recognition.倒模重量, '1.2')
  assert.equal(recognition.品质要求, '普通品质')
  assert.equal((fields.上架款K金素链 as { businessId?: string }).businessId, 'KGSL-0001')
})

test('keeps an explicit casting weight when applying the catalog snapshot', () => {
  const fields: Record<string, unknown> = { 识别结果: JSON.stringify({ 规格: '16inch' }), 半成品重量: '0.67' }
  mergeKGoldPlainChainCatalogFields(fields, snapshot, '0.88')
  assert.equal(fields.倒模重量, '0.88')
  assert.equal(fields.半成品重量, '')
  assert.equal(JSON.parse(String(fields.识别结果)).倒模重量, undefined)
})

test('looks up the selected catalog row by business id', async () => {
  const client = {
    query: async (_sql: string, params?: unknown[]) => {
      assert.equal(params?.[1], 'KGSL-0001')
      return {
        rows: [{
          business_id: 'KGSL-0001',
          payload: { fields: { SKU: 'FC01-G-0.7-16', 确认工费: 30, 预估金重: 0.5, 损耗: 1.03, '补口费/克': 5.4 } },
        }],
      }
    },
  }
  const fields: Record<string, unknown> = { SKU: 'typed' }
  const applied = await applyKGoldPlainChainCatalogSelection(client, fields, 'KGSL-0001')
  assert.equal(applied.sku, 'FC01-G-0.7-16')
  assert.equal(fields.跳过确认工费, true)
})

test('throws when the selected catalog row is missing', async () => {
  const client = { query: async () => ({ rows: [] }) }
  await assert.rejects(
    () => applyKGoldPlainChainCatalogSelection(client, {}, 'KGSL-9999'),
    /k_gold_plain_chain_not_found/,
  )
})
