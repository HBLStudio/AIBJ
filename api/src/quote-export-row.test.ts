import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildQuoteExportRow,
  formatVersionFee,
} from './quote-export-row.js'
import type { QuoteDetailRow } from './quote-detail-rows.js'

const QUOTER_REMARK = '倒模重量待打样确认\n请确认镶石位置'

test('exported weight uses current product fields instead of older calculation and recognition weights', () => {
  for (const current of ['23.5', '0', '']) {
    const row = buildQuoteExportRow({
      payload: { fields: { 材质: '18K', 款式: '耳夹', 倒模重量: current, 识别结果: '{"倒模重量":"20"}' } },
      calculationInputs: { inputs: { fields: { 材质: '18K', 款式: '耳夹', 倒模重量: '20', 半成品重量: '1' }, rows: [] }, breakdown: {}, result: 100 },
      calculationResult: '100',
    })
    assert.ok(row.quoteDetails.includes(`预估金重：${Number(current || 0) + 1}g`), row.quoteDetails)
    assert.match(row.quoteDetails, /采购成本：100/)
  }
})

function detailRow(overrides: Partial<QuoteDetailRow> & Pick<QuoteDetailRow, 'groupKey'>): QuoteDetailRow {
  return {
    id: overrides.id ?? 'row-1',
    groupKey: overrides.groupKey,
    sourceType: overrides.sourceType ?? 'custom',
    auxiliaryInfo: overrides.auxiliaryInfo ?? '',
    unitPrice: overrides.unitPrice ?? '9.9',
    quantity: overrides.quantity ?? '2',
    subtotal: overrides.subtotal ?? '19.8',
    note: overrides.note ?? '仅报价员可见的行内说明',
    fieldValues: overrides.fieldValues,
    referenceSnapshot: overrides.referenceSnapshot,
  }
}

test('export row writes product description into production requirements and silver quote details', () => {
  const row = buildQuoteExportRow({
    createdAt: '2026-07-08T01:00:00.000Z',
    approvedAt: '2026-07-11T01:00:00.000Z',
    status: 'quote_review',
    salespersonName: '林智霖',
    quoterName: '蔡奇妹',
    payload: {
      fields: {
        款式: '套链（链条+吊坠）',
        材质: 'S925',
        银价: '14.5',
        倒模重量: '1',
        半成品重量: '1.21',
        报价数量: '30件',
        产品描述: '吊坠需要加保护膜',
        SKU: 'GZR-1',
        报价员备注: QUOTER_REMARK,
        识别结果: JSON.stringify({ 规格: '9*10mm', 品质要求: '普通品质' }),
      },
    },
    calculationResult: '45.68',
    calculationInputs: { inputs: { fields: { 版费: '20' }, rows: [] }, result: 45.68, breakdown: { 版费: 20 } },
    detailRows: [
      detailRow({
        groupKey: '石头明细',
        fieldValues: { 石头材质: '锆石', 石头规格: '4mm', 石头数量: '2颗', 石头成本: '9.9' },
      }),
      detailRow({
        groupKey: '其他费',
        fieldValues: { 其他费用类型: '串珠费' },
        note: '仅报价员可见的行内说明',
      }),
    ],
  })

  assert.equal(row.salesperson, '林智霖')
  assert.equal(row.inquiryDate, '2026/07/08')
  assert.equal(row.quantity, '30件')
  assert.equal(row.sku, 'GZR-1')
  assert.equal(row.orderType, '')
  assert.equal(row.status, '报价审核')
  assert.equal(row.productionRequirements, '吊坠需要加保护膜')
  assert.doesNotMatch(row.productionRequirements, /款式/)
  assert.doesNotMatch(row.productionRequirements, /石头明细/)
  assert.doesNotMatch(row.productionRequirements, /其他费明细/)
  assert.doesNotMatch(row.productionRequirements, /SKU/)
  assert.doesNotMatch(row.productionRequirements, /石头成本/)
  assert.doesNotMatch(row.productionRequirements, /仅报价员可见的行内说明/)
  assert.equal(row.quoteDetails, [
    '银价：14.5',
    '预估银重：2.21g',
    '采购成本：45.68',
    '版费：20元不含样',
    '报价人：蔡奇妹',
    '报价日期：2026/07/11',
    `报价员备注：${QUOTER_REMARK}`,
  ].join('\n'))
})

test('export quantity prefers stored 报价数量 and otherwise uses recognition, not 产品描述', () => {
  const stored = buildQuoteExportRow({
    payload: {
      fields: {
        报价数量: '30件',
        产品描述: '数量：100对',
        识别结果: JSON.stringify({ 报价数量: '100' }),
      },
    },
  })
  const recognized = buildQuoteExportRow({
    payload: {
      fields: {
        产品描述: '数量：50对',
        识别结果: JSON.stringify({ 报价数量: '100对' }),
      },
    },
  })
  const described = buildQuoteExportRow({
    payload: {
      fields: { 产品描述: '数量：100对' },
    },
  })
  assert.equal(stored.quantity, '30件')
  assert.equal(recognized.quantity, '100')
  assert.equal(described.quantity, '')
})

test('gold and other materials follow production-order quote detail lines', () => {
  const gold = buildQuoteExportRow({
    payload: { fields: { 材质: '18K', 足金金价: '500', 倒模重量: '1' } },
  })
  assert.match(gold.quoteDetails, /金价：500\n预估金重：1g/)
  assert.doesNotMatch(gold.quoteDetails, /银价|预估银重/)
  const copper = buildQuoteExportRow({ payload: { fields: { 材质: '铜' } } })
  assert.doesNotMatch(copper.quoteDetails, /银价|金价|预估银重|预估金重/)
  assert.match(copper.quoteDetails, /采购成本：-/)
})

test('silver plain-chain export excludes stale casting weight', () => {
  for (const style of ['素链-项链', '素链-手链']) {
    const row = buildQuoteExportRow({ payload: { fields: { 材质: 'S925', 款式: style, 银价: '13', 半成品重量: '26', 识别结果: JSON.stringify({ 倒模重量: '26' }) } } })
    assert.match(row.quoteDetails, /预估银重：26g/)
    assert.doesNotMatch(row.quoteDetails, /预估银重：52g/)
  }
})

test('catalog gold plain-chain export weight uses 倒模重量 only', () => {
  const row = buildQuoteExportRow({
    payload: {
      fields: {
        材质: '14K',
        款式: '素链-项链',
        足金金价: '961.5',
        倒模重量: '0.62',
        半成品重量: '0.67',
        跳过确认工费: true,
        上架款K金素链: {
          businessId: 'KGSL-0087',
          sku: 'GC02-G-1.0-18',
          确认工费: 27,
          电镀费: 0,
          预估金重: 0.62,
          损耗: 1.0085,
          '补口费/克': 5.4,
        },
      },
    },
    calculationInputs: {
      inputs: {
        material: '14K',
        fields: { 材质: '14K', 款式: '素链-项链', 倒模重量: '0.62', 半成品重量: '' },
        rows: [
          { groupKey: '链条明细', fieldValues: { unit: 'inch', length: '18', unitWeight: '0.029' } },
        ],
      },
    },
  })
  assert.match(row.quoteDetails, /预估金重：0.62g/)
  assert.doesNotMatch(row.quoteDetails, /预估金重：1\.29g/)
})

test('quoter note falls back from payload to latest comment', () => {
  const fromPayload = buildQuoteExportRow({
    payload: { fields: { 材质: 'S925', 报价员备注: 'payload note' } },
    quoterNote: 'comment note',
  })
  assert.match(fromPayload.quoteDetails, /报价员备注：payload note/)
  const fromComment = buildQuoteExportRow({
    payload: { fields: { 材质: 'S925' } },
    quoterNote: 'comment note',
  })
  assert.match(fromComment.quoteDetails, /报价员备注：comment note/)
})

test('production requirements use only 产品描述 and stay empty without it', () => {
  const described = buildQuoteExportRow({
    payload: {
      fields: {
        款式: '吊坠',
        材质: 'S925',
        产品描述: '款式：手链 材质：925银 电镀: 0.03微咪白金',
        其他备注: '不要写进生产要求',
      },
    },
    detailRows: [
      detailRow({
        groupKey: '石头明细',
        fieldValues: { 石头材质: '锆石', 石头规格: '4mm' },
        referenceSnapshot: { sourceVersion: 1, fields: { 石头材质: '锆石', 单价: '9.9' } },
      }),
    ],
  })
  assert.equal(described.productionRequirements, '款式：手链 材质：925银 电镀: 0.03微咪白金')
  assert.doesNotMatch(described.productionRequirements, /石头明细|锆石|不要写进生产要求/)
  const empty = buildQuoteExportRow({
    payload: { fields: { 款式: '吊坠', 材质: 'S925' } },
    detailRows: [detailRow({ groupKey: '链条明细', fieldValues: { 链条名称: '闪O链' } })],
  })
  assert.equal(empty.productionRequirements, '')
})

test('version fee keeps the legacy 不含样 suffix', () => {
  assert.equal(formatVersionFee('250'), '250元不含样')
  assert.equal(formatVersionFee('250元'), '250元不含样')
  assert.equal(formatVersionFee('250元不含样'), '250元不含样')
  assert.equal(formatVersionFee('-'), '-')
  assert.equal(formatVersionFee('BF-0008'), '-')
  assert.equal(formatVersionFee('BF-0008元不含样'), '-')
})

test('version fee uses calculated amount instead of recognition plate-fee id', () => {
  const row = buildQuoteExportRow({
    payload: {
      fields: {
        材质: 'S925',
        银价: '15.5',
        识别结果: JSON.stringify({ 版费: 'BF-0008' }),
      },
    },
    calculationResult: '131.46',
    calculationInputs: {
      inputs: {
        fields: { 版费: 'BF-0008' },
        rows: [{ groupKey: '版费', unitPrice: '250', quantity: '1', subtotal: '250' }],
      },
      result: 131.46,
      breakdown: { 版费: 250 },
    },
  })
  assert.match(row.quoteDetails, /版费：250元不含样/)
  assert.doesNotMatch(row.quoteDetails, /BF-0008/)
})

test('version fee stays blank when only a plate-fee id is available', () => {
  const row = buildQuoteExportRow({
    payload: {
      fields: {
        材质: 'S925',
        版费: 'BF-0008',
        识别结果: JSON.stringify({ 版费: ['BF-0008'] }),
      },
    },
  })
  assert.match(row.quoteDetails, /版费：-/)
  assert.doesNotMatch(row.quoteDetails, /BF-0008/)
})
