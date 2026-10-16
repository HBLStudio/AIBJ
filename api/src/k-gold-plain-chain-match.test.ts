import assert from 'node:assert/strict'
import test from 'node:test'
import { isKGoldPlainChainCatalogProduct, lookupKGoldPlainChainByBusinessId, lookupKGoldPlainChainMatches, productMayUseKGoldPlainChainCatalog } from './k-gold-plain-chain-match.js'

test('catalog picker eligibility is gold 素链 regardless of SKU', () => {
  assert.equal(isKGoldPlainChainCatalogProduct({ material: '18K', style: '素链-项链' }), true)
  assert.equal(isKGoldPlainChainCatalogProduct({ material: '9K', style: '素链-手链' }), true)
  assert.equal(isKGoldPlainChainCatalogProduct({ material: 'S925', style: '素链-项链' }), false)
  assert.equal(isKGoldPlainChainCatalogProduct({ material: '18K', style: '耳钉' }), false)
})

test('only looks up gold 素链 products that have a SKU', () => {
  assert.equal(productMayUseKGoldPlainChainCatalog({ material: '18K', style: '素链-项链', sku: 'FC01-G-0.7-16' }), true)
  assert.equal(productMayUseKGoldPlainChainCatalog({ material: '10K', style: '素链-手链', sku: 'abc' }), true)
  assert.equal(productMayUseKGoldPlainChainCatalog({ material: 'S925', style: '素链-项链', sku: 'FC01-G-0.7-16' }), false)
  assert.equal(productMayUseKGoldPlainChainCatalog({ material: '18K', style: '戒指', sku: 'FC01-G-0.7-16' }), false)
  assert.equal(productMayUseKGoldPlainChainCatalog({ material: '18K', style: '素链-项链', sku: '  ' }), false)
})

test('does not query reference_records unless a catalog candidate exists', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      return { rows: [] }
    },
  }
  const matches = await lookupKGoldPlainChainMatches(client, [
    { material: 'S925', style: '项链', sku: 'GZR-1' },
    { material: '18K', style: '戒指', sku: 'FC01-G-0.7-16' },
  ])
  assert.equal(matches.size, 0)
  assert.equal(calls.length, 0)
})

test('matches the first business_id for a duplicate SKU and ignores later rows', async () => {
  const client = {
    query: async () => ({
      rows: [
        { business_id: 'KGSL-0001', payload: { fields: { SKU: 'FC01-G-0.7-16', 确认工费: 30, 预估金重: 0.5, 损耗: 1.03, '补口费/克': 5.4 } } },
        { business_id: 'KGSL-0099', payload: { fields: { SKU: 'fc01-g-0.7-16', 确认工费: 99, 预估金重: 9, 损耗: 2, '补口费/克': 9 } } },
      ],
    }),
  }
  const matches = await lookupKGoldPlainChainMatches(client, [
    { material: '18K', style: '素链-项链', sku: 'FC01-G-0.7-16' },
  ])
  assert.equal(matches.get('fc01-g-0.7-16')?.businessId, 'KGSL-0001')
  assert.equal(matches.get('fc01-g-0.7-16')?.确认工费, 30)
})

test('looks up a catalog row by business id without requiring 素链 style', async () => {
  const client = {
    query: async (_sql: string, params?: unknown[]) => {
      assert.equal(params?.[0], '上架款K金素链')
      assert.equal(params?.[1], 'KGSL-0011')
      return {
        rows: [{
          business_id: 'KGSL-0011',
          payload: { fields: { SKU: 'FC02-G-1.0-18', 确认工费: 30, 电镀费: 7, 预估金重: 1.2, 损耗: 1.03, '补口费/克': 5.4 } },
        }],
      }
    },
  }
  const snapshot = await lookupKGoldPlainChainByBusinessId(client, 'KGSL-0011')
  assert.equal(snapshot?.businessId, 'KGSL-0011')
  assert.equal(snapshot?.sku, 'FC02-G-1.0-18')
  assert.equal(snapshot?.电镀费, 7)
})

test('falls through to no match when lookup throws', async () => {
  const client = {
    query: async () => {
      throw new Error('db_unavailable')
    },
  }
  const matches = await lookupKGoldPlainChainMatches(client, [
    { material: '18K', style: '素链-项链', sku: 'FC01-G-0.7-16' },
  ])
  assert.equal(matches.size, 0)
})
