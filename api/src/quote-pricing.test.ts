import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { applyMaterialStylePreview, freezeAutoSilverPriceAtApproval, getPricingPermissions, readSilverPriceIdempotencyKey, resolveQuotePricing, snapshotAutoSilverPriceIfNeeded, snapshotGoldPriceIfNeeded } from './quote-pricing.js'
import type { QuoteScope } from './quote-access.js'
import { calculateQuoteCost } from '../../shared/quote-calculation.js'

function scope(overrides: Partial<QuoteScope>): QuoteScope {
  return {
    userId: 'user-id',
    unionId: 'union-id',
    isSuperAdmin: false,
    hasSalesRole: false,
    hasQuoterRole: false,
    ...overrides,
  }
}

test('silver price idempotency keys are bounded', () => {
  assert.equal(readSilverPriceIdempotencyKey(' price-request-1 '), 'price-request-1')
  assert.equal(readSilverPriceIdempotencyKey(undefined), null)
  assert.throws(() => readSilverPriceIdempotencyKey('bad key'), /silver_price_idempotency_key_invalid/)
})

test('sales can edit red pricing inputs but cannot see or edit links', () => {
  assert.deepEqual(getPricingPermissions(scope({ hasSalesRole: true }), true), {
    canEdit: true,
    canEditLinks: false,
    canEditGoldPrice: false,
    canEditSilverPrice: false,
    showLinks: false,
    canManageSilverPrice: false,
  })
})

test('quoters can edit and see links', () => {
  assert.deepEqual(getPricingPermissions(scope({ hasQuoterRole: true }), true), {
    canEdit: true,
    canEditLinks: true,
    canEditGoldPrice: true,
    canEditSilverPrice: true,
    showLinks: true,
    canManageSilverPrice: true,
  })
})

test('read-only sales status disables all pricing edits', () => {
  assert.deepEqual(getPricingPermissions(scope({ hasSalesRole: true }), false), {
    canEdit: false,
    canEditLinks: false,
    canEditGoldPrice: false,
    canEditSilverPrice: false,
    showLinks: false,
    canManageSilverPrice: false,
  })
})

test('applies material and style preview without persisting the source quote', () => {
  const quote = {
    id: 'quote-id',
    version: 1,
    payload: { fields: { 产品描述: '普通报价', 材质: '铜', 款式: '套链（链条+吊坠）' } },
  }
  const preview = applyMaterialStylePreview(quote, 'S925', '戒指')
  assert.equal((preview.payload as { fields: { 材质: string; 款式: string } }).fields.材质, 'S925')
  assert.equal((preview.payload as { fields: { 材质: string; 款式: string } }).fields.款式, '戒指')
  assert.equal((quote.payload as { fields: { 材质: string } }).fields.材质, '铜')
  const unchanged = applyMaterialStylePreview(quote)
  assert.equal(unchanged, quote)
})

test('unsaved AI chain and accessory details contribute to semi-finished weight', async () => {
  const pool = {
    query: async <T>(sql: string) => ({
      rows: sql.includes('FROM reference_records')
        ? [
            { business_id: 'chain-a', payload: { fields: { 单位重量: '0.071', 单位: 'm' } } },
            { business_id: 'chain-b', payload: { fields: { 单位重量: '0.112', 单位: 'm' } } },
            { business_id: 'part-a', payload: { fields: { 单位重量: '0.2' } } },
          ] as T[]
        : [] as T[],
      rowCount: 0,
    }),
  } as unknown as Pick<Pool, 'query'>
  const quote = {
    id: 'quote-id',
    version: 1,
    payload: {
      fields: {
        材质: '10K',
        款式: '套链（链条+吊坠）',
        识别结果: JSON.stringify({
          链条明细: ['chain-a,45cm', 'chain-b,5cm'],
          配件明细: 'part-a,3',
        }),
      },
    },
  }

  const initialPricing = await resolveQuotePricing(pool, quote, [], true)
  const savedEmptyPricing = await resolveQuotePricing(pool, quote, [], false)

  assert.equal(initialPricing.semiFinishedWeight, '0.64')
  assert.equal(savedEmptyPricing.semiFinishedWeight, '0')
})

test('initial pricing uses the current casting weight instead of its recognition snapshot', async () => {
  const pool = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id', version: 2,
    payload: { fields: { 材质: 'S925', 款式: '耳夹', 倒模重量: '23.5', 识别结果: '{"倒模重量":"20"}' } },
  }, [], true)
  assert.equal(pricing.calculation.inputs.rows.find((row) => row.groupKey === '倒模费')?.quantity, '23.5')
  assert.equal(pricing.calculation.breakdown.倒模费, 9.4)
})

test('an older calculation cannot replace initial rows generated with the current weight', async () => {
  const stored = calculateQuoteCost('S925', { 材质: 'S925', 款式: '耳夹', 倒模重量: '20' }, [])
  const pool = { query: async (sql: string) => sql.includes('quote_calculations')
    ? { rows: [{ inputs: stored }], rowCount: 1 } : { rows: [], rowCount: 0 } } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id', version: 2,
    payload: { fields: { 材质: 'S925', 款式: '耳夹', 倒模重量: '23.5', 识别结果: '{"倒模重量":"20"}' } },
  }, [], true)
  assert.equal(pricing.calculation.inputs.rows.find((row) => row.groupKey === '倒模费')?.quantity, '23.5')
  assert.equal(pricing.calculation.breakdown.倒模费, 9.4)
})

test('snapshot detail rows take priority over recognition and retain manually edited fees', async () => {
  const stored = calculateQuoteCost('S925', { 材质: 'S925', 款式: '耳夹', 倒模重量: '20' }, [
    { id: 'manual-casting', groupKey: '倒模费', sourceType: 'custom', unitPrice: '0.4', quantity: '20', subtotal: '15', auxiliaryInfo: '', note: '' },
    { id: 'manual-other', groupKey: '其他费', sourceType: 'custom', unitPrice: '30', quantity: '1', subtotal: '30', auxiliaryInfo: '', note: '' },
  ])
  const pool = { query: async (sql: string) => sql.includes('quote_calculations')
    ? { rows: [{ inputs: stored }], rowCount: 1 } : { rows: [], rowCount: 0 } } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id', version: 2,
    payload: { fields: { 材质: 'S925', 款式: '耳夹', 倒模重量: '23.5', 识别结果: '{"倒模重量":"20"}' } },
  }, [], true)
  assert.equal(pricing.calculation.inputs.rows.find((row) => row.groupKey === '倒模费')?.quantity, '23.5')
  assert.equal(pricing.calculation.breakdown.倒模费, 15)
  assert.equal(pricing.calculation.breakdown.其他费, 30)
})

test('recognition fallback prices copper details even when semi-finished weight is hidden', async () => {
  const references: Record<string, Record<string, unknown>> = {
    'LT-铜-0741': { 链条ID: 'LT-铜-0741', 单位: ['米'], '单位重量(g)': 0.5, 一米单价: 0.5, '单位工费(CNY)': '0.555555556' },
    'PJ-铜-0490': { 配件ID: 'PJ-铜-0490', '单位工费(CNY)': '0.15' },
    'ST-00067': { 石头ID: 'ST-00067', '单价(CNY)': 1.4, 石头材质: ['锆石'] },
    'XGF-0049': { 镶工费ID: 'XGF-0049', '单价(CNY)': 0.2 },
    'ZPF-0038': { 执抛费ID: 'ZPF-0038', '单价(CNY)': 2 },
    'LTDDF-1713': { 链条电镀费ID: 'LTDDF-1713', '单价(CNY)': null },
    'QTF-0001': { 其他费ID: 'QTF-0001', '单价(CNY)': 0.2 },
  }
  const pool = {
    query: async <T>(sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM quote_detail_sets')) return { rows: [], rowCount: 0 }
      if (sql.includes('FROM reference_records')) {
        const ids = params[1] as string[]
        return {
          rows: ids.filter((id) => references[id]).map((business_id) => ({ business_id, payload: { fields: references[business_id] } })) as T[],
          rowCount: ids.length,
        }
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pick<Pool, 'query'>
  const quote = {
    id: 'quote-id',
    version: 1,
    status: 'quote_review',
    payload: {
      fields: {
        材质: '铜',
        款式: '套链（链条+吊坠）',
        识别结果: JSON.stringify({
          链条明细: ['LT-铜-0741,21cm'],
          配件明细: ['PJ-铜-0490,1pcs'],
          石头明细: ['ST-00067,1pcs'],
          镶工费: ['XGF-0049,1pcs'],
          执抛费: ['ZPF-0038'],
          链条电镀费: ['LTDDF-1713'],
          其他费: ['QTF-0001'],
          倒模重量: '2.8g',
        }),
      },
    },
  }

  const pricing = await resolveQuotePricing(pool, quote, undefined, true)

  assert.equal(pricing.showSemiFinishedWeight, false)
  assert.equal(pricing.semiFinishedWeight, '')
  assert.equal(pricing.calculation.breakdown.倒模费, 1.12)
  assert.equal(pricing.calculation.breakdown.石头成本, 1.4)
  assert.equal(pricing.calculation.breakdown.镶工费, 0.2)
  assert.equal(pricing.calculation.breakdown.执抛费, 2)
  assert.equal(pricing.calculation.breakdown.其他费, 0.2)
  assert.equal(pricing.calculation.breakdown.半成品工费, 0.27)
  assert.equal(pricing.calculation.breakdown.链条电镀费, 0)
  assert.equal(pricing.calculation.result, 5.4)
})

test('pricing repairs a missing casting-fee row in an initialized detail set', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quote_detail_sets')) {
        return {
          rows: [{
            rows: [{ groupKey: '执抛费', unitPrice: '1.5', quantity: '1', subtotal: '1.5' }],
            casting_fee_suppressed: false,
          }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id',
    status: 'quote_review',
    version: 1,
    payload: { fields: { 材质: 'S925', 款式: '耳夹', 倒模重量: '1.5', 银价: '14.5' } },
  })
  assert.equal(pricing.calculation.breakdown.倒模费, 0.6)
  assert.equal(pricing.calculation.inputs.rows.some((item) => item.groupKey === '倒模费'), true)
})

test('fills empty 报价数量 from recognition without reading 产品描述', async () => {
  const pool = {
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as Pick<Pool, 'query'>
  const fromRecognition = await resolveQuotePricing(pool, {
    id: 'quote-id',
    version: 1,
    payload: {
      fields: {
        材质: '铜',
        款式: '耳钉',
        产品描述: '数量：50对',
        识别结果: JSON.stringify({ 报价数量: '100对' }),
      },
    },
  }, [])
  const fromDescription = await resolveQuotePricing(pool, {
    id: 'quote-id',
    version: 1,
    payload: {
      fields: {
        材质: '铜',
        款式: '耳钉',
        产品描述: '石头：5mm 3A白锆\n数量：100对',
      },
    },
  }, [])
  const kept = await resolveQuotePricing(pool, {
    id: 'quote-id',
    version: 1,
    payload: {
      fields: {
        材质: '铜',
        款式: '耳钉',
        报价数量: '8',
        产品描述: '数量：100对',
        识别结果: JSON.stringify({ 报价数量: '100' }),
      },
    },
  }, [])

  assert.equal(fromRecognition.quoteQuantity, '100')
  assert.equal(fromDescription.quoteQuantity, '')
  assert.equal(kept.quoteQuantity, '8')
})

test('shows semi-finished weight for all precious-material styles', async () => {
  const pool = {
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as Pick<Pool, 'query'>
  const ring = await resolveQuotePricing(pool, {
    id: 'quote-id',
    version: 1,
    payload: { fields: { 材质: 'S925', 款式: '戒指' } },
  }, [])
  const hoop = await resolveQuotePricing(pool, {
    id: 'quote-id',
    version: 1,
    payload: { fields: { 材质: 'S925', 款式: '耳圈' } },
  }, [])
  const necklace = await resolveQuotePricing(pool, {
    id: 'quote-id',
    version: 1,
    payload: { fields: { 材质: 'S925', 款式: '套链（链条+吊坠）' } },
  }, [])
  const stoneChain = await resolveQuotePricing(pool, {
    id: 'quote-id',
    version: 1,
    payload: { fields: { 材质: 'S925', 款式: '石位链-手链' } },
  }, [])

  assert.equal(ring.showSemiFinishedWeight, true)
  assert.equal(ring.semiFinishedWeight, '0')
  assert.equal(ring.showSilverPrice, true)
  assert.equal(hoop.showSemiFinishedWeight, true)
  assert.equal(necklace.showSemiFinishedWeight, true)
  assert.equal(stoneChain.showSemiFinishedWeight, true)
})

test('hides 半成品重量 for catalog K-gold plain-chain quotes', async () => {
  const pool = {
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id',
    version: 1,
    payload: {
      fields: {
        材质: '18K',
        款式: '素链-项链',
        跳过确认工费: true,
        上架款K金素链: {
          businessId: 'KGSL-0001',
          sku: 'FC01-G-0.7-16',
          确认工费: 30,
          预估金重: 0.5,
          损耗: 1.03,
          '补口费/克': 5.4,
        },
      },
    },
  }, [])
  assert.equal(pricing.showSemiFinishedWeight, false)
  assert.equal(pricing.showGoldPrice, true)
  assert.equal(pricing.calculation.breakdown.基础工费, 19)
  assert.equal(pricing.calculation.breakdown.补口费, 0.82)
  assert.equal(pricing.calculation.subtotal, 19.82)
  assert.equal(pricing.calculation.multiplier, 1.04)
  assert.equal(pricing.calculation.result, 20.61)
})

test('approved auto quotes keep the stored silver price instead of the live period', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'active', price: '15.000000', effective_at: '2026-09-11T00:00:00.000Z', ended_at: null }], rowCount: 1 }
      }
      if (sql.includes('FROM quote_calculations')) {
        throw new Error('approved quotes with a stored silver price must not fall back to calculations')
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pick<Pool, 'query'>
  const quote = {
    id: 'quote-id',
    status: 'approved',
    version: 4,
    payload: { fields: { 材质: 'S925', 款式: '戒指', 银价: '16', 银价来源: 'auto' } },
  }
  const pricing = await resolveQuotePricing(pool, quote, [])
  assert.equal(pricing.silverPrice, '16')
  assert.equal(pricing.silverPriceSource, 'auto')
  assert.equal(pricing.silverPriceFollowsActive, false)
  assert.equal(pricing.activeSilverPrice?.price, '15.000000')
})

test('approved auto quotes without a stored price fall back to the last calculation', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'active', price: '15.000000', effective_at: '2026-09-11T00:00:00.000Z', ended_at: null }], rowCount: 1 }
      }
      if (sql.includes('FROM quote_calculations')) {
        return {
          rows: [{ inputs: { breakdown: {}, inputs: { material: 'S925', fields: { 银价: '16' }, rows: [] }, subtotal: 0, multiplier: 1, result: 0 } }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id',
    status: 'approved',
    version: 4,
    payload: { fields: { 材质: 'S925', 款式: '戒指', 银价来源: 'auto' } },
  }, [])
  assert.equal(pricing.silverPrice, '16')
  assert.equal(pricing.silverPriceFollowsActive, false)
})

test('unapproved auto quotes still follow the live silver price', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'active', price: '15.000000', effective_at: '2026-09-11T00:00:00.000Z', ended_at: null }], rowCount: 1 }
      }
      if (sql.includes('FROM quote_calculations')) {
        throw new Error('live auto quotes must not read frozen calculation silver prices')
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id',
    status: 'quote_review',
    version: 2,
    payload: { fields: { 材质: 'S925', 款式: '戒指', 银价来源: 'auto' } },
  }, [])
  assert.equal(pricing.silverPrice, '15.000000')
  assert.equal(pricing.silverPriceFollowsActive, true)
})

test('fills empty auto silver price from the active period when snapshotting', async () => {
  const fields: Record<string, unknown> = { 材质: 'S925', 银价来源: 'auto', 银价: '' }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'p1', price: '15.000000', effective_at: '2026-09-11T00:00:00.000Z', ended_at: null }], rowCount: 1 }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as unknown as Pick<Pool, 'query'>
  await snapshotAutoSilverPriceIfNeeded(pool, fields)
  assert.equal(fields.银价, '15.000000')
})

test('gold quotes without a stored price fall back to the last calculation', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quote_calculations')) {
        return {
          rows: [{ inputs: { breakdown: {}, inputs: { material: '18K', fields: { 足金金价: '780' }, rows: [] }, subtotal: 0, multiplier: 1, result: 0 } }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id',
    status: 'approved',
    version: 4,
    payload: { fields: { 材质: '18K', 款式: '戒指' } },
  }, [])
  assert.equal(pricing.goldPrice, '780')
  assert.equal(pricing.showGoldPrice, true)
})

test('stored gold prices must not fall back to calculations', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quote_calculations')) {
        throw new Error('quotes with a stored gold price must not fall back to calculations')
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pick<Pool, 'query'>
  const pricing = await resolveQuotePricing(pool, {
    id: 'quote-id',
    status: 'approved',
    version: 4,
    payload: { fields: { 材质: '18K', 款式: '戒指', 足金金价: '800' } },
  }, [])
  assert.equal(pricing.goldPrice, '800')
})

test('fills empty gold price from the last calculation when snapshotting', async () => {
  const fields: Record<string, unknown> = { 材质: '18K', 足金金价: '' }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quote_calculations')) {
        return {
          rows: [{ inputs: { breakdown: {}, inputs: { material: '18K', fields: { 足金金价: '780' }, rows: [] }, subtotal: 0, multiplier: 1, result: 0 } }],
          rowCount: 1,
        }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as unknown as Pick<Pool, 'query'>
  await snapshotGoldPriceIfNeeded(pool, 'quote-id', fields)
  assert.equal(fields.足金金价, '780')
})

test('does not overwrite a stored gold price when snapshotting', async () => {
  const fields: Record<string, unknown> = { 材质: '18K', 足金金价: '800' }
  const pool = {
    query: async () => {
      throw new Error('stored gold prices must not query calculations')
    },
  } as unknown as Pick<Pool, 'query'>
  await snapshotGoldPriceIfNeeded(pool, 'quote-id', fields)
  assert.equal(fields.足金金价, '800')
})

test('does not snapshot gold for non-gold materials', async () => {
  const fields: Record<string, unknown> = { 材质: 'S925', 足金金价: '' }
  const pool = {
    query: async () => {
      throw new Error('non-gold quotes must not query gold calculations')
    },
  } as unknown as Pick<Pool, 'query'>
  await snapshotGoldPriceIfNeeded(pool, 'quote-id', fields)
  assert.equal(fields.足金金价, '')
})

test('does not overwrite a stored auto silver price when snapshotting', async () => {
  const fields: Record<string, unknown> = { 材质: 'S925', 银价来源: 'auto', 银价: '16' }
  const pool = {
    query: async () => {
      throw new Error('stored silver prices must not query the live period')
    },
  } as unknown as Pick<Pool, 'query'>
  await snapshotAutoSilverPriceIfNeeded(pool, fields)
  assert.equal(fields.银价, '16')
})

test('approval freezes the current silver price and reports whether the saved calculation is stale', async () => {
  const fields: Record<string, unknown> = { 材质: 'S925', 银价来源: 'auto', 银价: '13.000000' }
  const stored = calculateQuoteCost('S925', { 材质: 'S925', 款式: '戒指', 银价: '11.500000', 报价数量: '1' }, [])
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'p1', price: '11.500000', effective_at: '2026-11-16T01:40:30.000Z', ended_at: null }], rowCount: 1 }
      }
      if (sql.includes('FROM quote_calculations')) return { rows: [{ inputs: stored }], rowCount: 1 }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as unknown as Pick<Pool, 'query'>
  const frozen = await freezeAutoSilverPriceAtApproval(pool, 'quote-id', fields)
  assert.deepEqual(frozen, { price: '11.500000', amountChanged: false })
  assert.equal(fields.银价, '11.500000')
})

test('approval marks the saved amount stale when the active silver price changed', async () => {
  const fields: Record<string, unknown> = { 材质: 'S925', 银价来源: 'auto', 银价: '11.500000' }
  const stored = calculateQuoteCost('S925', { 材质: 'S925', 款式: '戒指', 银价: '11.500000', 报价数量: '1' }, [])
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'p1', price: '12.000000', effective_at: '2026-12-08T01:40:30.000Z', ended_at: null }], rowCount: 1 }
      }
      if (sql.includes('FROM quote_calculations')) return { rows: [{ inputs: stored }], rowCount: 1 }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as unknown as Pick<Pool, 'query'>
  const frozen = await freezeAutoSilverPriceAtApproval(pool, 'quote-id', fields)
  assert.deepEqual(frozen, { price: '12.000000', amountChanged: true })
  assert.equal(fields.银价, '12.000000')
})

test('approval keeps a manual silver price unchanged', async () => {
  const fields: Record<string, unknown> = { 材质: 'S925', 银价来源: 'manual', 银价: '13' }
  const pool = {
    query: async () => {
      throw new Error('manual silver prices must not query the live period')
    },
  } as unknown as Pick<Pool, 'query'>
  assert.equal(await freezeAutoSilverPriceAtApproval(pool, 'quote-id', fields), null)
  assert.equal(fields.银价, '13')
})

test('sales cannot write silver price on a writable quote', async () => {
  const quote = {
    id: 'quote-id',
    status: 'business_confirmation',
    version: 3,
    owner_id: 'sales-id',
    payload: { fields: { 材质: 'S925', 报价数量: '1' } },
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, acting_as_role: null, user_id: 'sales-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'sales' }], rowCount: 1 }
      if (sql.includes('FROM quotes q')) return { rows: [quote], rowCount: 1 }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => {
      throw new Error('sales silver price writes must be rejected before a transaction')
    },
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'PUT',
    url: '/api/quotes/quote-id/pricing-inputs',
    headers: { cookie: 'test_session=session-test' },
    payload: { silverPrice: '16' },
  })
  assert.equal(response.statusCode, 403)
  assert.equal(response.json().error, 'silver_price_read_only')
  await app.close()
})

test('pricing save writes a local archive without Feishu save-record projection', async () => {
  const queries: Array<{ sql: string; values?: unknown[] }> = []
  const quote = {
    id: 'quote-id',
    status: 'quote_review',
    version: 3,
    owner_id: null,
    payload: { fields: { 材质: '10K', 足金金价: '800', 报价数量: '1' } },
  }
  const query = async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) {
      return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }], rowCount: 1 }
    }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
    if (sql.includes('FROM quotes q')) return { rows: [quote], rowCount: 1 }
    if (sql.includes('SELECT payload, version, status FROM quotes')) return { rows: [{ payload: quote.payload, version: quote.version, status: quote.status }], rowCount: 1 }
    if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: 'rec_quote' }], rowCount: 1 }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-id' }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  }
  const client = { query, release() {} }
  const pool = { query, connect: async () => client } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)

  const response = await app.inject({
    method: 'PUT',
    url: '/api/quotes/quote-id/pricing-inputs',
    headers: { cookie: 'test_session=session-test' },
    payload: { quoteQuantity: '2' },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO quote_save_records')), true)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  await app.close()
})

test('pricing save accepts an empty gold price and writes calculated amounts', async () => {
  const queries: string[] = []
  const quote = {
    id: 'quote-id',
    status: 'quote_review',
    version: 3,
    owner_id: null,
    payload: { fields: { 材质: '10K', 足金金价: '', 报价数量: '1' } },
  }
  const query = async (sql: string) => {
    queries.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }], rowCount: 1 }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
    if (sql.includes('FROM quotes q')) return { rows: [quote], rowCount: 1 }
    if (sql.includes('SELECT payload, version, status FROM quotes')) return { rows: [{ payload: quote.payload, version: quote.version, status: quote.status }], rowCount: 1 }
    if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: 'rec_quote' }], rowCount: 1 }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-id' }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'PUT',
    url: '/api/quotes/quote-id/pricing-inputs',
    headers: { cookie: 'test_session=session-test' },
    payload: { quoteQuantity: '2' },
  })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().calculation.breakdown.金值, 0)
  assert.equal(queries.some((sql) => sql.startsWith('UPDATE quotes SET payload')), true)
  await app.close()
})

test('silver price history includes the modifier name', async () => {
  let listedWithUserJoin = false
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
      if (sql.includes('FROM silver_price_periods p') && sql.includes('LEFT JOIN users u ON u.id = p.created_by')) {
        listedWithUserJoin = true
        return {
          rows: [{ id: 'p1', price: '15.500000', effective_at: '2026-09-12T09:13:44.000Z', ended_at: null, created_by_name: '黄彬琳' }],
          rowCount: 1,
        }
      }
      if (sql.includes('FROM silver_price_periods')) {
        return { rows: [{ id: 'p1', price: '15.500000', effective_at: '2026-09-12T09:13:44.000Z', ended_at: null }], rowCount: 1 }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)

  const response = await app.inject({
    method: 'GET',
    url: '/api/silver-prices',
    headers: { cookie: 'test_session=session-test' },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(listedWithUserJoin, true)
  assert.deepEqual(response.json().periods, [
    { id: 'p1', price: '15.500000', effective_at: '2026-09-12T09:13:44.000Z', ended_at: null, created_by_name: '黄彬琳' },
  ])
  await app.close()
})

test('confirming a silver price immediately replaces the current price and preserves history', async () => {
  const transactionQueries: Array<{ sql: string; values?: unknown[] }> = []
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      transactionQueries.push({ sql, values })
      if (/FROM (auth_sessions|role_assignments)/.test(sql)) return pool.query(sql)
      if (sql.includes('INSERT INTO silver_price_periods')) {
        return { rows: [{ id: 'silver-price-id', price: '16.200000', effective_at: '2026-09-03T09:00:01.000Z', ended_at: null }], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
      throw new Error(`Unexpected pool query: ${sql}`)
    },
    connect: async () => client,
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)

  const response = await app.inject({
    method: 'POST',
    url: '/api/silver-prices',
    headers: { cookie: 'test_session=session-test' },
    payload: { price: '16.2' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { id: 'silver-price-id', price: '16.200000', effective_at: '2026-09-03T09:00:01.000Z', ended_at: null })
  assert.equal(transactionQueries.some(({ sql }) => sql.includes("pg_advisory_xact_lock(hashtextextended('aibj.silver_price_periods', 0))")), true)
  assert.equal(transactionQueries.some(({ sql }) => sql.includes('UPDATE silver_price_periods') && sql.includes('ended_at = clock_timestamp()')), true)
  const insert = transactionQueries.find(({ sql }) => sql.includes('INSERT INTO silver_price_periods'))
  assert.equal(insert?.sql.includes('effective_at'), true)
  assert.equal(insert?.sql.includes('effective_from'), false)
  assert.deepEqual(insert?.values, ['16.2', 'admin-id'])
  await app.close()
})

test('silver price replay returns the original period without inserting again', async () => {
  let periodId: string | null = null
  let periodInsertCount = 0
  const period = { id: 'silver-price-idempotent', price: '16.200000', effective_at: '2026-09-03T09:00:01.000Z', ended_at: null }
  const client = {
    query: async (sql: string) => {
      if (/FROM (auth_sessions|role_assignments)/.test(sql)) return pool.query(sql)
      if (sql.includes('FROM silver_price_requests')) return { rows: [{ owner_union_id: 'on_admin', price: '16.2', period_id: periodId }], rowCount: 1 }
      if (sql.includes('FROM silver_price_periods WHERE id')) return { rows: [period], rowCount: 1 }
      if (sql.includes('INSERT INTO silver_price_periods')) { periodInsertCount += 1; return { rows: [period], rowCount: 1 } }
      if (sql.includes('UPDATE silver_price_requests')) { periodId = period.id; return { rows: [], rowCount: 1 } }
      return { rows: [], rowCount: 0 }
    },
    release() {},
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
      throw new Error(`Unexpected pool query: ${sql}`)
    },
    connect: async () => client,
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const headers = { cookie: 'test_session=session-test', 'Idempotency-Key': 'silver-price-request-1' }
  const first = await app.inject({ method: 'POST', url: '/api/silver-prices', headers, payload: { price: '16.2' } })
  const replay = await app.inject({ method: 'POST', url: '/api/silver-prices', headers, payload: { price: '16.2' } })
  assert.equal(first.statusCode, 200)
  assert.equal(replay.statusCode, 200)
  assert.deepEqual(replay.json(), first.json())
  assert.equal(periodInsertCount, 1)
  await app.close()
})

test('pricing persistence failures return a traceable 500 instead of a validation error', async () => {
  const quote = {
    id: 'quote-id',
    status: 'quote_review',
    version: 3,
    owner_id: null,
    payload: { fields: { 材质: '10K', 报价数量: '1' } },
  }
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, acting_as_role: null, user_id: 'admin-id' }], rowCount: 1 }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }], rowCount: 1 }
      if (sql.includes('SELECT q.id, q.owner_id')) return { rows: [quote], rowCount: 1 }
      throw new Error(`Unexpected query: ${sql}`)
    },
    connect: async () => ({
      query: async (sql: string) => {
        if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
        throw new Error('database_connection_lost')
      },
      release: () => undefined,
    }),
  } as unknown as Pool
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'PUT',
    url: '/api/quotes/quote-id/pricing-inputs',
    headers: { cookie: 'test_session=session-test' },
    payload: { quoteQuantity: '2' },
  })
  assert.equal(response.statusCode, 500)
  const body = response.json() as { error?: string; requestId?: string }
  assert.equal(body.error, 'quote_pricing_save_failed')
  assert.match(body.requestId ?? '', /^[0-9a-f-]{36}$/)
  await app.close()
})
