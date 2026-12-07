import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import {
  isLaborBatchAction,
  laborActionAllowed,
  laborEditAllowed,
  contractStatusAfterFinalAmountChange,
  laborFeishuFields,
  laborReasonRequired,
  laborTransition,
} from '../../shared/labor-actions.js'
import { applyLaborAction } from './labor-actions.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { assertProductionAttachmentsEditable, productionDetailFieldPermissions } from './production-order-detail.js'

test('labor action matrix follows role, status and assigned quoter', () => {
  const assigned = { actorUnionId: 'on-quoter', assignedQuoterUnionId: 'on-quoter' }
  const otherQuoter = { actorUnionId: 'on-other', assignedQuoterUnionId: 'on-quoter' }

  assert.equal(laborActionAllowed(['quoter'], 'save', '报价处理'), true)
  assert.equal(laborActionAllowed(['quoter'], 'save', '退回报价'), true)
  assert.equal(laborActionAllowed(['quoter'], 'save', '老板审核'), false)
  assert.equal(laborActionAllowed(['boss'], 'save', '老板审核'), true)
  assert.equal(laborActionAllowed(['boss'], 'save', '报价处理'), false)
  assert.equal(laborActionAllowed(['super_admin'], 'save', '报价处理'), true)
  assert.equal(laborActionAllowed(['super_admin'], 'save', '老板审核'), true)

  assert.equal(laborActionAllowed(['quoter'], 'submit_review', '报价处理'), true)
  assert.equal(laborActionAllowed(['quoter'], 'urgent', '老板审核'), true)
  assert.equal(laborActionAllowed(['quoter'], 'urgent', '报价处理'), false)
  assert.equal(laborActionAllowed(['boss'], 'urgent', '老板审核'), false)
  assert.equal(laborActionAllowed(['super_admin'], 'urgent', '老板审核'), true)
  assert.equal(laborActionAllowed(['quoter'], 'withdraw_review', '老板审核'), true)
  assert.equal(laborActionAllowed(['quoter'], 'withdraw_review', '审核通过'), false)
  assert.equal(laborActionAllowed(['quoter'], 'return_to_follower', '退回报价'), true)
  assert.equal(laborActionAllowed(['boss'], 'submit_review', '报价处理'), false)
  assert.equal(laborActionAllowed(['boss'], 'withdraw_review', '老板审核'), false)
  assert.equal(laborActionAllowed(['super_admin'], 'withdraw_review', '老板审核'), true)
  assert.equal(laborActionAllowed(['boss'], 'withdraw_approval', '审核通过'), true)
  assert.equal(laborActionAllowed(['boss'], 'withdraw_approval', '老板审核'), false)
  assert.equal(laborActionAllowed(['quoter'], 'withdraw_approval', '审核通过'), false)
  assert.equal(laborActionAllowed(['purchaser'], 'withdraw_approval', '审核通过'), false)
  assert.equal(laborActionAllowed(['purchaser'], 'approve', '老板审核'), false)
  assert.equal(laborActionAllowed(['super_admin'], 'withdraw_approval', '审核通过'), true)
  assert.equal(laborActionAllowed(['boss'], 'approve', '老板审核'), true)
  assert.equal(laborActionAllowed(['boss'], 'return', '老板审核'), true)
  assert.equal(laborActionAllowed(['quoter'], 'approve', '老板审核'), false)

  assert.equal(laborActionAllowed(['quoter'], 'update_labor', '审核通过', assigned), true)
  assert.equal(laborActionAllowed(['quoter'], 'increase_labor', '审核通过', assigned), true)
  assert.equal(laborActionAllowed(['quoter'], 'update_labor', '审核通过', otherQuoter), false)
  assert.equal(laborActionAllowed(['quoter'], 'increase_labor', '审核通过', otherQuoter), false)
  assert.equal(laborActionAllowed(['boss'], 'update_labor', '审核通过', assigned), false)
  assert.equal(laborActionAllowed(['boss'], 'increase_labor', '审核通过', assigned), false)
  assert.equal(laborActionAllowed(['super_admin'], 'update_labor', '审核通过', otherQuoter), true)
  assert.equal(laborActionAllowed(['super_admin'], 'increase_labor', '审核通过', otherQuoter), true)
  assert.equal(laborActionAllowed(['quoter'], 'update_labor', '老板审核', assigned), false)
  assert.equal(laborActionAllowed(['quoter'], 'increase_labor', '报价处理', assigned), false)
  assert.equal(laborActionAllowed(['labor_fee_reader'], 'save', '报价处理'), false)
  assert.equal(laborActionAllowed(['labor_fee_reader'], 'approve', '老板审核'), false)
  assert.equal(laborActionAllowed(new Set(['quoter', 'boss']), 'save', '报价处理'), true)
  assert.equal(laborActionAllowed(new Set(['quoter', 'boss']), 'approve', '老板审核'), true)
})

test('acting as quoter is not treated as super admin for update_labor', () => {
  assert.equal(
    laborActionAllowed(['quoter'], 'update_labor', '审核通过', {
      actorUnionId: 'on-super',
      assignedQuoterUnionId: 'on-quoter',
    }),
    false,
  )
  assert.equal(
    laborActionAllowed(['quoter'], 'update_labor', '审核通过', {
      actorUnionId: 'on-quoter',
      assignedQuoterUnionId: 'on-quoter',
    }),
    true,
  )
})

test('legacy labor can be edited by quoter after approval without changing normal rules', () => {
  assert.equal(laborEditAllowed(['quoter'], '审核通过', { legacyLaborId: 'legacy-1' }), true)
  assert.equal(laborEditAllowed(['quoter'], '退回跟单', { legacyLaborId: 'legacy-1' }), true)
  assert.equal(laborEditAllowed(['quoter'], '审核通过'), false)
  assert.equal(laborEditAllowed(['boss'], '审核通过', { legacyLaborId: 'legacy-1' }), false)
  assert.equal(laborEditAllowed(['labor_fee_reader'], '审核通过', { legacyLaborId: 'legacy-1' }), false)
})

test('labor transitions and Feishu fields never include final prices', () => {
  assert.deepEqual(laborTransition('submit_review', { laborStatus: '报价处理' }), { laborStatus: '老板审核' })
  assert.deepEqual(laborTransition('withdraw_review', { laborStatus: '老板审核' }), { laborStatus: '报价处理' })
  assert.deepEqual(laborTransition('approve', { laborStatus: '老板审核', contractStatus: '未下发' }), { laborStatus: '审核通过' })
  assert.deepEqual(laborTransition('approve', { laborStatus: '老板审核', contractStatus: null }), {
    laborStatus: '审核通过',
    contractStatus: '未下发',
  })
  assert.deepEqual(laborTransition('approve', { laborStatus: '老板审核', contractStatus: '' }), {
    laborStatus: '审核通过',
    contractStatus: '未下发',
  })
  assert.deepEqual(laborTransition('withdraw_approval', { laborStatus: '审核通过', contractStatus: '已下发' }), {
    laborStatus: '老板审核',
    contractStatus: '已撤回',
    clearExportedAt: true,
  })
  assert.deepEqual(laborTransition('approve', { laborStatus: '老板审核', contractStatus: '已下发' }), {
    laborStatus: '审核通过',
    contractStatus: '已变更',
  })
  assert.deepEqual(laborTransition('approve', { laborStatus: '老板审核', contractStatus: '已撤回' }), {
    laborStatus: '审核通过',
    contractStatus: '未下发',
    clearExportedAt: true,
  })
  assert.deepEqual(laborTransition('approve', { laborStatus: '老板审核', contractStatus: '已撤回', previouslyIssued: true }), {
    laborStatus: '审核通过',
    contractStatus: '已变更',
    clearExportedAt: true,
  })
  assert.deepEqual(laborTransition('return', { laborStatus: '老板审核' }), { laborStatus: '退回报价' })
  assert.deepEqual(laborTransition('return_to_follower', { laborStatus: '报价处理' }), { laborStatus: '退回跟单' })
  assert.deepEqual(laborTransition('update_labor', { laborStatus: '审核通过', laborType: '原始工费' }), {
    laborStatus: '报价处理',
    laborType: '更新工费',
    contractStatus: '已撤回',
    clearExportedAt: true,
  })
  assert.equal(laborTransition('save', { laborStatus: '报价处理' }), null)
  assert.equal(laborTransition('increase_labor', { laborStatus: '审核通过' }), null)
  assert.deepEqual(laborFeishuFields({ laborStatus: '审核通过' }), { 确认工费状态: '审核通过' })
  assert.deepEqual(laborFeishuFields({ laborStatus: '老板审核', contractStatus: '已撤回', clearExportedAt: true }), {
    确认工费状态: '老板审核',
    合同状态: '已撤回',
    合同导出时间: null,
  })
  assert.deepEqual(laborFeishuFields({ laborStatus: '报价处理', laborType: '更新工费' }), {
    确认工费状态: '报价处理',
    工费类型: '更新工费',
  })
  assert.equal(JSON.stringify(laborFeishuFields({ laborStatus: '审核通过', contractStatus: '已变更' })).includes('最终价格'), false)
  assert.equal(laborReasonRequired('return'), true)
  assert.equal(laborReasonRequired('return_to_follower'), true)
  assert.equal(laborReasonRequired('approve'), false)
  assert.equal(isLaborBatchAction('submit_review'), true)
  assert.equal(isLaborBatchAction('urgent'), true)
  assert.equal(isLaborBatchAction('withdraw_review'), true)
  assert.equal(isLaborBatchAction('withdraw_approval'), true)
  assert.equal(isLaborBatchAction('approve'), true)
  assert.equal(isLaborBatchAction('return'), true)
  assert.equal(isLaborBatchAction('return_to_follower'), true)
  assert.equal(isLaborBatchAction('update_labor'), false)
  assert.equal(isLaborBatchAction('increase_labor'), false)
  assert.equal(isLaborBatchAction('save'), false)
})

test('changing a dispatched contract amount marks it 已变更 only when the value changes', () => {
  assert.equal(contractStatusAfterFinalAmountChange('已下发', { finalPrice: '10.00', finalPlateFee: 2 }, { finalPrice: 10, finalPlateFee: '2.0' }), '已下发')
  assert.equal(contractStatusAfterFinalAmountChange('已下发', { finalPrice: '10', finalPlateFee: 2 }, { finalPrice: 11, finalPlateFee: 2 }), '已变更')
  assert.equal(contractStatusAfterFinalAmountChange('已变更', { finalPrice: 10, finalPlateFee: 2 }, { finalPrice: 11, finalPlateFee: 2 }), '已变更')
  assert.equal(contractStatusAfterFinalAmountChange('未下发', { finalPrice: 10, finalPlateFee: 2 }, { finalPrice: 11, finalPlateFee: 2 }), '未下发')
})

function laborRow(overrides: Partial<LaborQueryRow> = {}): LaborQueryRow {
  return {
    id: 'labor-1',
    production_quote_id: 'pq-1',
    feishu_record_id: 'rec-labor-1',
    production_record_id: 'prod-1',
    supplier_name: '测试供应商',
    labor_type: '原始工费',
    labor_status: '老板审核',
    contract_status: '未下发',
    quoter_union_id: 'on-quoter',
    quoter_name: '报价员',
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: null,
    final_price: null,
    final_plate_fee: null,
    urgent_at: null,
    sync_status: 'synced',
    updated_at: '2026-09-10T00:00:00.000Z',
    created_at: '2026-09-01T00:00:00.000Z',
    fields: {},
    ...overrides,
  }
}

function mockPool(row: LaborQueryRow, options?: {
  bossSaved?: boolean
  withdrawnFrom?: string
  previouslyIssued?: boolean
  lockedQuoterUnionId?: string
  currentRoles?: string[]
}) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('FROM role_assignments')) return { rows: (options?.currentRoles ?? ['super_admin']).map(code => ({ code, workspace: 'labor' })) }
      if (sql.includes('FROM permission_policies p')) return { rows: [{ role_code: params?.[1], workspace: 'labor' }] }
      // These cases exercise state changes on the existing contract. Missing
      // contracts and source invalidation use the dedicated approval fixtures.
      if (sql.includes('AS has_contract')) return { rows: [{ has_contract: true }] }
      if (sql.includes('FOR UPDATE OF pq, l')) {
        return {
          rows: [{
            labor_status: row.labor_status,
            payload: { fields: row.fields },
            labor_type: row.labor_type,
            contract_status: row.contract_status,
            feishu_record_id: row.feishu_record_id,
            production_record_id: row.production_record_id,
            production_quote_id: row.production_quote_id,
            effective_quoter_union_id: options?.lockedQuoterUnionId ?? row.quoter_union_id,
            urgent_at: row.urgent_at ?? null,
          }],
          rowCount: 1,
        }
      }
      if (sql.includes('UPDATE labor_fee_confirmations') && sql.includes('RETURNING urgent_at')) {
        let urgentAt = row.urgent_at ?? null
        if (sql.includes('SET urgent_at = now()') || params?.[2] === 'set') urgentAt = '2026-09-24T08:00:00.000Z'
        else if (params?.[2] === 'clear') urgentAt = null
        return { rows: [{ urgent_at: urgentAt }], rowCount: 1 }
      }
      if (sql.includes('AS exported')) return { rows: [{ exported: options?.previouslyIssued === true }], rowCount: 1 }
      if (sql.includes('SELECT EXISTS')) return { rows: [{ saved: options?.bossSaved === true }], rowCount: 1 }
      if (sql.includes('FROM labor_fee_confirmations l') && sql.includes('LIMIT 1')) return { rows: [row] }
      if (sql.includes("action IN ('labor.withdraw_approval', 'labor.update_labor'")) {
        const contractStatus = options?.withdrawnFrom ?? (options?.previouslyIssued ? '已下发' : null)
        return { rows: contractStatus ? [{ contract_status: contractStatus }] : [], rowCount: contractStatus ? 1 : 0 }
      }
      if (sql.includes('FOR UPDATE OF l')) return { rows: [{ feishu_record_id: row.feishu_record_id }], rowCount: 1 }
      if (sql.includes('FROM production_orders') && sql.includes('feishu_record_id')) {
        return { rows: row.production_record_id ? [{ id: 'po-1', feishu_record_id: row.production_record_id }] : [], rowCount: row.production_record_id ? 1 : 0 }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  return { pool: { connect: async () => client } as unknown as Pool, queries }
}

test('approve succeeds when final price and plate fee are null', async () => {
  const row = laborRow({ final_price: null, final_plate_fee: null, labor_status: '老板审核' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-boss', unionId: 'on-boss', name: '老板' },
    'approve',
    '',
  )
  assert.deepEqual(result, { status: '审核通过', laborType: '原始工费', contractStatus: '未下发', urgentAt: null })
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE') && sql.includes('final_price')), false)
  const productionUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))
  assert.equal(productionUpdate?.params?.[1], '审核通过')
  const fields = JSON.parse(String(productionUpdate?.params?.[4] ?? '{}')) as Record<string, string | number>
  assert.equal(fields.确认工费状态, '审核通过')
  assert.equal(typeof fields['老板已确认的时间'], 'number')
  assert.equal(Number.isInteger(fields['老板已确认的时间']), true)
  assert.ok(Number(fields['老板已确认的时间']) > 1e12)
  assert.ok(Math.abs(Number(fields['老板已确认的时间']) - Date.now()) < 5_000)
  assert.equal(fields['合同模块进入时间'], fields['老板已确认的时间'])
  assert.equal('最终价格' in fields, false)
  assert.equal('最终版费' in fields, false)
  assert.equal(fields.生产要求, '')
  const outbox = queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))
  assert.match(String(outbox?.params?.[3]), /^feishu\.new_quote\.status:labor-1:approve:老板审核:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  const outboxFields = (outbox?.params?.[2] as { fields?: Record<string, unknown> } | undefined)?.fields ?? {}
  assert.equal(outboxFields.确认工费状态, '审核通过')
  assert.equal('生产要求' in outboxFields, false)
  assert.equal('合同模块进入时间' in outboxFields, false)
  assert.equal(outboxFields['老板已确认的时间'], fields['老板已确认的时间'])
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.labor.save-record'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.labor.save-record'), false)
  const saveArchive = queries.find(({ sql }) => sql.includes('INSERT INTO labor_save_records'))
  assert.equal(saveArchive?.params?.[3], 'labor.approve.save')
  assert.equal(
    queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.production_order.update'),
    false,
  )
})

test('approve of a record with empty contract status writes 未下发', async () => {
  const row = laborRow({ contract_status: null })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-boss', unionId: 'on-boss', name: '老板' },
    'approve',
    '',
  )
  assert.equal(result.contractStatus, '未下发')
  const fields = JSON.parse(String(queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))?.params?.[4] ?? '{}')) as Record<string, string | number>
  assert.equal(fields.合同状态, '未下发')
  assert.equal(typeof fields['老板已确认的时间'], 'number')
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE supplier_contracts')), true)
})

test('approve of a dispatched contract marks 已变更', async () => {
  const row = laborRow({ contract_status: '已下发' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-boss', unionId: 'on-boss', name: '老板' },
    'approve',
    '',
  )
  assert.equal(result.contractStatus, '已变更')
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE supplier_contracts')), true)
  const fields = JSON.parse(String(queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))?.params?.[4] ?? '{}')) as Record<string, string | number>
  assert.equal(fields.合同状态, '已变更')
  assert.equal(typeof fields['老板已确认的时间'], 'number')
})

test('update_labor returns the original record to 报价处理 as 更新工费 and marks the contract withdrawn', async () => {
  const row = laborRow({ labor_status: '审核通过', labor_type: '原始工费' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' },
    'update_labor',
    '',
    { roles: ['quoter'] },
  )
  assert.deepEqual(result, { status: '报价处理', laborType: '更新工费', contractStatus: '已撤回', urgentAt: null })
  const productionUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))
  assert.equal(productionUpdate?.params?.[1], '报价处理')
  assert.equal(productionUpdate?.params?.[2], '更新工费')
  const fields = JSON.parse(String(productionUpdate?.params?.[4] ?? '{}')) as Record<string, string | number>
  assert.deepEqual(fields, { 确认工费状态: '报价处理', 工费类型: '更新工费', 合同状态: '已撤回', 合同导出时间: null })
  assert.equal('老板已确认的时间' in fields, false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('UPDATE supplier_contracts') && params?.[1] === '已撤回'), true)
  assert.equal(
    queries.some(({ sql, params }) => sql.includes('UPDATE production_orders') && sql.includes('SET workflow_status = $2') && params?.[1] === '工费确认中'),
    true,
  )
  assert.equal(
    JSON.parse(String(queries.find(({ sql }) => sql.includes('UPDATE production_orders') && sql.includes("'{fields}'"))?.params?.[1] ?? '{}'))['采购下单完成的时间'],
    null,
  )
  const outbox = queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))
  assert.match(String(outbox?.params?.[3]), /^feishu\.new_quote\.status:labor-1:update_labor:审核通过:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
})

test('approve after update_labor of an issued contract marks it 已变更', async () => {
  const row = laborRow({ labor_status: '老板审核', contract_status: '已撤回' })
  const { pool, queries } = mockPool(row, { previouslyIssued: true })
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-boss', unionId: 'on-boss', name: '老板' },
    'approve',
    '',
  )
  assert.equal(result.contractStatus, '已变更')
  assert.equal(
    queries.some(({ sql }) => sql.includes("action IN ('labor.withdraw_approval', 'labor.update_labor'")),
    true,
  )
})

for (const externalId of [null, '', '   ']) test(`updating local labor with ${JSON.stringify(externalId)} external link reuses the original record without external work`, async () => {
  const row = laborRow({ feishu_record_id: externalId, production_record_id: null, labor_status: '审核通过' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(pool, row, { userId: 'quoter', unionId: 'on-quoter', name: '报价员' }, 'update_labor', '', { roles: ['quoter'] })
  assert.equal(result.status, '报价处理')
  assert.equal(result.laborType, '更新工费')
  assert.equal(queries.some(q => /INSERT INTO (production_orders|production_quotes|labor_fee_confirmations)\b/.test(q.sql)), false)
  assert.equal(queries.some(q => q.sql.includes('INSERT INTO outbox_messages') || q.sql.includes('INSERT INTO jobs')), false)
  assert.equal(queries.find(q => q.sql.includes('UPDATE production_quotes'))?.params?.[0], row.production_quote_id)
  assert.equal(queries.find(q => q.sql.includes('UPDATE labor_fee_confirmations'))?.params?.[3], false)
})

test('updating labor rechecks current assignment after locking and retains the effective super admin exception', async () => {
  const row = laborRow({ labor_status: '审核通过' })
  const missingRoles = mockPool(row, { currentRoles: [] })
  await assert.rejects(applyLaborAction(missingRoles.pool, row, {
    userId: 'quoter', unionId: 'on-quoter', name: '报价员',
  }, 'update_labor', ''), /labor_action_forbidden/)
  assert.equal(missingRoles.queries.some(q => q.sql.startsWith('UPDATE') || q.sql.includes('INSERT INTO')), false)
  for (const roles of [['quoter'], ['design_dev'], ['super_admin']]) {
    const { pool, queries } = mockPool(row, { lockedQuoterUnionId: 'new-quoter' })
    const run = () => applyLaborAction(pool, row, {
      userId: 'quoter', unionId: 'on-quoter', name: '报价员', actingAsRole: roles[0],
    }, 'update_labor', '', { roles })
    if (roles[0] === 'super_admin') assert.equal((await run()).laborType, '更新工费')
    else {
      await assert.rejects(run(), /labor_action_forbidden/)
      assert.equal(queries.some(q => q.sql.startsWith('UPDATE') || q.sql.includes('INSERT INTO')), false)
      assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
    }
  }
})

test('design developer manually submits its local labor and records the review only at submission', async () => {
  const row = laborRow({ feishu_record_id: null, production_record_id: null, labor_status: '报价处理', quoter_union_id: 'on-dev' })
  assert.equal(laborActionAllowed(['design_dev'], 'submit_review', row.labor_status, {
    actorUnionId: 'on-dev', assignedQuoterUnionId: row.quoter_union_id,
  }), true)
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-dev', unionId: 'on-dev', name: '设计开发' },
    'submit_review',
    '',
  )
  assert.equal(result.status, '老板审核')
  assert.equal(queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))?.params?.[1], '老板审核')
  assert.equal(queries.find(({ sql }) => sql.includes('UPDATE labor_fee_confirmations'))?.params?.[1], '老板审核')
  const audits = queries.filter(({ sql, params }) => sql.includes('INSERT INTO audit_logs') && params?.[2] === 'labor.submit_review')
  assert.equal(audits.length, 1)
  assert.equal(audits[0]?.params?.[0], 'user-dev')
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE supplier_contracts')), false)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.new_quote.update'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.new_quote.update'), false)
})

test('local return_to_follower reopens the production supplier step without Feishu writeback', async () => {
  const row = laborRow({ feishu_record_id: null, production_record_id: 'po-local-1', labor_status: '报价处理' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' },
    'return_to_follower',
    '跟单资料不全',
  )
  assert.equal(result.status, '退回跟单')
  const workflowUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_orders') && sql.includes('SET workflow_status = $2'))
  assert.equal(workflowUpdate?.params?.[1], '待确认供应商')
  const follower = { salesPolicy: false, followerPolicy: true, isSuperAdmin: false, isSalesOwner: false, isAssignedFollower: true, workflowStatus: workflowUpdate!.params![1] as string }
  assert.equal(productionDetailFieldPermissions(follower).canEditFollowerFields, true)
  assert.doesNotThrow(() => assertProductionAttachmentsEditable(follower, ['cadImages']))
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.new_quote.update'")), false)
})

test('return_to_follower writes the required reason into comments', async () => {
  const row = laborRow({ labor_status: '报价处理' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' },
    'return_to_follower',
    '跟单资料不全',
  )
  assert.equal(result.status, '退回跟单')
  const comment = queries.find(({ sql }) => sql.includes('INSERT INTO labor_comments'))
  assert.equal(comment?.params?.[3], '跟单资料不全')
  assert.equal(comment?.params?.[4], 'return_to_follower')
  const workflowUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_orders') && sql.includes('SET workflow_status = $2'))
  assert.equal(workflowUpdate?.params?.[1], '工费确认中')
  const outbox = queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))
  assert.equal((outbox?.params?.[2] as { recordId?: string } | undefined)?.recordId, 'rec-labor-1')
  assert.equal((outbox?.params?.[2] as { fields?: Record<string, unknown> } | undefined)?.fields?.确认工费状态, '退回跟单')
})

test('withdraw_review returns 老板审核 to 报价处理 when the boss has not saved', async () => {
  const row = laborRow({ labor_status: '老板审核' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' },
    'withdraw_review',
    '',
  )
  assert.deepEqual(result, { status: '报价处理', laborType: '原始工费', contractStatus: '未下发', urgentAt: null })
  const productionUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))
  assert.equal(productionUpdate?.params?.[1], '报价处理')
  const fields = JSON.parse(String(productionUpdate?.params?.[4] ?? '{}')) as Record<string, string>
  assert.deepEqual(fields, { 确认工费状态: '报价处理' })
  const audit = queries.find(({ sql, params }) => sql.includes('INSERT INTO audit_logs') && params?.[2] === 'labor.withdraw_review')
  assert.equal(Boolean(audit), true)
  const saveArchive = queries.find(({ sql }) => sql.includes('INSERT INTO labor_save_records'))
  assert.equal(saveArchive?.params?.[3], 'labor.withdraw_review.save')
})

test('withdraw_approval returns 审核通过 to 老板审核 and clears contract export time', async () => {
  const row = laborRow({ labor_status: '审核通过', contract_status: '已下发' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-boss', unionId: 'on-boss', name: '老板' },
    'withdraw_approval',
    '',
  )
  assert.deepEqual(result, { status: '老板审核', laborType: '原始工费', contractStatus: '已撤回', urgentAt: null })
  const productionUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))
  assert.equal(productionUpdate?.params?.[1], '老板审核')
  const fields = JSON.parse(String(productionUpdate?.params?.[4] ?? '{}')) as Record<string, string | null>
  assert.deepEqual(fields, { 确认工费状态: '老板审核', 合同状态: '已撤回', 合同导出时间: null })
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE supplier_contracts')), true)
  const contractUpdate = queries.find(({ sql }) => sql.includes('UPDATE supplier_contracts'))
  assert.equal(contractUpdate?.params?.[1], '已撤回')
  const audit = queries.find(({ sql, params }) => sql.includes('INSERT INTO audit_logs') && params?.[2] === 'labor.withdraw_approval')
  assert.equal(Boolean(audit), true)
  const saveArchive = queries.find(({ sql }) => sql.includes('INSERT INTO labor_save_records'))
  assert.equal(saveArchive?.params?.[3], 'labor.withdraw_approval.save')
  const productionOrderUpdate = queries.find(({ sql }) => sql.includes('UPDATE production_orders') && sql.includes("'{fields}'"))
  assert.equal(JSON.parse(String(productionOrderUpdate?.params?.[1] ?? '{}'))['采购下单完成的时间'], null)
  assert.equal(
    queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.production_order.update'),
    true,
  )
})

test('approve of a withdrawn contract that was never issued returns to 未下发', async () => {
  const row = laborRow({ labor_status: '老板审核', contract_status: '已撤回' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-boss', unionId: 'on-boss', name: '老板' },
    'approve',
    '',
  )
  assert.equal(result.status, '审核通过')
  assert.equal(result.contractStatus, '未下发')
  const fields = JSON.parse(String(queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))?.params?.[4] ?? '{}')) as Record<string, string | number | null>
  assert.equal(fields.确认工费状态, '审核通过')
  assert.equal(fields.合同状态, '未下发')
  assert.equal(fields.合同导出时间, null)
  assert.equal(typeof fields['老板已确认的时间'], 'number')
  const contractUpdate = queries.find(({ sql }) => sql.includes('UPDATE supplier_contracts'))
  assert.equal(contractUpdate?.params?.[1], '未下发')
  assert.equal(
    queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.production_order.update'),
    true,
  )
})

test('approve after withdrawing an issued contract marks it 已变更', async () => {
  const row = laborRow({ labor_status: '老板审核', contract_status: '已撤回' })
  const { pool, queries } = mockPool(row, { withdrawnFrom: '已下发' })
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-boss', unionId: 'on-boss', name: '老板' },
    'approve',
    '',
  )
  assert.equal(result.contractStatus, '已变更')
  const fields = JSON.parse(String(queries.find(({ sql }) => sql.includes('UPDATE production_quotes'))?.params?.[4] ?? '{}')) as Record<string, string | number | null>
  assert.equal(fields.合同状态, '已变更')
  assert.equal(fields.合同导出时间, null)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE supplier_contracts') && sql.includes('SET status = $2')), true)
})

test('withdraw_review rejects when the boss saved after the last submit', async () => {
  const row = laborRow({ labor_status: '老板审核' })
  const { pool, queries } = mockPool(row, { bossSaved: true })
  await assert.rejects(
    () => applyLaborAction(pool, row, { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' }, 'withdraw_review', ''),
    /labor_boss_already_saved/,
  )
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE production_quotes')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages')), false)
})

test('rejects a stale lock when the row status no longer matches the action', async () => {
  const requested = laborRow({ labor_status: '老板审核' })
  const { pool, queries } = mockPool(laborRow({ labor_status: '报价处理' }))
  await assert.rejects(
    () => applyLaborAction(pool, requested, { userId: 'user-boss', unionId: 'on-boss', name: '老板' }, 'approve', ''),
    /invalid_labor_action/,
  )
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE production_quotes')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages')), false)
})

test('urgent marks 老板审核 without changing status or writing Feishu outbox', async () => {
  const row = laborRow({ labor_status: '老板审核' })
  const { pool, queries } = mockPool(row)
  const result = await applyLaborAction(
    pool,
    row,
    { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' },
    'urgent',
    '',
  )
  assert.deepEqual(result, { status: '老板审核', laborType: '原始工费', contractStatus: '未下发', urgentAt: '2026-09-24T08:00:00.000Z' })
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE production_quotes')), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages')), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO audit_logs') && params?.[2] === 'labor.urgent'), true)
})

test('urgent rejects when the last mark is within one hour', async () => {
  const row = laborRow({ labor_status: '老板审核', urgent_at: new Date().toISOString() })
  const { pool, queries } = mockPool(row)
  await assert.rejects(
    () => applyLaborAction(pool, row, { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' }, 'urgent', ''),
    /labor_urgent_too_soon/,
  )
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE labor_fee_confirmations')), false)
})

test('submit_review with urgent sets urgent_at; plain submit_review clears it', async () => {
  const row = laborRow({ labor_status: '报价处理' })
  const marked = mockPool(row)
  const urgentResult = await applyLaborAction(
    marked.pool,
    row,
    { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' },
    'submit_review',
    '',
    { urgent: true },
  )
  assert.equal(urgentResult.status, '老板审核')
  assert.equal(urgentResult.urgentAt, '2026-09-24T08:00:00.000Z')
  const setCall = marked.queries.find(({ sql, params }) => sql.includes('UPDATE labor_fee_confirmations') && params?.[2] === 'set')
  assert.equal(Boolean(setCall), true)

  const cleared = mockPool(row)
  const plain = await applyLaborAction(
    cleared.pool,
    row,
    { userId: 'user-quoter', unionId: 'on-quoter', name: '报价员' },
    'submit_review',
    '',
  )
  assert.equal(plain.status, '老板审核')
  assert.equal(plain.urgentAt, null)
  const clearCall = cleared.queries.find(({ sql, params }) => sql.includes('UPDATE labor_fee_confirmations') && params?.[2] === 'clear')
  assert.equal(Boolean(clearCall), true)
})
