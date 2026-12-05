import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isKnownReferenceTable,
  isLocalOnlyReferenceTable,
  writesReferenceToFeishu,
  keepReferenceWorkspaceImageColumn,
  referenceIdFieldFor,
  referenceWorkspaceImageColumns,
} from '../../shared/reference-config.js'
import {
  applyDerivedReferenceFields,
  defaultSupplierLeadTimeDays,
  businessIdFromReferenceFields,
  editorFieldsFor,
  isReferenceAuditField,
  isReferenceInternalField,
  isReferenceWritableField,
  withReferenceAuditColumns,
  mergeInboundReferenceFields,
  mergeWritebackReferenceFields,
  foldReferenceAliasValues,
  unfoldReferenceDisplayFields,
  orderedReferenceColumns,
  sanitizeEditorFields,
  remoteBusinessIdNeedsWrite,
  preserveSupplierLeadTimeField,
  supplierLeadTimeDays,
  feishuWriteFieldSchema,
  toFeishuWriteFields,
  toFeishuWriteFieldsWithBusinessId,
  normalizeReferenceInboundFields,
} from '../../shared/reference-data-fields.js'

test('workspace image columns follow the real table field, not a fabricated 图片', () => {
  assert.deepEqual(referenceWorkspaceImageColumns('石头表'), ['图片'])
  assert.deepEqual(referenceWorkspaceImageColumns('珍珠费表'), ['图片'])
  assert.deepEqual(referenceWorkspaceImageColumns('配件表'), ['图片'])
  assert.deepEqual(referenceWorkspaceImageColumns('石头材质形状表'), ['图片'])
  assert.deepEqual(referenceWorkspaceImageColumns('链条表'), ['实物图片'])
  assert.deepEqual(referenceWorkspaceImageColumns('版费表'), [])
  assert.deepEqual(referenceWorkspaceImageColumns('上架款K金素链'), ['图样', '图片'])
  assert.equal(keepReferenceWorkspaceImageColumn('上架款K金素链', '图样'), true)
  assert.equal(keepReferenceWorkspaceImageColumn('上架款K金素链', '图片'), true)
  assert.equal(keepReferenceWorkspaceImageColumn('石头表', '图片'), true)
  assert.equal(keepReferenceWorkspaceImageColumn('链条表', '图片'), false)
  assert.equal(keepReferenceWorkspaceImageColumn('链条表', '实物图片'), true)
  assert.equal(keepReferenceWorkspaceImageColumn('版费表', '图片'), false)
})

test('registers local-only 上架款K金素链 with Excel column order', () => {
  assert.equal(isKnownReferenceTable('上架款K金素链'), true)
  assert.equal(isLocalOnlyReferenceTable('上架款K金素链'), true)
  assert.equal(writesReferenceToFeishu('上架款K金素链'), false)
  assert.equal(writesReferenceToFeishu('珍珠费表'), false)
  assert.equal(writesReferenceToFeishu('石头表'), true)
  assert.equal(referenceIdFieldFor('上架款K金素链'), '素链ID')
  assert.equal(isKnownReferenceTable('供应商花名册'), true)
  assert.equal(isLocalOnlyReferenceTable('供应商花名册'), true)
  assert.equal(writesReferenceToFeishu('供应商花名册'), false)
  assert.equal(referenceIdFieldFor('供应商花名册'), '序号')
  assert.deepEqual(
    orderedReferenceColumns('供应商花名册', ['序号', '供应商名称', '采购员']),
    ['供应商唯一编号', '供应商名称', '采购员', '货期'],
  )
  assert.deepEqual(
    orderedReferenceColumns('供应商花名册', ['ID', 'SourceID', '序号', '供应商名称', '供应商类型', '采购员']),
    ['供应商唯一编号', '供应商名称', '采购员', '货期'],
  )
  assert.deepEqual(applyDerivedReferenceFields('供应商花名册', { 供应商名称: '佳思不锈钢' }), {
    供应商名称: '佳思不锈钢', 货期: '10',
  })
  assert.equal(defaultSupplierLeadTimeDays('军盛白银'), 25)
  assert.equal(defaultSupplierLeadTimeDays('军盛黄铜'), 20)
  assert.equal(defaultSupplierLeadTimeDays('军盛纯银'), 20)
  assert.deepEqual(applyDerivedReferenceFields('供应商花名册', { 供应商名称: '军盛黄铜', 货期: 20 }), {
    供应商名称: '军盛黄铜', 货期: '20',
  })
  assert.equal(supplierLeadTimeDays('供应商甲', '15'), 15)
  assert.equal(supplierLeadTimeDays('佳思不锈钢', '0'), 10)
  assert.deepEqual(
    preserveSupplierLeadTimeField({ 供应商名称: '军盛黄铜' }, { 货期: 20 }),
    { 供应商名称: '军盛黄铜', 货期: 20 },
  )
  assert.deepEqual(
    preserveSupplierLeadTimeField({ 供应商名称: '军盛黄铜', 货期: '' }, { 货期: 20 }),
    { 供应商名称: '军盛黄铜', 货期: 20 },
  )
  assert.deepEqual(
    preserveSupplierLeadTimeField({ 供应商名称: '军盛黄铜', 货期: 18 }, { 货期: 20 }),
    { 供应商名称: '军盛黄铜', 货期: 18 },
  )
  assert.deepEqual(
    orderedReferenceColumns('上架款K金素链', ['序号', 'SKU', '图样', '确认工费', '电镀费', '预估金重', '损耗', '补口费/克', '计算金重', '折足重', '总工费', '基础工费', '补口费', '图片', '材质', '颜色', '详情', '素链ID']),
    ['素链ID', 'SKU', '图样', '确认工费', '电镀费', '预估金重', '损耗', '补口费/克', '计算金重', '折足重', '总工费', '基础工费', '补口费', '图片', '材质', '颜色', '详情'],
  )
})

test('supplier roster normalizes and writes purchaser union IDs without inventing a Feishu sequence field', () => {
  const schema = feishuWriteFieldSchema([
    { field_name: '供应商名称', type: 3 },
    { field_name: '采购员', type: 11 },
    { field_name: 'SourceID', type: 1 },
  ])
  const inbound = normalizeReferenceInboundFields('供应商花名册', {
    供应商名称: '供应商甲',
    采购员: [{ id: 'on_purchaser', name: '采购员甲' }],
  })
  assert.deepEqual(inbound, { 供应商名称: '供应商甲', 采购员: 'on_purchaser' })
  assert.deepEqual(
    toFeishuWriteFieldsWithBusinessId('供应商花名册', inbound, '15', schema),
    { 供应商名称: '供应商甲', 采购员: [{ id: 'on_purchaser' }] },
  )
  assert.deepEqual(
    toFeishuWriteFields('供应商花名册', { ...inbound, ID: 'legacy', 供应商类型: ['现货款'] }, {
      ID: 'text', 供应商名称: 'text', 供应商类型: 'multiSelect', 采购员: 'user',
    }),
    { 供应商名称: '供应商甲', 采购员: [{ id: 'on_purchaser' }] },
  )
  assert.equal(remoteBusinessIdNeedsWrite('供应商花名册', '15', {}), false)
  assert.throws(() => normalizeReferenceInboundFields('供应商花名册', {
    供应商名称: '供应商甲', 采购员: [{ id: 'ou_open_id' }],
  }), /reference_person_union_id_invalid/)
  assert.deepEqual(
    normalizeReferenceInboundFields('供应商花名册', { 供应商名称: '供应商甲', 采购员: null }),
    { 供应商名称: '供应商甲', 采购员: '' },
  )
  assert.deepEqual(
    normalizeReferenceInboundFields('供应商花名册', { 供应商名称: '供应商甲', 采购员: [] }),
    { 供应商名称: '供应商甲', 采购员: '' },
  )
  assert.equal(isReferenceWritableField('供应商类型', '供应商花名册', 'update'), false)
  assert.equal(isReferenceWritableField('ID', '供应商花名册', 'update'), false)
})

test('supplier roster full records treat every empty purchaser representation as unassigned', () => {
  for (const value of [undefined, null, '', '  ', []]) {
    assert.deepEqual(normalizeReferenceInboundFields('供应商花名册', { 供应商名称: '测试', 采购员: value }), {
      供应商名称: '测试', 采购员: '',
    })
  }
  assert.deepEqual(normalizeReferenceInboundFields('供应商花名册', { 供应商名称: '测试' }), {
    供应商名称: '测试', 采购员: '',
  })
})

test('supplier lead time accepts only positive whole days within the supported range', () => {
  assert.equal(sanitizeEditorFields({ 货期: '20' }).货期, 20)
  assert.equal(sanitizeEditorFields({ 货期: 1 }).货期, 1)
  for (const value of ['0', '-1', '1.5', '3651', 0, -1, 1.5, 3651]) {
    assert.throws(() => sanitizeEditorFields({ 货期: value }), /reference_fields_invalid/)
  }
})

test('writable fields skip formulas, images and identity on update', () => {
  assert.equal(isReferenceWritableField('单价', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('整条单价', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('单价', '珍珠费表', 'create'), false)
  assert.equal(isReferenceWritableField('商品名', '珍珠费表', 'update'), true)
  assert.equal(isReferenceWritableField('单位工费(CNY)', '配件表', 'update'), true)
  assert.equal(isReferenceWritableField('单位工费(CNY)', '链条表', 'update'), false)
  assert.equal(isReferenceWritableField('一克工费(CNY)', '链条表', 'update'), true)
  assert.equal(isReferenceWritableField('珍珠费ID', '珍珠费表', 'create'), true)
  assert.equal(isReferenceWritableField('珍珠费ID', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('每颗单价', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('实物图片', '链条表', 'update'), false)
  assert.equal(isReferenceWritableField('图样', '上架款K金素链', 'update'), false)
  assert.equal(isReferenceWritableField('SKU', '上架款K金素链', 'update'), true)
  assert.equal(isReferenceWritableField('自动编号', '链条表', 'create'), false)
  assert.equal(isReferenceWritableField('SourceID', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('序号', '珍珠费表', 'create'), false)
  assert.equal(isReferenceWritableField('创建人', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('创建时间', '珍珠费表', 'create'), false)
  assert.equal(isReferenceWritableField('最后修改人', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('最后修改时间', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('重复判断', '珍珠费表', 'update'), false)
  assert.equal(isReferenceWritableField('重复判断', '石头表', 'create'), false)
})

test('hides import leftover SourceID and sequence fields from the workspace', () => {
  assert.equal(isReferenceInternalField('SourceID'), true)
  assert.equal(isReferenceInternalField('序号'), true)
  assert.equal(isReferenceInternalField('珍珠费ID'), false)
  assert.equal(
    businessIdFromReferenceFields('珍珠费表', { SourceID: 'src-1', 珍珠费ID: 'ZZF-0047', 序号: '9' }),
    'ZZF-0047',
  )
  assert.deepEqual(
    orderedReferenceColumns('珍珠费表', ['SourceID', '珍珠费ID', '商品名', '序号', '单价']),
    ['珍珠费ID', '商品名', '整条单价'],
  )
  const fields = editorFieldsFor('珍珠费表', { fields: { SourceID: 'src-1', 珍珠费ID: 'ZZF-0047', 序号: '9', 单价: 10 } }, 'update')
  assert.equal(fields.some((item) => item.name === 'SourceID' || item.name === '序号'), false)
  assert.equal(fields.find((item) => item.name === '珍珠费ID')?.value, 'ZZF-0047')
})

test('workspace columns use stone display names and hide storage aliases', () => {
  const columns = orderedReferenceColumns('石头表', [
    '石头ID',
    '石头材质',
    '石头形状',
    '石头规格',
    '规格',
    '石头等级',
    '等级',
    '石头颜色',
    '颜色',
    '单价(CNY)',
    '单价',
    '石头重量(ct)',
    '石头重量',
    '重量',
    '损耗',
    '供应商',
  ])
  assert.deepEqual(columns, [
    '石头ID',
    '石头材质',
    '石头形状',
    '石头规格',
    '石头等级',
    '石头颜色',
    '单价(CNY)',
    '石头重量(ct)',
    '损耗',
    '供应商',
  ])
  assert.equal(columns.includes('规格'), false)
  assert.equal(columns.includes('等级'), false)
  assert.equal(columns.includes('颜色'), false)
  assert.equal(columns.includes('单价'), false)
  const folded = foldReferenceAliasValues('石头表', {
    规格: '4mm',
    等级: '3A',
    颜色: '白色',
    单价: '1.2',
  })
  assert.equal(folded.石头规格, '4mm')
  assert.equal(folded.石头等级, '3A')
  assert.equal(folded.石头颜色, '白色')
  assert.equal(folded['单价(CNY)'], '1.2')
  assert.equal(folded.规格, undefined)
  assert.equal(folded.等级, undefined)
  assert.equal(folded.颜色, undefined)
  assert.equal(folded.单价, undefined)
  assert.equal(foldReferenceAliasValues('石头表', { 规格: '5mm', 石头规格: '4mm' }).石头规格, '4mm')
  assert.equal(foldReferenceAliasValues('石头表', { 规格: '5mm', 石头规格: '4mm' }).规格, undefined)
  assert.deepEqual(
    orderedReferenceColumns('石头表', ['石头ID', '规格']),
    ['石头ID', '石头规格'],
  )
})

test('unfolds workspace display names back to Feishu storage keys', () => {
  assert.deepEqual(
    unfoldReferenceDisplayFields('石头表', { 石头规格: '4*6', 石头颜色: '白色', 石头等级: '3A' }),
    { 规格: '4*6', 颜色: '白色', 石头等级: '3A' },
  )
  assert.deepEqual(
    unfoldReferenceDisplayFields('珍珠费表', { 整条单价: 88, 商品名: '淡水珠' }),
    { 单价: 88, 商品名: '淡水珠' },
  )
  assert.equal(unfoldReferenceDisplayFields('石头表', { 石头规格: null }).规格, null)
  assert.equal(Object.prototype.hasOwnProperty.call(unfoldReferenceDisplayFields('石头表', { 石头规格: null }), '石头规格'), false)
})

test('sanitizes editor numbers and rejects oversized payloads', () => {
  assert.deepEqual(sanitizeEditorFields({ 单价: '12.5', 备注: '  备注  ' }), { 单价: 12.5, 备注: '备注' })
  assert.throws(() => sanitizeEditorFields({ 单价: 'abc' }), /reference_fields_invalid/)
  assert.throws(() => sanitizeEditorFields(null), /reference_fields_invalid/)
})

test('computes pearl derived unit prices locally', () => {
  const derived = applyDerivedReferenceFields('珍珠费表', { 单价: 100, 整条粒数: 10, '整条长度/CM': 20 })
  assert.equal(derived.每颗单价, 11.5)
  assert.equal(derived.每厘米单价, 5.75)
  assert.equal(applyDerivedReferenceFields('珍珠费表', { 整条单价: 100, 整条粒数: 10, '整条长度/CM': 20 }).每颗单价, 11.5)
})

test('derives chain unit fee locally and keeps accessory unit fee editable', () => {
  const silver = applyDerivedReferenceFields('链条表', { 金属材质: 'S925', '单位重量(g)': 2, '一克工费(CNY)': 3 })
  assert.equal(silver['单位工费(CNY)'], 6)
  const copper = applyDerivedReferenceFields('链条表', { 金属材质: '铜', 一米单价: 50, '不足米长度(cm)': 50 })
  assert.equal(copper['单位工费(CNY)'], 100)
  const copperMeter = applyDerivedReferenceFields('链条表', { 金属材质: '铜', 一米单价: 40 })
  assert.equal(copperMeter['单位工费(CNY)'], 40)
  const gold = applyDerivedReferenceFields('链条表', { 金属材质: '18K', '单位重量(g)': 2 })
  assert.equal(gold['单位工费(CNY)'], 0)
  assert.deepEqual(applyDerivedReferenceFields('配件表', { '单位工费(CNY)': 5 }), { '单位工费(CNY)': 5 })
})

test('inbound merge keeps local writable fields and local images while taking remote formulas', () => {
  const merged = mergeInboundReferenceFields(
    '珍珠费表',
    { 珍珠费ID: 'P-1', 单价: 88, 每颗单价: 1, 图片: [{ asset_id: 'local' }] },
    { 珍珠费ID: 'P-old', 单价: 10, 每颗单价: 2.3, 分类汇总: 9, 图片: [{ file_token: 'tok' }] },
  )
  assert.equal(merged.珍珠费ID, 'P-1')
  assert.equal(merged.单价, 10)
  assert.equal(merged.每颗单价, 2.3)
  assert.equal(merged.分类汇总, 9)
  assert.deepEqual(merged.图片, [{ asset_id: 'local' }])
})

test('writeback merge keeps local writable fields and images and overlays remote formulas only', () => {
  const merged = mergeWritebackReferenceFields(
    '珍珠费表',
    { 珍珠费ID: 'P-1', 单价: 88, 每颗单价: 11.5, 图片: [{ asset_id: 'local' }] },
    { 珍珠费ID: 'P-1', 单价: 10, 每颗单价: 11.5, 分类汇总: 3, 图片: [{ file_token: 'tok' }] },
  )
  assert.equal(merged.单价, 88)
  assert.equal(merged.每颗单价, 11.5)
  assert.equal(merged.分类汇总, 3)
  assert.deepEqual(merged.图片, [{ asset_id: 'local' }])
})

test('feishu write payload omits formulas, images and import leftover fields', () => {
  const written = toFeishuWriteFields('珍珠费表', {
    珍珠费ID: 'P-1',
    单价: 88,
    每颗单价: 11.5,
    SourceID: 'src-1',
    序号: '9',
    图片: [{ file_token: 'tok' }],
  })
  assert.deepEqual(written, { 珍珠费ID: 'P-1' })
})

test('audit columns stay local and sit after business fields', () => {
  assert.equal(isReferenceAuditField('创建人'), true)
  assert.equal(isReferenceAuditField('最后修改时间'), true)
  assert.equal(isReferenceAuditField('商品名'), false)
  assert.deepEqual(
    withReferenceAuditColumns(['珍珠费ID', '创建人', '商品名']),
    ['珍珠费ID', '商品名', '创建人', '创建时间', '最后修改人', '最后修改时间'],
  )
  const written = toFeishuWriteFields('珍珠费表', {
    珍珠费ID: 'P-1',
    单价: 88,
    创建人: '甲',
    创建时间: '2026-09-15 12:00:00',
    最后修改人: '乙',
    最后修改时间: '2026-09-15 12:00:00',
  })
  assert.deepEqual(written, { 珍珠费ID: 'P-1' })
})

test('feishu write payload coerces leftover numeric strings and keeps text specs', () => {
  const written = toFeishuWriteFields('石头表', {
    石头ID: [{ text: 'ST-00657', type: 'text' }],
    损耗: '1.1',
    '石头重量(ct)': '0.46',
    '单价(CNY)': 4.5,
    规格: '5',
    颜色: '白色',
  })
  assert.equal(written.石头ID, 'ST-00657')
  assert.equal(written.损耗, 1.1)
  assert.equal(written['石头重量(ct)'], 0.46)
  assert.equal(written['单价(CNY)'], 4.5)
  assert.equal(written.规格, '5')
  assert.equal(written.颜色, '白色')
  assert.equal(typeof written.损耗, 'number')
  assert.equal(typeof written['石头重量(ct)'], 'number')
})

test('write payload always includes the system business ID', () => {
  const written = toFeishuWriteFieldsWithBusinessId('版费表', { 款式: '发夹', 版费: 200 }, 'BF-0017')
  assert.equal(written.版费ID, 'BF-0017')
  assert.equal(written.款式, '发夹')
  assert.equal(remoteBusinessIdNeedsWrite('版费表', 'BF-0017', { 款式: '发夹' }), true)
  assert.equal(remoteBusinessIdNeedsWrite('版费表', 'BF-0017', { 版费ID: 'BF-0017' }), false)
  assert.equal(remoteBusinessIdNeedsWrite('版费表', 'BF-0017', { 版费ID: [{ text: 'BF-0017' }] }), false)
})

test('feishu write payload clears unparseable numeric leftovers instead of sending strings', () => {
  const written = toFeishuWriteFields('石头表', { 损耗: '', '单价(CNY)': '  ' })
  assert.equal(written.损耗, null)
  assert.equal(written['单价(CNY)'], null)
})

test('schema-backed write follows actual Bitable types and skips formula or attachment', () => {
  const schema = feishuWriteFieldSchema([
    { field_name: '配件ID', type: 1 },
    { field_name: '单位工费(CNY)', type: 2 },
    { field_name: '图片', type: 17 },
    { field_name: '汇总', type: 20 },
  ])
  const written = toFeishuWriteFields('配件表', {
    配件ID: 'PJ-S925-1953',
    '单位工费(CNY)': 5.5,
    图片: [{ asset_id: 'local' }],
    汇总: 9,
  }, schema)
  assert.equal(written['单位工费(CNY)'], 5.5)
  assert.equal(typeof written['单位工费(CNY)'], 'number')
  assert.equal(written['配件ID'], 'PJ-S925-1953')
  assert.equal(written['图片'], undefined)
  assert.equal(written['汇总'], undefined)
})

test('schema-backed write stringifies leftover numbers for Feishu text columns', () => {
  const written = toFeishuWriteFields('石头表', { 石头ID: 657, 规格: 5, 损耗: '1.1' }, {
    石头ID: 'text',
    规格: 'text',
    损耗: 'number',
  })
  assert.equal(written.石头ID, '657')
  assert.equal(written.规格, '5')
  assert.equal(written.损耗, 1.1)
  assert.equal(typeof written.损耗, 'number')
})

test('editor marks identity readonly on update and shows formula fields', () => {
  const fields = editorFieldsFor('珍珠费表', { fields: { 珍珠费ID: 'P-1', 单价: 10, 每颗单价: 1.15 } }, 'update')
  assert.equal(fields.find((item) => item.name === '珍珠费ID')?.readonly, true)
  assert.equal(fields.find((item) => item.name === '整条单价')?.readonly, true)
  assert.equal(fields.find((item) => item.name === '整条单价')?.value, '10')
  assert.equal(fields.find((item) => item.name === '单价'), undefined)
  assert.equal(fields.find((item) => item.name === '每颗单价')?.kind, 'formula')
  assert.equal(fields.find((item) => item.name === '每颗单价')?.readonly, true)
})

test('chain unit fee is readonly in the workspace editor', () => {
  const fields = editorFieldsFor('链条表', { fields: { 链条ID: 'LT-1', 金属材质: 'S925', '单位工费(CNY)': 6, '一克工费(CNY)': 3 } }, 'update')
  assert.equal(fields.find((item) => item.name === '单位工费(CNY)')?.readonly, true)
  assert.equal(fields.find((item) => item.name === '一克工费(CNY)')?.readonly, false)
})
