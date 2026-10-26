import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { formatReferenceRecord, listReferenceTable, referenceImageToken, resolveInitialPricingRows, resolveRecognitionDetails, resolveRecognitionReferenceTable } from './quote-reference.js'
import { referenceFilterKeys } from './quote-reference-filters.js'

function emptyStoneCatalog(params: unknown[] | undefined) {
  if (params?.[0] === '石头材质形状表') return { rows: [] as never[] }
  return null
}

test('formats stone references without exposing the business ID', () => {
  const value = formatReferenceRecord({
    fields: {
      石头ID: 'ST-06967',
      石头材质: '锆石',
      石头形状: '圆形',
      石头规格: '1.0',
      石头等级: '5A',
      颜色: '白色',
      损耗: '10%',
    },
  }, {
    category: '石头表',
    idField: '石头ID',
    displayFields: [
      { label: '石头材质', keys: ['石头材质'] },
      { label: '石头形状', keys: ['石头形状'] },
      { label: '石头规格', keys: ['规格', '石头规格'] },
      { label: '石头等级', keys: ['石头等级', '等级'] },
      { label: '石头颜色', keys: ['颜色', '石头颜色'] },
      { label: '损耗', keys: ['损耗'] },
    ],
  })

  assert.equal(value, '石头材质：锆石；石头形状：圆形；石头规格：1.0mm；石头等级：5A；石头颜色：白色；损耗：10%')
  assert.equal(value.includes('ST-06967'), false)
})

test('resolves recognition IDs from local reference records', async () => {
  const pool = {
    query: async () => ({
      rows: [{
        business_id: 'ST-06967',
        payload: {
          fields: {
            石头ID: 'ST-06967',
            石头材质: '锆石',
            石头形状: '圆形',
            石头规格: '1.0',
            石头等级: '5A',
            颜色: '白色',
            损耗: '10%',
          },
        },
      }],
    }),
  } as never

  const details = await resolveRecognitionDetails(pool, JSON.stringify({
    石头明细: ['ST-06967'],
    倒模重量: '6.2g',
  }))

  assert.deepEqual(details, [{
    key: '石头明细',
    label: '石头明细',
      value: '石头材质：锆石；石头形状：圆形；石头规格：1.0mm；石头等级：5A；石头颜色：白色；损耗：10%',
  }])
})

test('does not expose an ID when a reference record is not synced locally', async () => {
  const pool = {
    query: async () => ({ rows: [] }),
  } as never
  const details = await resolveRecognitionDetails(pool, JSON.stringify({ 石头明细: ['ST-06967'] }))
  assert.equal(details[0]?.value, '本地参考资料未同步')
  assert.equal(details[0]?.value.includes('ST-06967'), false)
})

test('returns a protected preview URL for reference attachments', async () => {
  const payload = {
    fields: {
      链条名称: '车花子母链',
      实物图片: [
        { file_token: 'img-chain-1', name: 'chain.png' },
        { file_token: 'img-chain-2', name: 'chain-detail.png' },
      ],
    },
  }
  const pool = {
    query: async () => ({ rows: [{ business_id: 'LT-001', payload }] }),
  } as never

  const details = await resolveRecognitionDetails(pool, JSON.stringify({ 链条明细: ['LT-001,16inch'] }))
  assert.equal(details[0]?.imageUrl, '/api/reference-records/%E9%93%BE%E6%9D%A1%E8%A1%A8/LT-001/images/img-chain-1')
  assert.equal(referenceImageToken(payload, 'img-chain-1'), 'img-chain-1')
  assert.equal(referenceImageToken(payload, 'img-chain-2'), 'img-chain-2')
  assert.equal(referenceImageToken(payload, 'other-token'), null)
})

test('stone recognition details overlay catalog image urls when the row has no custom images', async () => {
  const pool = {
    query: async (_sql: string, params: unknown[]) => {
      if (params?.[0] === '石头材质形状表') {
        return {
          rows: [{
            business_id: 'XZ-0035',
            payload: { fields: { 石头材质: ['莫桑'], 石头形状: ['圆形尖底'], 图片: [{ asset_id: 'd8180967-4d73-443e-aa6b-b5519df36e74', name: 'zircon_002.png' }] } },
          }],
        }
      }
      return {
        rows: [{
          business_id: 'ST-00682',
          payload: { fields: { 石头材质: ['莫桑'], 石头形状: ['圆形尖底'], 图片: [] } },
        }],
      }
    },
  } as never
  const details = await resolveRecognitionDetails(pool, JSON.stringify({ 石头明细: ['ST-00682'] }))
  assert.equal(
    details[0]?.imageUrl,
    '/api/reference-records/%E7%9F%B3%E5%A4%B4%E6%9D%90%E8%B4%A8%E5%BD%A2%E7%8A%B6%E8%A1%A8/XZ-0035/images/d8180967-4d73-443e-aa6b-b5519df36e74',
  )
})

test('does not expose IDs embedded in derived reference fields', () => {
  const value = formatReferenceRecord({
    fields: {
      焊接费ID: 'HJF-0007',
      焊接类型: '普通焊接',
      汇总: '[HJF-0007|普通焊接]',
      分类汇总: '[HJF-0007|普通焊接]',
    },
  }, {
    category: '焊接费表',
    idField: '焊接费ID',
  })

  assert.equal(value, '焊接类型：普通焊接')
  assert.equal(value.includes('HJF-0007'), false)
})

test('bounds deeply nested and oversized reference payload traversal', () => {
  let deeplyNested: unknown = { file_token: 'deep-token' }
  for (let index = 0; index < 20; index += 1) deeplyNested = [deeplyNested]
  assert.equal(referenceImageToken(deeplyNested), null)

  const oversized = Array.from({ length: 101 }, (_, index) => ({ file_token: `img-${index}` }))
  assert.equal(referenceImageToken({ fields: { 实物图片: oversized } }), 'img-0')
  assert.equal(formatReferenceRecord({ fields: { 名称: deeplyNested } }, { category: '链条表', idField: '链条ID', displayFields: [{ label: '名称', keys: ['名称'] }] }), '本地参考记录暂无可展示字段')
})

test('resolves reference IDs when recognition items include quantity or length', async () => {
  const queriedIds: string[] = []
  const pool = {
    query: async (_sql: string, params: unknown[]) => {
      queriedIds.push(...(params[1] as string[]))
      return {
        rows: [
          {
            business_id: 'LT-S925-0025',
            payload: { fields: { 链条名称: '软金龙', 链条规格: '1.2' } },
          },
          {
            business_id: 'PJ-S925-0032',
            payload: { fields: { 配件SKU: '方扣', 配件规格: '2' } },
          },
          {
            business_id: 'XGF-0993',
            payload: { fields: { 镶石方式: '微镶', 石头形状: '圆形', 石头规格: '0.8' } },
          },
        ],
      }
    },
  } as never

  const details = await resolveRecognitionDetails(pool, JSON.stringify({
    链条明细: ['LT-S925-0025,10inch'],
    配件明细: ['PJ-S925-0032，2pcs'],
    镶工费: ['XGF-0993,20pcs'],
  }))

  assert.deepEqual(queriedIds, ['LT-S925-0025', 'PJ-S925-0032', 'XGF-0993'])
  assert.equal(details[0]?.value, '链条名称：软金龙；链条规格：1.2mm；识别补充：10inch')
  assert.equal(details[1]?.value, '配件SKU：方扣；配件规格：2mm；识别补充：2pcs')
  assert.equal(details[2]?.value, '镶石方式：微镶；石头形状：圆形；石头规格：0.8mm；识别补充：20pcs')
})

test('filters chain references by the gold material group', async () => {
  let queriedSql = ''
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      queriedSql = sql
      assert.deepEqual(params[2], ['18K', '14K', '10K', '9K', '24K', 'PT950', 'PT900'])
      return {
        rows: [{
          business_id: 'LT-18K-0001',
          payload: { fields: { 金属材质: ['18K'], 链条名称: '金链', 链条规格: '1.0' } },
        }],
      }
    },
  } as never

  const details = await resolveRecognitionDetails(pool, JSON.stringify({ 链条明细: ['LT-18K-0001,16inch'] }), '18K')

  assert.match(queriedSql, /金属材质/)
  assert.equal(details[0]?.value, '金属材质：18K；链条名称：金链；链条规格：1.0mm；识别补充：16inch')
})

test('does not create details for empty recognition component arrays', async () => {
  const pool = {
    query: async () => ({ rows: [] }),
  } as never

  const details = await resolveRecognitionDetails(pool, JSON.stringify({
    链条明细: [],
    配件明细: [],
    石头明细: ['ST-08413,1pcs'],
  }), '不锈钢')

  assert.equal(details.some((detail) => detail.key === '链条明细'), false)
  assert.equal(details.some((detail) => detail.key === '配件明细'), false)
  assert.equal(details.some((detail) => detail.key === '石头明细'), true)
})

test('keeps chain recognition details regardless of style and material', async () => {
  const pool = {
    query: async () => ({ rows: [] }),
  } as never
  const details = await resolveRecognitionDetails(pool, JSON.stringify({
    链条明细: ['LT-S925-0001,16inch'],
    石头明细: ['ST-08413,1pcs'],
  }), '不锈钢', '戒指')

  assert.deepEqual(details.map((detail) => detail.key), ['链条明细', '石头明细'])
})

test('only stone-chain styles allow stone-chain labor details', async () => {
  const pool = { query: async () => ({ rows: [] }) } as unknown as Pick<Pool, 'query'>
  const raw = JSON.stringify({ 石位链工费: ['SC-001'], 石头明细: ['ST-001,1pcs'] })
  const regularStyle = await resolveRecognitionDetails(pool, raw, 'S925', '套链（链条+吊坠）')
  const stoneChainStyle = await resolveRecognitionDetails(pool, raw, 'S925', '石位链-手链')
  assert.deepEqual(regularStyle.map((detail) => detail.key), ['石头明细'])
  assert.deepEqual(stoneChainStyle.map((detail) => detail.key), ['石位链工费', '石头明细'])
})

test('uses 工费(CNY) as the stone-chain labor unit price', async () => {
  const pool = {
    query: async () => ({
      rows: [{
        business_id: 'SWLGF-0002',
        payload: { fields: { 石位链工费ID: 'SWLGF-0002', '工费(CNY)': 30.45, 石头材质: ['锆石'] } },
      }],
    }),
  } as unknown as Pick<Pool, 'query'>
  const rows = await resolveInitialPricingRows(pool, JSON.stringify({ 石位链工费: ['SWLGF-0002'] }), 'S925', '石位链-手链')
  assert.equal(rows[0]?.groupKey, '石位链工费')
  assert.equal(rows[0]?.unitPrice, '30.45')
})

test('maps stainless steel and alloy chain references to S925', async () => {
  const queriedSql: string[] = []
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      queriedSql.push(sql)
      assert.deepEqual(params[2], ['S925'])
      return { rows: [] }
    },
  } as never

  await resolveRecognitionDetails(pool, JSON.stringify({ 链条明细: ['LT-S925-0001,16inch'] }), '不锈钢')
  await resolveRecognitionDetails(pool, JSON.stringify({ 链条明细: ['LT-S925-0001,16inch'] }), '合金')

  assert.equal(queriedSql.length, 2)
  assert.equal(queriedSql.every((sql) => /金属材质/.test(sql)), true)
})

test('keeps quantities separate for multiple stones and setting fees', async () => {
  const queriedIds: string[] = []
  const pool = {
    query: async (_sql: string, params: unknown[]) => {
      if (Array.isArray(params[1])) queriedIds.push(...params[1])
      return { rows: [] }
    },
  } as never

  const details = await resolveRecognitionDetails(pool, JSON.stringify({
    石头明细: ['ST-01421,1pcs', 'ST-01422,2pcs'],
    镶工费: ['XGF-0993,1pcs', 'XGF-0994,2pcs'],
  }))

  assert.deepEqual(queriedIds, ['ST-01421', 'ST-01422', 'XGF-0993', 'XGF-0994'])
  assert.deepEqual(details.map(({ key, label, value, itemIndex, itemCount }) => ({ key, label, value, itemIndex, itemCount })), [
    { key: '石头明细', label: '石头明细', value: '本地参考资料未同步；识别补充：1pcs', itemIndex: 0, itemCount: 2 },
    { key: '石头明细', label: '石头明细', value: '本地参考资料未同步；识别补充：2pcs', itemIndex: 1, itemCount: 2 },
    { key: '镶工费', label: '镶工费', value: '本地参考资料未同步；识别补充：1pcs', itemIndex: 0, itemCount: 2 },
    { key: '镶工费', label: '镶工费', value: '本地参考资料未同步；识别补充：2pcs', itemIndex: 1, itemCount: 2 },
  ])
})

test('resolves the selected local reference rows for a recognition component', async () => {
  const pool = {
    query: async () => ({
      rows: [{
        business_id: 'LT-001',
        payload: { fields: { 链条ID: 'LT-001', 链条名称: '车花子母链', 链条规格: '1.2', 单位: 'm', 实物图片: [{ file_token: 'img-chain-1', name: 'chain.png' }] } },
      }],
    }),
  } as never

  const table = await resolveRecognitionReferenceTable(pool, JSON.stringify({ 链条明细: ['LT-001,16inch', 'LT-002,2inch'] }), '链条明细')
  assert.deepEqual(table, {
    category: '链条表',
    records: [{
      businessId: 'LT-001',
      fields: [
        { label: '链条名称', value: '车花子母链' },
        { label: '链条规格', value: '1.2mm' },
        { label: '单位', value: 'm' },
        { label: '实物图片', value: 'chain.png' },
      ],
      images: [{ label: '实物图片', name: 'chain.png', url: '/api/reference-records/%E9%93%BE%E6%9D%A1%E8%A1%A8/LT-001/images/img-chain-1' }],
    }],
    missingIds: ['LT-002'],
  })
})

test('normalizes reference specification fields that include units', async () => {
  let accessoryQuery = false
  const pool = {
    query: async () => ({ rows: [{ business_id: accessoryQuery ? 'PJ-REAL' : 'LT-REAL', payload: { fields: accessoryQuery ? { 配件SKU: ['龙虾扣'], '配件规格(mm)': '7' } : { 链条名称: ['车花子母链'], '链条规格(mm)': '2.5' } } }] }),
  } as never
  const table = await resolveRecognitionReferenceTable(pool, JSON.stringify({ 链条明细: ['LT-REAL'] }), '链条明细')
  assert.deepEqual(table?.records[0]?.fields.slice(0, 2), [
    { label: '链条名称', value: '车花子母链' },
    { label: '链条规格', value: '2.5mm' },
  ])
  accessoryQuery = true
  const accessory = await resolveRecognitionReferenceTable(pool, JSON.stringify({ 配件明细: ['PJ-REAL'] }), '配件明细')
  assert.equal(accessory?.records[0]?.fields.find((field) => field.label === '配件规格')?.value, '7mm')
})

test('adds millimeter units to stone specifications', async () => {
  const pool = {
    query: async () => ({ rows: [{ business_id: 'ST-REAL', payload: { fields: { 石头材质: '锆石', 石头形状: '圆形', 石头规格: '1.0' } } }] }),
  } as never
  const table = await resolveRecognitionReferenceTable(pool, JSON.stringify({ 石头明细: ['ST-REAL'] }), '石头明细')
  assert.equal(table?.records[0]?.fields.find((field) => field.label === '石头规格')?.value, '1.0mm')
})

test('lists 上架款K金素链 even when the quote style has no matching detail group', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('count(*)')) {
        assert.equal(params[0], '上架款K金素链')
        return { rows: [{ total: 1 }] }
      }
      if (sql.includes('jsonb_each') || sql.includes('SELECT DISTINCT field.field_key')) return { rows: [] }
      assert.equal(params[0], '上架款K金素链')
      return { rows: [{ business_id: 'KGSL-0001', payload: { fields: { SKU: 'FC01-G-0.7-16', 材质: ['14K'] } } }] }
    },
  } as never

  const table = await listReferenceTable(pool, '上架款K金素链', 1, 30, 'S925', null, '耳钉')
  assert.equal(table?.category, '上架款K金素链')
  assert.equal(table?.total, 1)
  assert.equal(table?.records[0]?.businessId, 'KGSL-0001')
  assert.equal(table?.records[0]?.fields.some((field) => field.label === 'SKU' && field.value === 'FC01-G-0.7-16'), true)
})

test('lists the complete reference table with bounded pagination', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('count(*)')) return { rows: [{ total: 12 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      assert.deepEqual(params, ['链条表', 10, 10])
      return { rows: [{ business_id: 'LT-011', payload: { fields: { 链条名称: '软金龙' } } }] }
    },
  } as never

  const table = await listReferenceTable(pool, '链条明细', 2, 10)
  assert.equal(table?.category, '链条表')
  assert.equal(table?.page, 2)
  assert.equal(table?.total, 12)
  assert.equal(table?.records[0]?.fields[0]?.value, '软金龙')
})

test('returns select options for reference fields stored as single-select arrays', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      const catalog = emptyStoneCatalog(params)
      if (catalog) return catalog
      if (sql.includes('count(*)')) return { rows: [{ total: 2 }] }
      if (sql.includes('SELECT DISTINCT field.field_key')) {
        assert.deepEqual(params, ['石头表', ['石头材质', '石头形状', '规格', '石头规格']])
        return { rows: [{ field_key: '石头材质' }, { field_key: '石头形状' }] }
      }
      if (sql.includes('jsonb_each')) {
        assert.equal(params[0], '石头表')
        const fieldKeys = params[1] as string[]
        return { rows: [{ options: fieldKeys.includes('石头材质') ? ['天然钻', '锆石'] : ['圆形'] }] }
      }
      assert.deepEqual(params, ['石头表', 10, 0])
      return { rows: [{
        business_id: 'ST-001',
        payload: { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'], 规格: '1.5', '单价(CNY)': 0.05, 图片: [{ type: 'image', file_token: 'tok', name: 'stone.png' }] } },
      }] }
    },
  } as never

  const table = await listReferenceTable(pool, '石头明细', 1, 10)
  assert.deepEqual(table?.filterFields, [
    { label: '石头材质', type: 'select', options: ['天然钻', '锆石'] },
    { label: '石头形状', type: 'select', options: ['圆形'] },
    { label: '石头规格', type: 'text', options: [] },
    { label: '单价(CNY)', type: 'number', options: [] },
    { label: '图片', type: 'image', options: [] },
  ])
})

test('stone picker overlays catalog images when the row has no custom images', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      if (params?.[0] === '石头材质形状表') {
        return {
          rows: [{
            business_id: 'XZ-0001',
            payload: { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'], 图片: [{ asset_id: 'generic-1', name: 'round.png' }] } },
          }],
        }
      }
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each') || sql.includes('SELECT DISTINCT')) return { rows: [] }
      return {
        rows: [{
          business_id: 'ST-001',
          payload: { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'], 图片: [] } },
        }],
      }
    },
  } as never
  const table = await listReferenceTable(pool, '石头明细', 1, 10)
  assert.equal(
    table?.records[0]?.images[0]?.url,
    '/api/reference-records/%E7%9F%B3%E5%A4%B4%E6%9D%90%E8%B4%A8%E5%BD%A2%E7%8A%B6%E8%A1%A8/XZ-0001/images/generic-1',
  )
})

test('supports Excel-style column filters and sorting for reference tables', async () => {
  const sqlCalls: string[] = []
  const pool = {
    query: async (sql: string) => {
      sqlCalls.push(sql)
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{ business_id: 'ST-001', payload: { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'] } } }] }
    },
  } as never

  const table = await listReferenceTable(
    pool,
    '石头明细',
    1,
    10,
    null,
    null,
    null,
    undefined,
    undefined,
    undefined,
    [
      { field: '石头材质', values: ['锆石'] },
      { field: '规格', values: [], empty: 'not_empty' },
      { field: '单价(CNY)', values: [], empty: 'empty' },
    ],
    '石头形状',
    'desc',
  )
  assert.equal(table?.total, 1)
  const pageSql = sqlCalls.find((sql) => sql.includes('ORDER BY')) ?? ''
  assert.match(pageSql, /ILIKE ANY/)
  assert.match(pageSql, /BTRIM/)
  assert.match(pageSql, /NOT EXISTS/)
  assert.match(pageSql, /石头形状/)
  assert.match(pageSql, /DESC NULLS LAST/)
})

test('matches specification column filters without a display mm suffix', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{ business_id: 'ST-001', payload: { fields: { 规格: '8*10' } } }] }
    },
  } as never

  const table = await listReferenceTable(
    pool,
    '石头明细',
    1,
    10,
    null,
    null,
    null,
    undefined,
    undefined,
    undefined,
    [{ field: '规格', values: ['8*10mm'] }],
  )
  assert.equal(table?.total, 1)
  const page = calls.find((call) => call.sql.includes('ORDER BY'))
  assert.ok(page?.params.some((value) => Array.isArray(value) && value.includes('%8*10%')))
  assert.equal(page?.params.some((value) => Array.isArray(value) && value.includes('%8*10mm%')), false)
})

test('maps 倒模电镀费 规格 filters to 规格(mm&g)', async () => {
  assert.deepEqual(referenceFilterKeys('倒模电镀费', 'S925', '规格'), ['规格(mm&g)', '规格', '规格(mm)', '倒模规格'])
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{ business_id: 'DMDDF-0001', payload: { fields: { '规格(mm&g)': '尺寸5-9mm0.5-0.8g', 电镀要求: '厚银+白金' } } }] }
    },
  } as never
  const table = await listReferenceTable(
    pool,
    '倒模电镀费',
    1,
    10,
    null,
    null,
    null,
    undefined,
    undefined,
    undefined,
    [{ field: '规格', values: ['尺寸5-9mm0.5-0.8g'] }],
  )
  assert.equal(table?.total, 1)
  const page = calls.find((call) => call.sql.includes('ORDER BY'))
  assert.ok(page?.params.some((value) => Array.isArray(value) && value.includes('规格(mm&g)')))
})

test('maps 执抛费 规格 filters to 规格(mm&g)', async () => {
  assert.deepEqual(referenceFilterKeys('执抛费', 'S925', '规格'), ['规格(mm&g)', '规格', '规格(mm)', '执抛规格'])
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{ business_id: 'ZPF-0001', payload: { fields: { '规格(mm&g)': '宽度5-8mm0.8-1.2g', 品质要求: '普通品质' } } }] }
    },
  } as never
  const table = await listReferenceTable(
    pool,
    '执抛费',
    1,
    10,
    null,
    null,
    null,
    undefined,
    undefined,
    undefined,
    [{ field: '规格', values: ['宽度5-8mm0.8-1.2g'] }],
  )
  assert.equal(table?.total, 1)
  const page = calls.find((call) => call.sql.includes('ORDER BY'))
  assert.ok(page?.params.some((value) => Array.isArray(value) && value.includes('规格(mm&g)')))
})

test('maps 镶工费 石头规格 filters to 石头规格(mm)', async () => {
  assert.deepEqual(referenceFilterKeys('镶工费', 'S925', '石头规格'), ['石头规格(mm)', '石头规格', '规格', '石头尺寸'])
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{ business_id: 'XGF-0063', payload: { fields: { '石头规格(mm)': '3*5', 镶石方式: '蜡镶' } } }] }
    },
  } as never
  const table = await listReferenceTable(
    pool,
    '镶工费',
    1,
    10,
    null,
    null,
    null,
    undefined,
    undefined,
    undefined,
    [{ field: '石头规格', values: ['1.5mm'] }],
  )
  assert.equal(table?.total, 1)
  const page = calls.find((call) => call.sql.includes('ORDER BY'))
  assert.ok(page?.params.some((value) => Array.isArray(value) && value.includes('石头规格(mm)')))
  assert.ok(page?.params.some((value) => Array.isArray(value) && value.includes('%1.5%')))
  assert.equal(page?.params.some((value) => Array.isArray(value) && value.includes('%1.5mm%')), false)
})

test('maps 石位链工费 石头尺寸 filters to 石头尺寸(mm)', async () => {
  assert.deepEqual(referenceFilterKeys('石位链工费', 'S925', '石头尺寸'), ['石头尺寸(mm)', '石头尺寸', '石头规格', '规格'])
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{ business_id: 'SWLGF-0009', payload: { fields: { '石头尺寸(mm)': '2', 石头材质: '锆石' } } }] }
    },
  } as never
  const table = await listReferenceTable(
    pool,
    '石位链工费',
    1,
    10,
    null,
    null,
    null,
    undefined,
    undefined,
    undefined,
    [{ field: '石头尺寸', values: ['2'] }],
  )
  assert.equal(table?.total, 1)
  const page = calls.find((call) => call.sql.includes('ORDER BY'))
  assert.ok(page?.params.some((value) => Array.isArray(value) && value.includes('石头尺寸(mm)')))
  assert.ok(page?.params.some((value) => Array.isArray(value) && value.includes('%2%')))
})

test('maps remaining unit-suffixed specification filters to stored keys', async () => {
  assert.deepEqual(referenceFilterKeys('配件明细', 'S925', '配件规格'), ['配件规格(mm)', '配件规格'])
  assert.deepEqual(referenceFilterKeys('链条电镀费', 'S925', '链条规格'), ['链条规格(mm)', '链条规格'])
  assert.deepEqual(referenceFilterKeys('胚底费', '18K', '规格'), ['规格(g)', '规格', '胚底规格'])
  assert.deepEqual(referenceFilterKeys('版费', 'S925', '规格'), ['规格(g&pcs)', '规格', '版费规格'])
  assert.deepEqual(referenceFilterKeys('链条明细', null, '链条规格'), ['链条规格(mm)', '链条规格'])

  const cases = [
    { key: '配件明细', field: '配件规格', stored: '配件规格(mm)', value: '7.5*4.5*2.4', id: 'PJ-10K-0524' },
    { key: '链条电镀费', field: '链条规格', stored: '链条规格(mm)', value: '4.5*12*0.6', id: 'LTDDF-0001' },
    { key: '胚底费', field: '规格', stored: '规格(g)', value: '重量0.3-0.4', id: 'PDF-0001' },
    { key: '版费', field: '规格', stored: '规格(g&pcs)', value: '倒模重量0(含)-4(含)石头数量0(含)-30不含', id: 'BF-0001' },
  ] as const
  for (const item of cases) {
    const calls: Array<{ sql: string; params: unknown[] }> = []
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params })
        if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
        if (sql.includes('jsonb_each')) return { rows: [] }
        return { rows: [{ business_id: item.id, payload: { fields: { [item.stored]: item.value } } }] }
      },
    } as never
    const table = await listReferenceTable(
      pool,
      item.key,
      1,
      10,
      null,
      null,
      null,
      undefined,
      undefined,
      undefined,
      [{ field: item.field, values: [item.value] }],
    )
    assert.equal(table?.total, 1, item.key)
    const page = calls.find((call) => call.sql.includes('ORDER BY'))
    assert.ok(page?.params.some((value) => Array.isArray(value) && value.includes(item.stored)), item.key)
  }
})

test('applies numeric comparison and image emptiness filters for reference columns', async () => {
  const sqlCalls: string[] = []
  const pool = {
    query: async (sql: string) => {
      sqlCalls.push(sql)
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{ business_id: 'ST-001', payload: { fields: { '单价(CNY)': 0.08, 图片: [{ type: 'image', file_token: 'tok' }] } } }] }
    },
  } as never

  const table = await listReferenceTable(
    pool,
    '石头明细',
    1,
    10,
    null,
    null,
    null,
    undefined,
    undefined,
    undefined,
    [
      { field: '单价(CNY)', values: ['0.05'], operator: 'greaterThan' },
      { field: '图片', values: [], empty: 'not_empty' },
    ],
  )
  assert.equal(table?.total, 1)
  const pageSql = sqlCalls.find((sql) => sql.includes('ORDER BY')) ?? ''
  assert.match(pageSql, /::numeric/)
  assert.match(pageSql, />/)
  assert.match(pageSql, /regexp_replace/)
  assert.match(pageSql, /EXISTS/)
  assert.doesNotMatch(pageSql, /ILIKE ANY/)
})

test('cascades column-filter candidates from complete reference data instead of the current page', async () => {
  const candidateCalls: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('SELECT DISTINCT field.field_key')) return { rows: [{ field_key: '石头材质' }, { field_key: '石头形状' }] }
      if (sql.includes('array_agg(DISTINCT option.value')) {
        candidateCalls.push({ sql, params })
        return { rows: [{ options: (params[1] as string[]).includes('石头材质') ? ['天然钻', '锆石'] : ['圆形'] }] }
      }
      return { rows: [{ business_id: 'ST-001', payload: { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'], 规格: '1.5' } } }] }
    },
  } as never

  const table = await listReferenceTable(
    pool,
    '石头明细',
    1,
    10,
    null,
    null,
    null,
    undefined,
    undefined,
    undefined,
    [{ field: '石头材质', values: ['锆石'] }],
  )

  assert.deepEqual(table?.filterFields.find((field) => field.label === '石头形状'), { label: '石头形状', type: 'select', options: ['圆形'] })
  const shapeCandidates = candidateCalls.find((call) => (call.params[1] as string[]).includes('石头形状'))
  assert.deepEqual(shapeCandidates?.params, ['石头表', ['石头形状'], ['石头材质'], ['%锆石%']])
  assert.match(shapeCandidates?.sql ?? '', /ILIKE ANY/)
})

test('keeps the reference table columns when applied column filters return no records', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('count(*)')) return { rows: [{ total: 0 }] }
      if (sql.includes('LIMIT 50')) return { rows: [{ business_id: 'ST-001', payload: { fields: { 石头材质: ['锆石'], 石头形状: ['圆形'] } } }] }
      if (sql.includes('SELECT DISTINCT field.field_key')) return { rows: [{ field_key: '石头材质' }, { field_key: '石头形状' }] }
      if (sql.includes('array_agg(DISTINCT option.value')) return { rows: [{ options: ['锆石'] }] }
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '石头明细', 1, 10, null, null, null, undefined, undefined, undefined, [{ field: '石头材质', values: ['不存在'] }])

  assert.equal(table?.total, 0)
  assert.ok(table?.columns.includes('石头材质'))
  assert.ok(table?.columns.includes('石头形状'))
})

test('lists pearl fee references from the 珍珠费表 category', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('count(*)')) {
        assert.deepEqual(params, ['珍珠费表'])
        return { rows: [{ total: 1 }] }
      }
      if (sql.includes('jsonb_each')) return { rows: [] }
      assert.deepEqual(params, ['珍珠费表', 10, 0])
      return { rows: [{ business_id: 'ZZF-001', payload: { fields: { 新库存SKU: 'P-001', 商品名: '淡水珍珠', 单价: 160, 每颗单价: 5.25714285714286, 每厘米单价: 5.11111111111111 } } }] }
    },
  } as never

  const table = await listReferenceTable(pool, '珍珠费', 1, 10)
  assert.equal(table?.category, '珍珠费表')
  assert.equal(table?.records[0]?.fields[0]?.label, '新库存SKU')
  assert.deepEqual(table?.records[0]?.fields.map((field) => [field.label, field.value]), [
    ['新库存SKU', 'P-001'],
    ['商品名', '淡水珍珠'],
    ['每颗单价', '5.26'],
    ['每厘米单价', '5.11'],
    ['整条单价', '160'],
  ])
})

test('restricts the chain reference table page to the mapped quote material', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('count(*)')) {
        assert.match(sql, /金属材质/)
        assert.deepEqual(params, ['链条表', ['S925']])
        return { rows: [{ total: 735 }] }
      }
      assert.match(sql, /金属材质/)
      assert.deepEqual(params, ['链条表', ['S925'], 10, 0])
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '链条明细', 1, 10, '银')
  assert.equal(table?.total, 735)
})

test('restricts accessory reference table pages to the mapped quote material', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.match(sql, /金属材质/)
      if (sql.includes('count(*)')) {
        assert.deepEqual(params, ['配件表', ['S925']])
        return { rows: [{ total: 4 }] }
      }
      assert.deepEqual(params, ['配件表', ['S925'], 10, 0])
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '配件明细', 1, 10, 'S925')
  assert.equal(table?.total, 4)
})

test('keeps the accessory 图片 column when the current page has no photos', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{
        business_id: 'PJ-铜-0490',
        payload: { fields: { 单位: 'PCS', 配件SKU: '弹簧扣', 金属材质: '铜', '配件规格(mm)': '8', 图片: null } },
      }] }
    },
  } as never

  const table = await listReferenceTable(pool, '配件明细', 1, 10, '铜')
  assert.equal(table?.columns.at(-1), '图片')
  assert.ok(table?.columns.includes('配件SKU'))
  assert.deepEqual(table?.records[0]?.images, [])
  assert.equal(table?.filterFields.find((field) => field.label === '图片')?.type, 'image')
})

test('keeps accessory 图片 last and proxies attachment thumbnails', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('count(*)')) return { rows: [{ total: 1 }] }
      if (sql.includes('jsonb_each')) return { rows: [] }
      return { rows: [{
        business_id: 'PJ-S925-0001',
        payload: { fields: {
          单位: 'PCS',
          配件SKU: '龙虾扣',
          金属材质: 'S925',
          '配件规格(mm)': '8',
          图片: [{ type: 'image', file_token: 'acc-img-1', name: 'pj.png' }],
        } },
      }] }
    },
  } as never

  const table = await listReferenceTable(pool, '配件明细', 1, 10, 'S925')
  assert.equal(table?.columns.at(-1), '图片')
  assert.ok(!table?.columns.slice(0, -1).includes('图片'))
  assert.deepEqual(table?.records[0]?.images, [{
    label: '图片',
    name: 'pj.png',
    url: '/api/reference-records/%E9%85%8D%E4%BB%B6%E8%A1%A8/PJ-S925-0001/images/acc-img-1',
  }])
})

test('filters style-specific reference tables by the quote style', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.match(sql, /款式/)
      if (sql.includes('count(*)')) {
        assert.deepEqual(params, ['版费表', '戒指'])
        return { rows: [{ total: 2 }] }
      }
      assert.deepEqual(params, ['版费表', '戒指', 10, 0])
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '版费明细', 1, 10, null, null, '戒指')
  assert.equal(table?.total, 2)
})

test('filters material and style-specific base fee reference tables together', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.match(sql, /金属材质/)
      assert.match(sql, /款式/)
      if (sql.includes('count(*)')) {
        assert.deepEqual(params, ['胚底费表', ['9K'], '戒指'])
        return { rows: [{ total: 1 }] }
      }
      assert.deepEqual(params, ['胚底费表', ['9K'], '戒指', 10, 0])
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '胚底费明细', 1, 10, '9K', null, '戒指')
  assert.equal(table?.total, 1)
})

test('searches reference rows by all space-separated keywords', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.match(sql, /ILIKE \$2/)
      assert.match(sql, /ILIKE \$3/)
      if (sql.includes('count(*)')) {
        assert.deepEqual(params, ['配件表', '%龙虾%', '%8mm%'])
        return { rows: [{ total: 1 }] }
      }
      assert.deepEqual(params, ['配件表', '%龙虾%', '%8mm%', 10, 0])
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '配件明细', 1, 10, null, '龙虾 8mm')
  assert.equal(table?.total, 1)
})

test('searches configured reference fields without matching hidden summary fields', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      const catalog = emptyStoneCatalog(params)
      if (catalog) return catalog
      assert.doesNotMatch(sql, /payload::text ILIKE/)
      assert.doesNotMatch(sql, /分类汇总/)
      assert.match(sql, /unnest\(\$2::text\[\]\)/)
      if (sql.includes('count(*)')) {
        assert.deepEqual(params, ['石头表', ['石头材质', '石头形状', '规格', '石头规格', '石头等级', '等级', '颜色', '石头颜色', '单价(CNY)', '单价', '石头重量(ct)', '石头重量', '重量', '损耗'], '%1.6%'])
        return { rows: [{ total: 1 }] }
      }
      assert.equal(params.at(-2), 10)
      assert.equal(params.at(-1), 0)
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '石头明细', 1, 10, null, '1.6')
  assert.equal(table?.total, 1)
})

test('does not search hidden summary fields for dynamically displayed reference tables', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.doesNotMatch(sql, /payload::text ILIKE/)
      assert.match(sql, /jsonb_each/)
      assert.match(sql, /'汇总', '分类汇总'/)
      if (sql.includes('count(*)')) {
        assert.deepEqual(params, ['倒模电镀费表', '%1.6%'])
        return { rows: [{ total: 1 }] }
      }
      assert.deepEqual(params, ['倒模电镀费表', '%1.6%', 10, 0])
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '倒模电镀费', 1, 10, null, '1.6')
  assert.equal(table?.total, 1)
})

test('filters reference rows by the selected display field', async () => {
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.match(sql, /unnest\(\$2::text\[\]\)/)
      assert.match(sql, /ILIKE \$3/)
      if (sql.includes('count(*)')) {
        assert.deepEqual(params, ['链条表', ['链条名称'], '%软金%'])
        return { rows: [{ total: 1 }] }
      }
      assert.deepEqual(params, ['链条表', ['链条名称'], '%软金%', 10, 0])
      return { rows: [] }
    },
  } as never

  const table = await listReferenceTable(pool, '链条明细', 1, 10, null, null, null, '链条名称', '软金')
  assert.equal(table?.total, 1)
})
