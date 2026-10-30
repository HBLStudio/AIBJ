import assert from 'node:assert/strict'
import test from 'node:test'

test('approved requirements survive formula updates, clears and pending echoes', () => {
  for (const incoming of ['0.5微米', '', null, undefined]) {
    for (const localPending of [false, true]) {
      const result = mergeInboundNewQuotePayload(
        { fields: { 生产要求: '0.03微米' } },
        { fields: { 生产要求: incoming, 确认工费状态: '报价处理' } },
        { localPending, increaseLabor: false, localLaborStatus: '审核通过' },
      )
      assert.equal(result.fields.生产要求, '0.03微米')
    }
  }
  const empty = mergeInboundNewQuotePayload({ fields: {} }, { fields: { 生产要求: '自动补写' } }, {
    localPending: false, increaseLabor: false, localLaborStatus: '审核通过',
  })
  assert.equal(empty.fields.生产要求, null)
})
import {
  CONTRACT_WORKSPACE_ENTERED_AT_FIELD,
  LABOR_FEISHU_NUMBER_FIELDS,
  LABOR_FEISHU_OWNED_FIELDS,
  LABOR_FEISHU_PUT_FIELDS,
  LABOR_FEISHU_STATUS_FIELDS,
  LABOR_FEISHU_UPDATE_FIELDS,
  LABOR_CLIENT_SAVE_FIELDS,
  LABOR_EDITABLE_FIELDS,
  LABOR_LOCAL_IMAGE_FIELDS,
  LABOR_LOCAL_PAYLOAD_FIELDS,
  LABOR_LOCAL_SYSTEM_FIELDS,
  LABOR_OWNER_CONFIRMED_AT_FIELD,
  inboundFieldEmpty,
  isFollowerLaborResubmit,
  laborFieldsFingerprint,
  laborStatusIdempotencyKey,
  mergeInboundNewQuotePayload,
  pickFeishuNewQuoteUpdateFields,
  pickInboundColumn,
} from './labor-fields.js'

test('contract entry time stays local and survives stale or empty Feishu echoes', () => {
  const time = 1_793_082_728_211
  for (const incoming of [undefined, null, '', time - 1000, time + 1000]) {
    for (const localPending of [false, true]) {
      const merged = mergeInboundNewQuotePayload(
        { fields: { [CONTRACT_WORKSPACE_ENTERED_AT_FIELD]: time } },
        { fields: { [CONTRACT_WORKSPACE_ENTERED_AT_FIELD]: incoming } },
        { localPending, increaseLabor: false },
      )
      assert.equal(merged.fields[CONTRACT_WORKSPACE_ENTERED_AT_FIELD], time)
    }
  }
  const initial = mergeInboundNewQuotePayload({}, { fields: { [CONTRACT_WORKSPACE_ENTERED_AT_FIELD]: time } }, { localPending: false, increaseLabor: false })
  assert.equal(initial.fields[CONTRACT_WORKSPACE_ENTERED_AT_FIELD], undefined)
  assert.deepEqual(pickFeishuNewQuoteUpdateFields({ [CONTRACT_WORKSPACE_ENTERED_AT_FIELD]: time }), {})
  assert.equal((LABOR_CLIENT_SAVE_FIELDS as readonly string[]).includes(CONTRACT_WORKSPACE_ENTERED_AT_FIELD), false)
})

test('Feishu PUT whitelist excludes formula and local-only fields', () => {
  assert.deepEqual([...LABOR_FEISHU_PUT_FIELDS], ['工费类型', '工费', '给供应商的版费', '修改供应商'])
  assert.equal((LABOR_CLIENT_SAVE_FIELDS as readonly string[]).includes('工费类型'), false)
  assert.equal((LABOR_EDITABLE_FIELDS as readonly string[]).includes('工费类型'), false)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('工费类型'), true)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('SKU'), false)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('生产要求'), false)
  assert.equal((LABOR_LOCAL_PAYLOAD_FIELDS as readonly string[]).includes('生产要求'), false)
  assert.equal((LABOR_LOCAL_PAYLOAD_FIELDS as readonly string[]).includes('下单数量'), true)
  assert.equal((LABOR_LOCAL_PAYLOAD_FIELDS as readonly string[]).includes('报价数量'), true)
  assert.equal((LABOR_LOCAL_PAYLOAD_FIELDS as readonly string[]).includes('克重'), true)
  assert.equal((LABOR_LOCAL_SYSTEM_FIELDS as readonly string[]).includes('设计开发上传'), true)
  assert.equal((LABOR_LOCAL_IMAGE_FIELDS as readonly string[]).includes('包装图'), true)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('包装图'), false)
  assert.equal((LABOR_CLIENT_SAVE_FIELDS as readonly string[]).includes('包装图'), false)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('克重'), false)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('最终价格'), false)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('确认工费状态'), false)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('银价'), false)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('链接'), false)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('半成品重量'), false)
  assert.equal((LABOR_FEISHU_OWNED_FIELDS as readonly string[]).includes('合同导出时间'), true)
  assert.equal((LABOR_FEISHU_OWNED_FIELDS as readonly string[]).includes('合同状态'), true)
  assert.equal((LABOR_LOCAL_SYSTEM_FIELDS as readonly string[]).includes(LABOR_OWNER_CONFIRMED_AT_FIELD), true)
  assert.deepEqual([...LABOR_FEISHU_STATUS_FIELDS], ['确认工费状态', '合同状态', '合同导出时间'])
  assert.equal((LABOR_FEISHU_UPDATE_FIELDS as readonly string[]).includes('SKU'), false)
  assert.equal((LABOR_FEISHU_UPDATE_FIELDS as readonly string[]).includes('最终价格'), false)
  assert.equal((LABOR_FEISHU_UPDATE_FIELDS as readonly string[]).includes(LABOR_OWNER_CONFIRMED_AT_FIELD), true)
  assert.equal((LABOR_FEISHU_UPDATE_FIELDS as readonly string[]).includes('银价'), true)
  assert.equal((LABOR_FEISHU_UPDATE_FIELDS as readonly string[]).includes('链接'), true)
  assert.equal((LABOR_FEISHU_UPDATE_FIELDS as readonly string[]).includes('半成品重量'), true)
  assert.equal((LABOR_FEISHU_PUT_FIELDS as readonly string[]).includes('关联报价ID'), false)
  assert.equal((LABOR_CLIENT_SAVE_FIELDS as readonly string[]).includes('关联报价ID'), false)
  assert.equal((LABOR_FEISHU_UPDATE_FIELDS as readonly string[]).includes('关联报价ID'), true)
  assert.equal((LABOR_FEISHU_OWNED_FIELDS as readonly string[]).includes('关联报价ID'), true)
  assert.equal(pickFeishuNewQuoteUpdateFields({ 关联报价ID: 'recv-quote', SKU: 'X' }).关联报价ID, 'recv-quote')
  assert.deepEqual([...LABOR_FEISHU_NUMBER_FIELDS], ['工费', '给供应商的版费', '银价', '半成品重量', '合同导出时间', LABOR_OWNER_CONFIRMED_AT_FIELD])
  assert.deepEqual(pickFeishuNewQuoteUpdateFields({ 合同状态: '已下发', 合同导出时间: 1_726_000_000_000, 工费: '10' }), { 合同状态: '已下发', 合同导出时间: 1_726_000_000_000, 工费: 10 })
  assert.deepEqual(pickFeishuNewQuoteUpdateFields({ 合同状态: '已撤回', 合同导出时间: null }), { 合同状态: '已撤回', 合同导出时间: null })
  assert.deepEqual(pickFeishuNewQuoteUpdateFields({ 合同导出时间: 1, [LABOR_OWNER_CONFIRMED_AT_FIELD]: 1_726_000_000_000 }), { 合同导出时间: 1, [LABOR_OWNER_CONFIRMED_AT_FIELD]: 1_726_000_000_000 })
  assert.deepEqual(pickFeishuNewQuoteUpdateFields({ 银价: '16', 链接: 'https://example.com', 半成品重量: '1.2', 工费: '10' }), { 银价: 16, 链接: 'https://example.com', 半成品重量: 1.2, 工费: 10 })
  assert.deepEqual(pickFeishuNewQuoteUpdateFields({
    SKU: 'X',
    生产要求: '备注',
    最终价格: '1',
    确认工费状态: '老板审核',
    工费类型: '更新工费',
    工费: '10',
  }), { 确认工费状态: '老板审核', 工费类型: '更新工费', 工费: 10 })
})

test('Feishu number fields coerce numeric strings and reject invalid values', () => {
  assert.deepEqual(
    pickFeishuNewQuoteUpdateFields({ 银价: '15.500000', 半成品重量: '0.11', 给供应商的版费: '', 链接: 'https://example.com' }),
    { 银价: 15.5, 半成品重量: 0.11, 给供应商的版费: null, 链接: 'https://example.com' },
  )
  assert.equal(pickFeishuNewQuoteUpdateFields({ 工费: 1280 }).工费, 1280)
  assert.throws(() => pickFeishuNewQuoteUpdateFields({ 银价: 'abc' }), /new_quote_number_field_invalid:银价/)
})

test('fingerprints fields independently of key order', () => {
  assert.equal(laborFieldsFingerprint({ 工费: '1', 银价: '16' }), laborFieldsFingerprint({ 银价: '16', 工费: '1' }))
  assert.notEqual(laborFieldsFingerprint({ 工费: '1' }), laborFieldsFingerprint({ 工费: '2' }))
})

test('status idempotency key is unique per action occurrence', () => {
  assert.equal(
    laborStatusIdempotencyKey('labor-1', 'approve', '老板审核', '11111111-1111-1111-1111-111111111111'),
    'feishu.new_quote.status:labor-1:approve:老板审核:11111111-1111-1111-1111-111111111111',
  )
  assert.notEqual(
    laborStatusIdempotencyKey('labor-1', 'return_to_follower', '报价处理', 'occ-1'),
    laborStatusIdempotencyKey('labor-1', 'return_to_follower', '报价处理', 'occ-2'),
  )
})

test('follower resubmit is 退回跟单 inbound 报价处理', () => {
  assert.equal(isFollowerLaborResubmit('退回跟单', '报价处理'), true)
  assert.equal(isFollowerLaborResubmit('报价处理', '报价处理'), false)
  assert.equal(isFollowerLaborResubmit('退回跟单', '退回跟单'), false)
  assert.equal(isFollowerLaborResubmit('老板审核', '报价处理'), false)
})

test('pending inbound keeps local payload and Feishu-owned fields', () => {
  const merged = mergeInboundNewQuotePayload(
    { fields: { 材质: 'S925', 工费: '10', 确认工费状态: '老板审核' } },
    { source: { record_id: 'rec' }, fields: { 材质: '9K', 工费: '99', 确认工费状态: '报价处理', SKU: 'X' } },
    { localPending: true, increaseLabor: false },
  )
  assert.equal((merged.fields as Record<string, unknown>).材质, 'S925')
  assert.equal((merged.fields as Record<string, unknown>).工费, '10')
  assert.equal((merged.fields as Record<string, unknown>).确认工费状态, '老板审核')
  assert.equal((merged.fields as Record<string, unknown>).SKU, 'X')

  const exportPending = mergeInboundNewQuotePayload(
    { fields: { 合同状态: '已下发', 合同导出时间: 1_726_000_000_000 } },
    { source: { record_id: 'rec' }, fields: { 合同状态: '未下发', 合同导出时间: 1, SKU: 'Y' } },
    { localPending: true, increaseLabor: false },
  )
  assert.equal((exportPending.fields as Record<string, unknown>).合同状态, '已下发')
  assert.equal((exportPending.fields as Record<string, unknown>).合同导出时间, 1_726_000_000_000)
})

test('synced inbound overwrites Feishu-owned fields unless increase-labor inbound is empty', () => {
  const synced = mergeInboundNewQuotePayload(
    { fields: { 工费: '10', 材质: 'S925' } },
    { fields: { 工费: '99', 材质: '9K' } },
    { localPending: false, increaseLabor: false },
  )
  assert.equal((synced.fields as Record<string, unknown>).工费, '99')
  assert.equal((synced.fields as Record<string, unknown>).材质, 'S925')

  const requirements = mergeInboundNewQuotePayload(
    { fields: { 生产要求: '本地旧珍珠' } },
    { fields: { 生产要求: '白贝珠AA02-W-10mm' } },
    { localPending: false, increaseLabor: false },
  )
  assert.equal((requirements.fields as Record<string, unknown>).生产要求, '白贝珠AA02-W-10mm')

  const pendingRequirements = mergeInboundNewQuotePayload(
    { fields: { 生产要求: '本地旧珍珠', 确认工费状态: '退回跟单', 工费: '10' } },
    { fields: { 生产要求: '白贝珠AA02-W-10mm', 确认工费状态: '报价处理', 工费: '99' } },
    { localPending: true, increaseLabor: false },
  )
  assert.equal((pendingRequirements.fields as Record<string, unknown>).生产要求, '白贝珠AA02-W-10mm')
  assert.equal((pendingRequirements.fields as Record<string, unknown>).确认工费状态, '退回跟单')
  assert.equal((pendingRequirements.fields as Record<string, unknown>).工费, '10')

  const followerResubmit = mergeInboundNewQuotePayload(
    { fields: { 生产要求: '本地旧珍珠', 确认工费状态: '退回跟单', 工费: '10' } },
    { fields: { 生产要求: '白贝珠AA02-W-10mm', 确认工费状态: '报价处理', 工费: '99' } },
    { localPending: false, increaseLabor: false },
  )
  assert.equal((followerResubmit.fields as Record<string, unknown>).生产要求, '白贝珠AA02-W-10mm')
  assert.equal((followerResubmit.fields as Record<string, unknown>).确认工费状态, '报价处理')
  assert.equal((followerResubmit.fields as Record<string, unknown>).工费, '99')

  const increase = mergeInboundNewQuotePayload(
    { fields: { 工费: '10', 材质: 'S925' } },
    { fields: { 工费: '', 材质: '9K' } },
    { localPending: false, increaseLabor: true },
  )
  assert.equal((increase.fields as Record<string, unknown>).工费, '10')
  assert.equal((increase.fields as Record<string, unknown>).材质, 'S925')

  const ownerConfirmed = mergeInboundNewQuotePayload(
    { fields: { [LABOR_OWNER_CONFIRMED_AT_FIELD]: 1_757_472_941_943, 工费: '10' } },
    { fields: { 工费: '99' } },
    { localPending: false, increaseLabor: false },
  )
  assert.equal((ownerConfirmed.fields as Record<string, unknown>)[LABOR_OWNER_CONFIRMED_AT_FIELD], 1_757_472_941_943)
  assert.equal((ownerConfirmed.fields as Record<string, unknown>).工费, '99')

  const keepRelated = mergeInboundNewQuotePayload(
    { fields: { 关联报价ID: 'recv-local' } },
    { fields: { 关联报价ID: '', SKU: 'X' } },
    { localPending: false, increaseLabor: false },
  )
  assert.equal((keepRelated.fields as Record<string, unknown>).关联报价ID, 'recv-local')
  assert.equal((keepRelated.fields as Record<string, unknown>).SKU, 'X')

  const inboundRelated = mergeInboundNewQuotePayload(
    { fields: { 关联报价ID: '' } },
    { fields: { 关联报价ID: 'recv-feishu' } },
    { localPending: false, increaseLabor: false },
  )
  assert.equal((inboundRelated.fields as Record<string, unknown>).关联报价ID, 'recv-feishu')

  const packaging = mergeInboundNewQuotePayload(
    { fields: { 包装图: [{ asset_id: 'pkg-1', name: 'pack.png' }] } },
    { fields: { 产品图: [{ file_token: 'prod-1' }] } },
    { localPending: false, increaseLabor: false },
  )
  assert.deepEqual((packaging.fields as Record<string, unknown>).包装图, [{ asset_id: 'pkg-1', name: 'pack.png' }])
  assert.deepEqual((packaging.fields as Record<string, unknown>).产品图, [{ file_token: 'prod-1' }])
})

test('pickInboundColumn prefers local pending then empty increase-labor inbound', () => {
  assert.equal(pickInboundColumn({ localPending: true, increaseLabor: false, localValue: '老板审核', inboundValue: '报价处理' }), '老板审核')
  assert.equal(pickInboundColumn({ localPending: false, increaseLabor: true, localValue: '涨价工费', inboundValue: '原始工费', inboundEmpty: true }), '涨价工费')
  assert.equal(pickInboundColumn({ localPending: false, increaseLabor: false, localValue: '老板审核', inboundValue: '报价处理' }), '报价处理')
  assert.equal(inboundFieldEmpty(''), true)
  assert.equal(inboundFieldEmpty('老板审核'), false)
})
