import assert from 'node:assert/strict'
import test from 'node:test'
import {
  EXCEL_SUPPLIER_NOTE_SOURCE_KEY,
  applyDesignDevInboundSeed,
  insertDesignDevSupplierNote,
  loadDesignDevOrderSeed,
  parseQuoterProductionRequirements,
  type DesignDevOrderSeed,
} from './design-dev-inbound.js'

test('inbound seed marks stainless design-dev uploads and copies gram weight', () => {
  assert.deepEqual(applyDesignDevInboundSeed({ SKU: 'A' }, null), { SKU: 'A' })
  assert.deepEqual(applyDesignDevInboundSeed({ SKU: 'A', 材质: 'S925' }, {
    origin: 'design_dev',
    gramWeight: '1.68',
    castingWeight: null,
    unitPrice: 3.5,
    material: null,
    style: null,
  }), {
    SKU: 'A',
    材质: '不锈钢',
    设计开发上传: true,
    克重: '1.68',
  })
  assert.deepEqual(applyDesignDevInboundSeed({ SKU: 'A' }, {
    origin: 'design_dev',
    gramWeight: null,
    castingWeight: null,
    unitPrice: 0,
    material: null,
    style: null,
  }), {
    SKU: 'A',
    材质: '不锈钢',
    设计开发上传: true,
  })
  assert.deepEqual(applyDesignDevInboundSeed({ SKU: 'A' }, {
    origin: 'design_dev',
    gramWeight: null,
    castingWeight: null,
    unitPrice: 0,
    material: null,
    style: null,
    packagingImages: [{ asset_id: 'pkg-1', name: 'pack.png' }],
  }), {
    SKU: 'A',
    材质: '不锈钢',
    设计开发上传: true,
    包装图: [{ asset_id: 'pkg-1', name: 'pack.png' }],
  })
})

test('inbound seed copies quoter labor fee, material and style without stainless', () => {
  assert.deepEqual(applyDesignDevInboundSeed({ SKU: 'B' }, {
    origin: 'quoter',
    gramWeight: null,
    castingWeight: '9.2',
    unitPrice: 6.5,
    material: 'S925',
    style: '耳钉',
  }), {
    SKU: 'B',
    工费: 6.5,
    倒模重量: '9.2',
    材质: 'S925',
    款式: '耳钉',
  })
  assert.deepEqual(applyDesignDevInboundSeed({ SKU: 'B', 材质: '18K' }, {
    origin: 'quoter',
    gramWeight: null,
    castingWeight: null,
    unitPrice: null,
    material: null,
    style: null,
  }), {
    SKU: 'B',
    材质: '18K',
  })
})

test('parses quoter production requirements for material and exact style', () => {
  assert.deepEqual(parseQuoterProductionRequirements('耳钉\n材质：925纯银'), { material: 'S925', style: '耳钉' })
  assert.deepEqual(parseQuoterProductionRequirements('耳坠\n材质：925纯银'), { material: 'S925', style: '' })
  assert.deepEqual(parseQuoterProductionRequirements('耳环\n材质：S925'), { material: 'S925', style: '' })
  assert.deepEqual(parseQuoterProductionRequirements('戒指'), { material: '', style: '戒指' })
  assert.deepEqual(parseQuoterProductionRequirements('吊坠'), { material: '', style: '吊坠' })
  assert.deepEqual(parseQuoterProductionRequirements('手链'), { material: '', style: '' })
  assert.deepEqual(parseQuoterProductionRequirements('手链（链条+吊坠）'), { material: '', style: '手链（链条+吊坠）' })
})

test('loads gram weight and unit price from a design-dev production order', async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const client = {
    query: async (sql: string, params: unknown[]) => {
      queries.push({ sql, params })
      return { rows: [{ payload: { origin: 'design_dev', gramWeight: 1.68, unitPrice: 3.5, remark: '加急', handlerId: 'on_dev' } }] }
    },
  }
  assert.deepEqual(await loadDesignDevOrderSeed(client, ' rec_po '), {
    origin: 'design_dev',
    gramWeight: '1.68',
    castingWeight: null,
    unitPrice: 3.5,
    material: null,
    style: null,
    remark: '加急',
    handlerUnionId: 'on_dev',
    packagingImages: [],
  })
  assert.match(queries[0]?.sql ?? '', /payload ->> 'origin' IN \('design_dev', 'quoter'\)/)
  assert.deepEqual(queries[0]?.params, ['rec_po'])
  assert.equal(await loadDesignDevOrderSeed(client, '  '), null)
  const missing = { query: async () => ({ rows: [] }) }
  assert.equal(await loadDesignDevOrderSeed(missing, 'rec_missing'), null)
})

test('loads quoter origin material and style from a production order', async () => {
  const client = {
    query: async () => ({ rows: [{ payload: { origin: 'quoter', unitPrice: 11, castingWeight: '9.2', material: 'S925', style: '耳钉' } }] }),
  }
  assert.deepEqual(await loadDesignDevOrderSeed(client, 'rec_quoter'), {
    origin: 'quoter',
    gramWeight: null,
    castingWeight: '9.2',
    unitPrice: 11,
    material: 'S925',
    style: '耳钉',
    remark: null,
    handlerUnionId: null,
    packagingImages: [],
  })
})

test('loads packaging images from a design-dev production order payload', async () => {
  const client = {
    query: async () => ({
      rows: [{
        payload: {
          origin: 'design_dev',
          packagingImages: [{ asset_id: 'pkg-1', name: 'pack.png' }, null, 'skip'],
        },
      }],
    }),
  }
  const seed = await loadDesignDevOrderSeed(client, 'rec_pack')
  assert.deepEqual(seed?.packagingImages, [{ asset_id: 'pkg-1', name: 'pack.png' }])
})

function seed(overrides: Partial<DesignDevOrderSeed> = {}): DesignDevOrderSeed {
  return {
    origin: 'design_dev' as const,
    gramWeight: null,
    castingWeight: null,
    unitPrice: null,
    material: null,
    style: null,
    remark: '加急电镀',
    handlerUnionId: 'on_dev',
    ...overrides,
  }
}

test('inserts design-dev excel remark as a supplier note on first inbound', async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params })
      if (sql.includes('FROM users')) return { rows: [{ name: '贺俊俊' }] }
      return { rows: [] }
    },
  }
  await insertDesignDevSupplierNote(client, 'labor-1', seed())
  assert.equal(queries.length, 2)
  assert.match(queries[0]?.sql ?? '', /FROM users/)
  assert.deepEqual(queries[0]?.params, ['on_dev'])
  assert.match(queries[1]?.sql ?? '', /INSERT INTO labor_comments/)
  assert.match(queries[1]?.sql ?? '', /'supplier_note'/)
  assert.deepEqual(queries[1]?.params, [
    'labor-1',
    'on_dev',
    '贺俊俊',
    '加急电镀',
    EXCEL_SUPPLIER_NOTE_SOURCE_KEY,
  ])
})

test('skips excel supplier note when origin is quoter or remark is empty', async () => {
  const queries: Array<{ sql: string }> = []
  const client = { query: async (sql: string) => { queries.push({ sql }); return { rows: [] } } }
  await insertDesignDevSupplierNote(client, 'labor-1', seed({ origin: 'quoter' }))
  await insertDesignDevSupplierNote(client, 'labor-1', seed({ remark: '  ' }))
  await insertDesignDevSupplierNote(client, 'labor-1', null)
  assert.equal(queries.length, 0)
})

test('uses 设计开发 as the author name when the uploader is missing', async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params })
      return { rows: [] }
    },
  }
  await insertDesignDevSupplierNote(client, 'labor-1', seed({ handlerUnionId: null }))
  assert.equal(queries.length, 1)
  assert.match(queries[0]?.sql ?? '', /INSERT INTO labor_comments/)
  assert.equal(queries[0]?.params[2], '设计开发')
  assert.equal(queries[0]?.params[1], '')
})
