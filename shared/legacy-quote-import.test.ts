import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LEGACY_QUOTE_IMPORT_CUSTOMER,
  extractLegacyMaterialStyle,
  formatLegacyQuoteDetailsComment,
  legacyCreatedDateFilter,
  legacyDetailRowsFromRecognition,
  legacyQuotePayloadFields,
  mapLegacyQuoteRecord,
  matchLegacySalesperson,
  normalizeLegacyImportMaterial,
  normalizeLegacyRecognition,
  parseLegacyCreatedDate,
  planLegacyQuoteImport,
  recordsFromLegacyBaseList,
  sanitizeLegacyQuoteDetails,
  styleFromRecognitionParams,
  type LegacyLocalUser,
} from './legacy-quote-import.js'

const lvxiaodan: LegacyLocalUser = {
  id: 'user-lv',
  name: '吕小丹',
  unionId: 'on_lv',
  isActive: true,
  defaultQuoterUnionId: 'on_meng',
  defaultQuoterName: '蒙玉清',
}

const tianying: LegacyLocalUser = {
  id: 'user-tian',
  name: '田颖',
  unionId: 'on_tian',
  isActive: true,
  defaultQuoterUnionId: 'on_li',
  defaultQuoterName: '黎有妹',
}

test('parses compact and dashed created dates into ExactDate filters', () => {
  assert.equal(parseLegacyCreatedDate('20260909'), '2026-09-09')
  assert.equal(parseLegacyCreatedDate('2026/9/9'), '2026-09-09')
  assert.deepEqual(legacyCreatedDateFilter('20260909'), {
    logic: 'and',
    conditions: [['创建日期', '==', 'ExactDate(2026-09-09)']],
  })
  assert.throws(() => parseLegacyCreatedDate('2026年9月9日'), /legacy_created_date_invalid/)
})

test('matches unique active salesperson names and requires a default quoter', () => {
  const users: LegacyLocalUser[] = [
    lvxiaodan,
    { ...lvxiaodan, id: 'user-lv-old', unionId: 'on_lv_old', isActive: false },
    { ...tianying, defaultQuoterUnionId: null, defaultQuoterName: null },
  ]
  assert.equal(matchLegacySalesperson('吕小丹', users).status, 'ok')
  assert.equal(matchLegacySalesperson('田颖', users).status, 'missing_default_quoter')
  assert.equal(matchLegacySalesperson('不存在', users).status, 'missing_salesperson')
})

test('normalizes old recognition keys and copies detail groups as custom rows', () => {
  const recognition = {
    主规格: '4.5mm',
    品质: 'A',
    预估银重: '1.2',
    件数: 2,
    链条明细: [{ 链长: '18', 链条名称: 'O字链' }],
    配件明细: [{ 配件名称: '龙虾扣', 配件数量: '1', 单价: '0.3' }],
    焊接费明细: [{ 焊接数量: '2', 费用: '0.5' }],
  }
  const normalized = normalizeLegacyRecognition(JSON.stringify(recognition))
  assert.equal(normalized.parsed.规格, '4.5mm')
  assert.equal(normalized.parsed.品质要求, 'A')
  assert.equal(normalized.parsed.倒模重量, '1.2')
  assert.equal(normalized.parsed.报价数量, '2')
  const rows = legacyDetailRowsFromRecognition(normalized.parsed, 'recOld1')
  assert.equal(rows.some((row) => row.groupKey === '链条明细' && row.fieldValues?.length === '18'), true)
  assert.equal(rows.some((row) => row.groupKey === '配件明细' && row.unitPrice === '0.3'), true)
  assert.equal(rows.some((row) => row.groupKey === '焊接费' && row.quantity === '2'), true)
})

test('maps an old Feishu row into local payload fields without inventing SKU', () => {
  const mapped = mapLegacyQuoteRecord('recOld1', {
    ID: '202609090043',
    业务员: [{ id: 'ou_old', name: '吕小丹' }],
    材质: [{ text: 'S925' }],
    款式: [{ text: '石位链-项链' }],
    补充描述: '',
    AI识别结果: JSON.stringify({
      主规格: '4.5mm',
      品质: 'A',
      件数: '1',
      产品参数: { 链身整体尺寸: {}, 链身主体结构: {}, 链扣部件参数: {}, 镶石款补充属性: {} },
    }),
    产品图: [{ file_token: 'box_1', name: 'a.jpg', size: 12 }],
    删除标记: [],
    创建时间: '2026-09-09T10:00:00+08:00',
  }, {
    版费: '600',
    产品参数: { 链身整体尺寸: {} },
    石头明细: [{
      石头材质: '莫桑',
      石头形状: '圆形尖底',
      石头规格: '1.5',
      石头颜色: '白色',
      石头数量: '340',
      石头成本: '63.95',
      __stonePriceMode: 'selection',
    }],
  })
  assert.equal(mapped.legacyBusinessId, '202609090043')
  assert.equal(mapped.description, '（旧系统导入）')
  assert.equal(mapped.material, 'S925')
  assert.equal(mapped.style, '石位链-项链')
  assert.equal(mapped.images.length, 1)
  const fields = legacyQuotePayloadFields({
    quoteId: 'quote-1',
    mapped,
    salesperson: { unionId: 'on_lv', name: '吕小丹' },
    quoter: { unionId: 'on_meng', name: '蒙玉清' },
  })
  assert.equal(fields.客户名称, LEGACY_QUOTE_IMPORT_CUSTOMER)
  assert.equal('SKU' in fields, false)
  assert.equal(fields.材质, 'S925')
  assert.equal(fields.款式, '石位链-项链')
  assert.equal(fields.业务状态, '报价审核')
  assert.equal(fields.触发识别, true)
  assert.equal(fields.识别状态, '识别中')
  assert.equal('识别结果' in fields, false)
  assert.equal(fields.旧系统ID, 'recOld1')
  assert.equal(fields.旧报价明细, mapped.legacyDetails)
  assert.equal(fields.旧报价明细.includes('石头规格'), true)
  assert.equal(fields.旧报价明细.includes('340'), true)
  assert.equal(fields.旧报价明细.includes('"产品参数"'), false)
  assert.equal(fields.旧报价明细.includes('__stonePriceMode'), false)
  assert.equal(fields.旧报价明细.includes('主规格'), false)
  assert.equal(JSON.parse(mapped.legacyDetails).产品参数, undefined)
  const comment = formatLegacyQuoteDetailsComment(mapped.legacyDetails)
  assert.equal(comment.startsWith('【旧报价明细】'), true)
  assert.equal(comment.includes('产品参数'), false)
  assert.equal(comment.includes('石头规格：1.5'), true)
  assert.equal(comment.includes('石头数量：340'), true)
})

test('strips 产品参数 and internal keys from 旧报价明细 but keeps saved quote rows', () => {
  const details = sanitizeLegacyQuoteDetails(JSON.stringify({
    产品参数: { 链身整体尺寸: { 项链总长度: '40cm' } },
    __quoteCalculationSnapshot: { rows: [] },
    链条明细: [{ 链条名称: 'O字链', 链长: '40cm', __rowId: 'x' }],
    主规格: '4.5mm',
    件数: '1',
  }))
  assert.equal(details.includes('"产品参数"'), false)
  assert.equal(details.includes('__quoteCalculationSnapshot'), false)
  assert.equal(details.includes('__rowId'), false)
  assert.equal(details.includes('主规格'), true)
  assert.equal(details.includes('链条明细'), true)
  const comment = formatLegacyQuoteDetailsComment(details)
  assert.equal(comment.includes('【旧报价明细】'), true)
  assert.equal(comment.includes('产品参数'), false)
  assert.equal(comment.includes('链条明细'), true)
  assert.equal(comment.includes('O字链'), true)
  assert.equal(formatLegacyQuoteDetailsComment(''), '')
})

test('plans an import batch and blocks salespeople without a default quoter', () => {
  const records = recordsFromLegacyBaseList({
    fields: ['ID', '业务员', '材质', '款式', '补充描述', 'AI识别结果', '产品图', '删除标记'],
    record_id_list: ['recA', 'recB', 'recDeleted'],
    data: [
      ['202609090001', [{ name: '吕小丹' }], 'S925', '耳钉', 'd', '{}', [{ file_token: 'box_a', name: 'a.jpg' }], ''],
      ['202609090002', [{ name: '田颖' }], 'S925', '戒指', 'd', '{}', [{ file_token: 'box_b', name: 'b.jpg' }], ''],
      ['202609090003', [{ name: '吕小丹' }], 'S925', '耳钉', 'd', '{}', [{ file_token: 'box_c', name: 'c.jpg' }], '是'],
    ],
  })
  const plan = planLegacyQuoteImport(records, [
    lvxiaodan,
    { ...tianying, defaultQuoterUnionId: null, defaultQuoterName: null },
  ], {
    recA: { 石头明细: [{ 石头数量: '1' }] },
    recB: { 石头明细: [{ 石头数量: '2' }] },
    recDeleted: { 石头明细: [{ 石头数量: '3' }] },
  })
  assert.equal(plan.importable.length, 1)
  assert.equal(plan.importable[0]?.mapped.legacyRecordId, 'recA')
  assert.equal(plan.blocked.length, 1)
  assert.equal(plan.blocked[0]?.match.status, 'missing_default_quoter')
  assert.equal(plan.skippedDeleted.length, 1)
  assert.equal(plan.blockedInvalidProduct.length, 0)
  assert.equal(plan.blockedMissingReview.length, 0)
})

test('normalizes old material aliases onto new-system options and rejects unknowns', () => {
  assert.equal(normalizeLegacyImportMaterial('S925'), 'S925')
  assert.equal(normalizeLegacyImportMaterial('925银'), 'S925')
  assert.equal(normalizeLegacyImportMaterial('925 银'), 'S925')
  assert.equal(normalizeLegacyImportMaterial('S925银'), 'S925')
  assert.equal(normalizeLegacyImportMaterial('黄铜'), '铜')
  assert.equal(normalizeLegacyImportMaterial('304不锈钢'), '不锈钢')
  assert.equal(normalizeLegacyImportMaterial('304 电镀：钢色'), '不锈钢')
  assert.equal(normalizeLegacyImportMaterial('18K金'), '18K')
  assert.equal(normalizeLegacyImportMaterial('合金'), '合金')
  assert.equal(normalizeLegacyImportMaterial('黑金'), '')
  assert.equal(normalizeLegacyImportMaterial(''), '')
})

test('extracts 材质 and 款式 from old AI识别结果, then description, then valid columns', () => {
  assert.equal(styleFromRecognitionParams({
    产品参数: { 款式: '耳钉', 单只耳钉面部尺寸: {} },
  }), '耳钉')
  assert.equal(styleFromRecognitionParams({
    产品参数: { 链身整体尺寸: {}, 链身主体结构: {}, 镶石款补充属性: {} },
  }), '石位链-项链')
  assert.equal(styleFromRecognitionParams({
    产品参数: { 吊坠整体尺寸: {}, 套链链条参数: {} },
  }), '套链（链条+吊坠）')
  assert.equal(styleFromRecognitionParams({
    产品参数: { 项链整体尺寸: {}, 主链主体参数: {} },
  }), '素链-项链')

  const fromRecognition = extractLegacyMaterialStyle({
    recognition: {
      产品参数: { 款式: '吊坠', 吊坠整体尺寸: {} },
    },
    description: '吊坠配件\n材质：304不锈钢 \n电镀：刚色',
    columnMaterial: '',
    columnStyle: '',
  })
  assert.deepEqual(fromRecognition, { material: '不锈钢', style: '吊坠' })

  const fromDescription = extractLegacyMaterialStyle({
    recognition: {
      产品参数: { 链身整体尺寸: {}, 链身主体结构: {}, 链扣部件参数: {}, 镶石款补充属性: {} },
    },
    description: '品类：黑金项链\n材质：925银\n不需要吊坠，请报石位链价格',
    columnMaterial: '',
    columnStyle: '',
  })
  assert.deepEqual(fromDescription, { material: 'S925', style: '石位链-项链' })

  const fromFreeText = extractLegacyMaterialStyle({
    recognition: {
      产品参数: { 单只耳钉面部尺寸: {}, 耳针部件参数: {} },
    },
    description: '此设计改耳钉\n925银+电镀白金，白色托帕石椭圆形8*6mm共两颗',
    columnMaterial: '',
    columnStyle: '',
  })
  assert.deepEqual(fromFreeText, { material: 'S925', style: '耳钉' })

  const fromColumns = extractLegacyMaterialStyle({
    recognition: {},
    description: '（旧系统导入）',
    columnMaterial: '铜',
    columnStyle: '戒指',
  })
  assert.deepEqual(fromColumns, { material: '铜', style: '戒指' })
})

test('blocks imported rows whose 材质 or 款式 cannot satisfy new-system options', () => {
  const records = recordsFromLegacyBaseList({
    fields: ['ID', '业务员', '材质', '款式', '补充描述', 'AI识别结果', '产品图', '删除标记'],
    record_id_list: ['recOk', 'recBadStyle', 'recEmpty'],
    data: [
      ['202609090010', [{ name: '吕小丹' }], 'S925', '耳钉', '材质：S925', '{}', [{ file_token: 'box_ok', name: 'a.jpg' }], ''],
      ['202609090011', [{ name: '吕小丹' }], 'S925', '项链', 'd', '{}', [{ file_token: 'box_bad', name: 'b.jpg' }], ''],
      ['202609090012', [{ name: '吕小丹' }], '', '', '没有可用标签', '{}', [{ file_token: 'box_empty', name: 'c.jpg' }], ''],
    ],
  })
  const plan = planLegacyQuoteImport(records, [lvxiaodan], {
    recOk: { 石头明细: [{ 石头数量: '1' }] },
    recBadStyle: { 石头明细: [{ 石头数量: '1' }] },
    recEmpty: { 石头明细: [{ 石头数量: '1' }] },
  })
  assert.equal(plan.importable.length, 1)
  assert.equal(plan.importable[0]?.mapped.legacyRecordId, 'recOk')
  assert.equal(plan.blockedInvalidProduct.length, 2)
  assert.equal(plan.blockedInvalidProduct[0]?.mapped.legacyRecordId, 'recBadStyle')
  assert.equal(plan.blockedInvalidProduct[1]?.mapped.legacyRecordId, 'recEmpty')
  assert.equal(plan.blockedInvalidProduct[1]?.reason, 'invalid_material_style')
})

test('blocks imported rows that have no saved 报价明细 review data', () => {
  const records = recordsFromLegacyBaseList({
    fields: ['ID', '业务员', '材质', '款式', '补充描述', 'AI识别结果', '产品图', '删除标记'],
    record_id_list: ['recSaved', 'recMissing'],
    data: [
      ['202609090020', [{ name: '吕小丹' }], 'S925', '耳钉', 'd', '{"主规格":"1mm"}', [{ file_token: 'box_saved', name: 'a.jpg' }], ''],
      ['202609090021', [{ name: '吕小丹' }], 'S925', '耳钉', 'd', '{"主规格":"2mm"}', [{ file_token: 'box_missing', name: 'b.jpg' }], ''],
    ],
  })
  const plan = planLegacyQuoteImport(records, [lvxiaodan], {
    recSaved: { 石头明细: [{ 石头材质: '莫桑', 石头数量: '340' }] },
  })
  assert.equal(plan.importable.length, 1)
  assert.equal(plan.importable[0]?.mapped.legacyRecordId, 'recSaved')
  assert.equal(plan.importable[0]?.mapped.legacyDetails.includes('340'), true)
  assert.equal(plan.importable[0]?.mapped.legacyDetails.includes('主规格'), false)
  assert.equal(plan.blockedMissingReview.length, 1)
  assert.equal(plan.blockedMissingReview[0]?.mapped.legacyRecordId, 'recMissing')
  assert.equal(plan.blockedMissingReview[0]?.reason, 'missing_review_data')
})
