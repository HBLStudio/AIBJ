import assert from 'node:assert/strict'
import test from 'node:test'
import { isQuoteSyncKeptGroup, isQuoteSyncMaterial, mergeQuoteSyncDetailRows, quoteSyncCandidatesDescription, quoteSyncMaterialsFor, sameQuoteSyncMaterialGroup } from '../../shared/quote-sync.js'
import { normalizeQuoteCalculationRows } from '../../shared/quote-calculation.js'
import { normalizeStoredDetailRows } from './quote-details.js'
import { mergeQuoteSyncStoredRows, quoteSyncMaterialSqlCondition, quoteSyncPairError, quoteSyncTargetError, syncCandidateExpressions, syncCandidateFilterConditions } from './quote-sync-utils.js'

test('quote sync allows all current materials within their fee catalog groups', () => {
  assert.equal(isQuoteSyncMaterial('S925'), true)
  assert.equal(isQuoteSyncMaterial(' 合金 '), true)
  assert.equal(isQuoteSyncMaterial('铜'), true)
  assert.equal(isQuoteSyncMaterial('10K'), true)
  assert.equal(isQuoteSyncMaterial('14K'), true)
  assert.equal(isQuoteSyncMaterial('9K'), true)
  assert.equal(isQuoteSyncMaterial('18K'), true)
  assert.equal(isQuoteSyncMaterial('24K'), true)
  assert.equal(isQuoteSyncMaterial('不锈钢'), true)
  assert.equal(isQuoteSyncMaterial('PT950'), true)
  assert.equal(isQuoteSyncMaterial('PT900'), true)
  assert.equal(isQuoteSyncMaterial('SUS316不锈钢'), true)
  assert.equal(isQuoteSyncMaterial('未知材质'), false)
  assert.equal(isQuoteSyncMaterial('银'), false)
  assert.equal(isQuoteSyncMaterial(''), false)
  assert.equal(sameQuoteSyncMaterialGroup('10K', '14K'), true)
  assert.equal(sameQuoteSyncMaterialGroup('10K', 'S925'), false)
  assert.equal(sameQuoteSyncMaterialGroup('S925', '铜'), true)
  assert.equal(sameQuoteSyncMaterialGroup('不锈钢', 'S925'), true)
  assert.equal(sameQuoteSyncMaterialGroup('PT950', '14K'), true)
  assert.equal(sameQuoteSyncMaterialGroup('PT900', 'PT950'), true)
  assert.equal(sameQuoteSyncMaterialGroup('不锈钢', 'PT950'), false)
  assert.deepEqual([...quoteSyncMaterialsFor('10K')], ['9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900'])
  assert.deepEqual([...quoteSyncMaterialsFor('PT950')], ['9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900'])
  assert.deepEqual([...quoteSyncMaterialsFor('S925')], ['S925', '合金', '铜', '不锈钢'])
  assert.deepEqual([...quoteSyncMaterialsFor('304不锈钢')], ['S925', '合金', '铜', '不锈钢'])
  assert.match(quoteSyncCandidatesDescription('10K'), /K金及铂金（9K、10K、14K、18K、24K、PT950、PT900）/)
  assert.match(quoteSyncCandidatesDescription('S925'), /S925、合金、铜或不锈钢/)
})

test('quote sync copies source casting fee; keeps chain groups only when catalogs differ', () => {
  assert.equal(isQuoteSyncKeptGroup('倒模费', 'S925', 'S925'), false)
  assert.equal(isQuoteSyncKeptGroup('倒模费', 'S925', '铜'), false)
  assert.equal(isQuoteSyncKeptGroup('链条明细', 'S925', 'S925'), false)
  assert.equal(isQuoteSyncKeptGroup('配件明细', 'S925', '合金'), false)
  assert.equal(isQuoteSyncKeptGroup('链条明细', 'S925', '铜'), true)
  assert.equal(isQuoteSyncKeptGroup('配件明细', '铜', 'S925'), true)
  assert.equal(isQuoteSyncKeptGroup('石头明细', 'S925', '铜'), false)
  assert.equal(isQuoteSyncKeptGroup('执抛费', 'S925', 'S925'), false)
  assert.equal(isQuoteSyncKeptGroup('胚底费', 'S925', '铜'), false)
})

test('same-material sync copies semi-finished labor and drops groups the target cannot use', () => {
  const targetRows = [
    { id: 't-chain', groupKey: '链条明细', unitPrice: '1' },
    { id: 't-part', groupKey: '配件明细', unitPrice: '2' },
    { id: 't-cast', groupKey: '倒模费', unitPrice: '3' },
    { id: 't-stone', groupKey: '石头明细', unitPrice: '4' },
    { id: 't-polish', groupKey: '执抛费', unitPrice: '5' },
  ]
  const sourceRows = [
    { id: 's-chain', groupKey: '链条明细', unitPrice: '9' },
    { id: 's-part', groupKey: '配件明细', unitPrice: '8' },
    { id: 's-cast', groupKey: '倒模费', unitPrice: '99' },
    { id: 's-stone', groupKey: '石头明细', unitPrice: '7' },
    { id: 's-polish', groupKey: '执抛费', unitPrice: '6' },
    { id: 's-blank', groupKey: '胚底费', unitPrice: '11', referenceSnapshot: { fields: { 金属材质: '18K' } } },
  ]
  const sameSilver = mergeQuoteSyncDetailRows(targetRows, sourceRows, 'S925', '套链（链条+吊坠）', 'S925')
  assert.deepEqual(sameSilver.map((row) => row.id), ['s-chain', 's-part', 's-cast', 's-stone', 's-polish'])

  const alloyTarget = mergeQuoteSyncDetailRows(targetRows, sourceRows, '合金', '套链（链条+吊坠）', 'S925')
  assert.deepEqual(alloyTarget.map((row) => row.id), ['s-chain', 's-part', 's-cast', 's-stone', 's-polish'])

  const copperTarget = mergeQuoteSyncDetailRows(targetRows, sourceRows, '铜', '套链（链条+吊坠）', 'S925')
  assert.deepEqual(copperTarget.map((row) => row.id), ['t-chain', 't-part', 's-cast', 's-stone', 's-polish'])
})

test('sync candidates filter business and Feishu record IDs separately without an internal UUID fallback', () => {
  assert.equal(syncCandidateExpressions['系统 ID'], "COALESCE((SELECT bri.business_id FROM business_record_ids bri WHERE bri.module = 'quotation' AND bri.record_id = q.id), '')")
  assert.equal(syncCandidateExpressions['多维表格记录 ID'], "COALESCE(q.feishu_record_id, '')")
  const values: string[] = []
  const conditions = syncCandidateFilterConditions([{ field: '多维表格记录 ID', values: ['recvvIqy8PkMb6'] }], (value) => {
    values.push(value)
    return `$${values.length}`
  })
  assert.equal(conditions.length, 1)
  assert.equal(conditions[0], `(${syncCandidateExpressions['多维表格记录 ID']} ILIKE $1)`)
  assert.deepEqual(values, ['%recvvIqy8PkMb6%'])
})

test('stored sync merge keeps sourceType so reloaded details are not dropped', () => {
  const targetRows = [{
    id: 't-chain',
    groupKey: '链条明细',
    sourceType: 'custom',
    auxiliaryInfo: '目标链条',
    unitPrice: '1',
    quantity: '1',
    subtotal: '1',
    note: '',
  }]
  const sourceRows = [{
    id: 's-set',
    groupKey: '镶工费',
    sourceType: 'reference',
    referenceBusinessId: 'XGF-0001',
    referenceCategory: '镶工费表',
    auxiliaryInfo: '锆石 / 圆形',
    unitPrice: '0.2',
    quantity: '1',
    subtotal: '20',
    note: '',
    referenceSnapshot: { sourceVersion: 1, fields: { 石头材质: '锆石', 金属材质: '非金' } },
  }, {
    id: 's-chain',
    groupKey: '链条明细',
    sourceType: 'custom',
    auxiliaryInfo: '来源链条不应覆盖目标',
    unitPrice: '9',
    quantity: '1',
    subtotal: '9',
    note: '',
  }]
  const merged = mergeQuoteSyncStoredRows(targetRows, sourceRows, '铜', '套链（链条+吊坠）', 'S925')
  assert.deepEqual(merged.map((row) => ({ id: row.id, groupKey: row.groupKey, sourceType: row.sourceType })), [
    { id: 't-chain', groupKey: '链条明细', sourceType: 'custom' },
    { id: 's-set', groupKey: '镶工费', sourceType: 'reference' },
  ])
  assert.equal(merged[1]?.referenceBusinessId, 'XGF-0001')
  assert.equal(normalizeStoredDetailRows(merged).length, 2)
  assert.equal(normalizeStoredDetailRows(merged)[1]?.sourceType, 'reference')

  const sameMaterial = mergeQuoteSyncStoredRows(targetRows, sourceRows, 'S925', '套链（链条+吊坠）', 'S925')
  assert.deepEqual(sameMaterial.map((row) => ({ id: row.id, groupKey: row.groupKey, sourceType: row.sourceType })), [
    { id: 's-set', groupKey: '镶工费', sourceType: 'reference' },
    { id: 's-chain', groupKey: '链条明细', sourceType: 'custom' },
  ])

  const calculationOnly = mergeQuoteSyncDetailRows(
    normalizeQuoteCalculationRows(targetRows),
    normalizeQuoteCalculationRows(sourceRows),
    '铜',
    '套链（链条+吊坠）',
    'S925',
  )
  assert.equal(calculationOnly.length, 2)
  const recovered = normalizeStoredDetailRows(calculationOnly)
  assert.equal(recovered.length, 2)
  assert.equal(recovered[1]?.sourceType, 'reference')
  assert.equal(recovered[1]?.groupKey, '镶工费')
  assert.equal(recovered[1]?.referenceBusinessId, 'XGF-0001')
})

test('quote sync eligibility requires allowed material, matching style and same material group', () => {
  assert.equal(quoteSyncTargetError('10K', '戒指'), null)
  assert.equal(quoteSyncTargetError('不锈钢', '戒指'), null)
  assert.equal(quoteSyncTargetError('PT950', '戒指'), null)
  assert.equal(quoteSyncTargetError('PT900', '素链-手链'), null)
  assert.equal(quoteSyncTargetError('未知材质', '戒指'), 'sync_material_not_allowed')
  assert.equal(quoteSyncTargetError('', '戒指'), 'sync_material_not_allowed')
  assert.equal(quoteSyncTargetError('S925', ''), 'sync_material_style_mismatch')
  assert.equal(quoteSyncTargetError('S925', '戒指'), null)
  assert.equal(quoteSyncPairError('S925', '戒指', '铜', '戒指'), null)
  assert.equal(quoteSyncPairError('S925', '戒指', '合金', '戒指'), null)
  assert.equal(quoteSyncPairError('10K', '戒指', '14K', '戒指'), null)
  assert.equal(quoteSyncPairError('10K', '戒指', '18K', '戒指'), null)
  assert.equal(quoteSyncPairError('不锈钢', '素链-手链', 'S925', '素链-手链'), null)
  assert.equal(quoteSyncPairError('PT950', '戒指', '14K', '戒指'), null)
  assert.equal(quoteSyncPairError('PT900', '戒指', 'PT950', '戒指'), null)
  assert.equal(quoteSyncPairError('不锈钢', '戒指', 'PT950', '戒指'), 'sync_material_group_mismatch')
  assert.equal(quoteSyncPairError('PT950', '戒指', 'PT900', '耳钉'), 'sync_material_style_mismatch')
  assert.equal(quoteSyncPairError('S925', '戒指', '10K', '戒指'), 'sync_material_group_mismatch')
  assert.equal(quoteSyncPairError('10K', '戒指', 'S925', '戒指'), 'sync_material_group_mismatch')
  assert.equal(quoteSyncPairError('S925', '戒指', '铜', '吊坠'), 'sync_material_style_mismatch')
  assert.equal(quoteSyncPairError('10K', '戒指', '14K', '吊坠'), 'sync_material_style_mismatch')
})

test('k-gold sync copies gold catalog chains between different karats', () => {
  const targetRows = [
    { id: 't-chain', groupKey: '链条明细', unitPrice: '1' },
    { id: 't-cast', groupKey: '倒模费', unitPrice: '3' },
    { id: 't-stone', groupKey: '石头明细', unitPrice: '4' },
  ]
  const sourceRows = [
    { id: 's-chain', groupKey: '链条明细', unitPrice: '9' },
    { id: 's-cast', groupKey: '倒模费', unitPrice: '99' },
    { id: 's-stone', groupKey: '石头明细', unitPrice: '7' },
    { id: 's-blank', groupKey: '胚底费', unitPrice: '11', referenceSnapshot: { fields: { 金属材质: '14K' } } },
  ]
  const merged = mergeQuoteSyncDetailRows(targetRows, sourceRows, '10K', '套链（链条+吊坠）', '14K')
  assert.deepEqual(merged.map((row) => row.id), ['s-chain', 's-stone'])
})

test('candidate material SQL is scoped to the target group', () => {
  const goldValues: string[] = []
  const goldSql = quoteSyncMaterialSqlCondition((value) => {
    goldValues.push(value)
    return `$${goldValues.length}`
  }, '10K')
  assert.match(goldSql, / IN \(\$1, \$2, \$3, \$4, \$5, \$6, \$7\)$/)
  assert.deepEqual(goldValues, ['9K', '10K', '14K', '18K', '24K', 'PT950', 'PT900'])

  const baseValues: string[] = []
  const baseSql = quoteSyncMaterialSqlCondition((value) => {
    baseValues.push(value)
    return `$${baseValues.length}`
  }, 'S925')
  assert.match(baseSql, / IN \(\$1, \$2, \$3, \$4\)$/)
  assert.deepEqual(baseValues, ['S925', '合金', '铜', '不锈钢'])
  assert.equal(quoteSyncMaterialSqlCondition((value) => value, '未知材质'), 'FALSE')
})
