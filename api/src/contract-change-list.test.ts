import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import {
  canBatchUpdateLaborFinalResults,
  laborFieldsSaveAllowed,
  laborRequirementsEditAllowed,
} from '../../shared/labor-actions.js'
import {
  diffLaborDetailRowsChanges,
  diffLaborFinalAmountChanges,
  diffProductionContractChanges,
  enqueueLaborContractChangeNotifications,
  enqueueProductionContractChangeNotifications,
  filterChangesForSales,
  shouldNotifyContractContentChange,
} from './contract-change-list.js'
import { syncProductionContractChangesToLinkedChain } from './production-contract-sync.js'

const config = loadConfig({
  NODE_ENV: 'test',
  PUBLIC_BASE_URL: 'https://aibj.example.com',
  WEB_BASE_URL: 'https://aibj.example.com',
})

test('diffProductionContractChanges captures all 16 contract-impacting fields and flags supplier as sensitive for sales', () => {
  const before = {
    orderType: '样品',
    payload: {
      productImages: [{ asset_id: 'p1', name: 'old-prod.png' }],
      mabangOrder: 'MB-001',
      cadImages: [{ asset_id: 'c1', name: 'old-cad.png' }],
      finalConfirmationImages: [{ asset_id: 'f1', name: 'old-final.png' }],
      followerSku: 'SKU-OLD',
      followerRequirements: '旧生产要求',
      orderQuantity: 5,
      supplier: '原供应商',
      salePrice: 100,
      saleCurrency: 'USD',
      customerVersionFee: 200,
      material: 'S925',
      style: '戒指',
      gramWeight: 3.5,
      castingWeight: 2.1,
      remark: '旧备注',
    },
  }
  const after = {
    orderType: '大货',
    payload: {
      productImages: [{ asset_id: 'p1', name: 'old-prod.png' }, { asset_id: 'p2', name: 'new-prod.png' }],
      mabangOrder: 'MB-002',
      cadImages: [{ asset_id: 'c2', name: 'new-cad.png' }],
      finalConfirmationImages: [{ asset_id: 'f2', name: 'new-final.png' }],
      followerSku: 'SKU-NEW',
      followerRequirements: '新生产要求',
      orderQuantity: 20,
      supplier: '新供应商',
      salePrice: 120,
      saleCurrency: 'USD',
      customerVersionFee: 300,
      material: '18K',
      style: '项链',
      gramWeight: 4.2,
      castingWeight: 3.0,
      remark: '新备注',
    },
  }
  const changes = diffProductionContractChanges(before, after)
  assert.equal(changes.length, 16)
  const supplierChange = changes.find((item) => item.fieldKey === 'supplier')
  assert.ok(supplierChange)
  assert.equal(supplierChange.sensitiveForSales, true)
  assert.equal(supplierChange.beforeText, '原供应商')
  assert.equal(supplierChange.afterText, '新供应商')

  const salesChanges = filterChangesForSales(changes)
  assert.equal(salesChanges.length, 15)
  assert.equal(salesChanges.some((item) => item.fieldKey === 'supplier'), false)
})

test('enqueueProductionContractChangeNotifications hides supplier from salesperson and notifies both old and new purchasers', async () => {
  const insertedNotifications: Array<{ recipient: string; title: string; body: string; type: string }> = []
  const enqueuedJobs: Array<{ jobType: string; payload: unknown }> = []
  let seq = 0
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('INSERT INTO notifications')) {
        seq += 1
        insertedNotifications.push({
          recipient: String(params?.[0] ?? ''),
          type: String(params?.[1] ?? ''),
          title: String(params?.[2] ?? ''),
          body: String(params?.[3] ?? ''),
        })
        return { rows: [{ id: `notif-${seq}` }] }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: `outbox-${seq}` }] }
      if (sql.includes('INSERT INTO jobs')) {
        enqueuedJobs.push({ jobType: String(params?.[1] ?? ''), payload: params?.[2] })
        return { rows: [{ id: `job-${seq}` }] }
      }
      return { rows: [] }
    },
  }

  const changes = diffProductionContractChanges(
    { orderType: '样品', payload: { supplier: '供应商A', orderQuantity: 5 } },
    { orderType: '样品', payload: { supplier: '供应商B', orderQuantity: 10 } },
  )

  await enqueueProductionContractChangeNotifications(client, config, {
    orderId: 'order-1',
    changes,
    operatorUnionId: 'u-follower',
    operatorName: '林跟单',
    eventKey: 'evt-1',
    salespersonUnionId: 'u-sales',
    followerUnionId: 'u-follower',
    quoterUnionId: 'u-quoter',
    beforePurchaserUnionId: 'u-purchaser-old',
    afterPurchaserUnionId: 'u-purchaser-new',
    beforeSupplierName: '供应商A',
    afterSupplierName: '供应商B',
    beforeContractStatus: '已下发',
    afterContractStatus: '已变更',
  })

  // Recipients: follower (operator self included), quoter, old purchaser, new purchaser, and sales (filtered).
  const byRecipient = new Map(insertedNotifications.map((item) => [item.recipient, item]))
  assert.deepEqual(
    [...byRecipient.keys()].sort(),
    ['u-follower', 'u-purchaser-new', 'u-purchaser-old', 'u-quoter', 'u-sales'],
  )
  assert.equal(enqueuedJobs.length, 5)
  assert.ok(enqueuedJobs.every((job) => job.jobType === 'feishu.notification.production.text'))

  // Full recipients see supplier change and contract status transition.
  for (const id of ['u-follower', 'u-quoter', 'u-purchaser-old', 'u-purchaser-new']) {
    const notice = byRecipient.get(id)!
    assert.match(notice.body, /供应商：供应商A → 供应商B/)
    assert.match(notice.body, /下单数量：5 → 10/)
    assert.match(notice.body, /合同状态：已下发供应商 → 合同已变更（待重新下发）/)
  }

  // Salesperson sees orderQuantity change ONLY, with ZERO supplier information.
  const salesNotice = byRecipient.get('u-sales')!
  assert.match(salesNotice.body, /下单数量：5 → 10/)
  assert.doesNotMatch(salesNotice.body, /供应商/)
  assert.doesNotMatch(salesNotice.body, /供应商A|供应商B/)
})

test('enqueueProductionContractChangeNotifications skips salesperson completely when only supplier changed', async () => {
  const recipients: string[] = []
  let seq = 0
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('INSERT INTO notifications')) {
        seq += 1
        recipients.push(String(params?.[0] ?? ''))
        return { rows: [{ id: `notif-${seq}` }] }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: `outbox-${seq}` }] }
      return { rows: [] }
    },
  }
  const changes = diffProductionContractChanges(
    { orderType: '大货', payload: { supplier: '旧厂' } },
    { orderType: '大货', payload: { supplier: '新厂' } },
  )
  await enqueueProductionContractChangeNotifications(client, config, {
    orderId: 'order-2',
    changes,
    operatorUnionId: 'u-follower',
    operatorName: '林跟单',
    eventKey: 'evt-2',
    salespersonUnionId: 'u-sales',
    followerUnionId: 'u-follower',
    quoterUnionId: 'u-quoter',
    beforePurchaserUnionId: 'u-p1',
    afterPurchaserUnionId: 'u-p2',
    beforeContractStatus: '已下发',
  })
  assert.equal(recipients.includes('u-sales'), false)
  assert.deepEqual(recipients.sort(), ['u-follower', 'u-p1', 'u-p2', 'u-quoter'])
})

test('production first fill without a contract or before contract issuance does not send a change notification', async () => {
  const calls: string[] = []
  const client = {
    query: async (sql: string) => {
      calls.push(sql)
      return { rows: [] }
    },
  } as unknown as Parameters<typeof enqueueProductionContractChangeNotifications>[0]
  const changes = diffProductionContractChanges(
    { orderType: '大货', payload: { supplier: '' } },
    { orderType: '大货', payload: { supplier: '骏诚' } },
  )

  for (const beforeContractStatus of [null, '', '未下发', '未下发供应商']) {
    const ids = await enqueueProductionContractChangeNotifications(client, config, {
      orderId: 'order-first-fill',
      changes,
      operatorUnionId: 'u-follower',
      operatorName: '跟单员',
      eventKey: 'first-fill',
      followerUnionId: 'u-follower',
      beforeContractStatus,
      afterContractStatus: beforeContractStatus,
    })
    assert.deepEqual(ids, [])
  }

  assert.deepEqual(calls, [])
})

test('production changes on issued, changed or withdrawn contracts still notify recipients', async () => {
  const recipients: string[] = []
  let sequence = 0
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('INSERT INTO notifications')) {
        sequence += 1
        recipients.push(String(params?.[0] ?? ''))
        return { rows: [{ id: `production-notif-${sequence}` }] }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: `production-outbox-${sequence}` }] }
      return { rows: [] }
    },
  }
  const changes = diffProductionContractChanges(
    { orderType: '大货', payload: { supplier: '旧厂' } },
    { orderType: '大货', payload: { supplier: '新厂' } },
  )

  for (const [beforeContractStatus, afterContractStatus] of [['已下发', '已变更'], ['已变更', '已变更'], ['已撤回', '已撤回']]) {
    const ids = await enqueueProductionContractChangeNotifications(client, config, {
      orderId: 'order-issued',
      changes,
      operatorUnionId: 'u-follower',
      operatorName: '跟单员',
      eventKey: `change-${beforeContractStatus}`,
      followerUnionId: 'u-follower',
      beforeContractStatus,
      afterContractStatus,
    })
    assert.equal(ids.length, 1, beforeContractStatus)
  }

  assert.deepEqual(recipients, ['u-follower', 'u-follower', 'u-follower'])
})

test('labor workspace permissions stay within each role stage and approved requirements remain locked', () => {
  const assignedQuoter = { actorUnionId: 'u-q', assignedQuoterUnionId: 'u-q' }
  const otherQuoter = { actorUnionId: 'u-other', assignedQuoterUnionId: 'u-q' }

  // Quoter can edit while quoting or returned, only for the own assigned order.
  for (const status of ['报价处理', '退回报价']) {
    assert.equal(laborFieldsSaveAllowed(['quoter'], status, ['工费'], assignedQuoter), true, `quoter detail ${status}`)
    assert.equal(laborFieldsSaveAllowed(['quoter'], status, ['工费'], otherQuoter), false, `other quoter detail ${status}`)
  }
  for (const status of ['老板审核', '审核通过', '退回跟单']) {
    assert.equal(laborFieldsSaveAllowed(['quoter'], status, ['工费'], assignedQuoter), false, `quoter locked ${status}`)
  }
  // Quoter CANNOT edit final price / final plate fee or requirements after 审核通过.
  assert.equal(laborFieldsSaveAllowed(['quoter'], '审核通过', ['最终价格'], assignedQuoter), false)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '审核通过', ['最终版费'], assignedQuoter), false)
  assert.equal(laborRequirementsEditAllowed(['quoter'], '审核通过', assignedQuoter), false)
  assert.equal(canBatchUpdateLaborFinalResults(['quoter'], '审核通过'), false)

  // Boss can edit final price and final plate fee only during 老板审核.
  assert.equal(laborFieldsSaveAllowed(['boss'], '老板审核', ['最终价格', '最终版费']), true)
  assert.equal(canBatchUpdateLaborFinalResults(['boss'], '老板审核'), true)
  for (const status of ['审核通过', '退回报价', '退回跟单']) {
    assert.equal(laborFieldsSaveAllowed(['boss'], status, ['最终价格', '最终版费']), false, `boss locked ${status}`)
    assert.equal(canBatchUpdateLaborFinalResults(['boss'], status), false, `boss batch locked ${status}`)
  }
  // Boss CANNOT edit detail rows or requirements after 审核通过.
  assert.equal(laborFieldsSaveAllowed(['boss'], '审核通过', ['工费']), false)
  assert.equal(laborRequirementsEditAllowed(['boss'], '审核通过'), false)
  assert.equal(laborFieldsSaveAllowed(['boss'], '审核通过', ['生产要求']), false)
  assert.equal(laborFieldsSaveAllowed(['boss'], '审核通过', ['最终价格', '生产要求']), false)
  assert.equal(laborFieldsSaveAllowed(['super_admin'], '审核通过', ['生产要求']), false)
})

test('enqueueLaborContractChangeNotifications notifies quoter, boss, follower, purchaser and operator self, excluding salesperson', async () => {
  const inserted: Array<{ recipient: string; type: string; body: string; actionUrl: string }> = []
  let seq = 0
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes("r.code = 'boss'")) return { rows: [{ feishu_union_id: 'u-boss' }] }
      if (sql.includes('FROM supplier_contracts') && sql.includes('WHERE production_quote_id = $1')) {
        return { rows: [{ id: 'contract-1' }] }
      }
      if (sql.includes('INSERT INTO notifications')) {
        seq += 1
        inserted.push({
          recipient: String(params?.[0] ?? ''),
          type: String(params?.[1] ?? ''),
          body: String(params?.[3] ?? ''),
          actionUrl: String(params?.[6] ?? ''),
        })
        return { rows: [{ id: `labor-notif-${seq}` }] }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: `labor-outbox-${seq}` }] }
      return { rows: [] }
    },
  }

  const detailChanges = diffLaborDetailRowsChanges(
    [{ groupKey: '基础工费', unitPrice: '3', quantity: '1', subtotal: '3' }],
    [{ groupKey: '基础工费', unitPrice: '5', quantity: '1', subtotal: '5' }],
    '2.0',
    '2.5',
  )
  assert.equal(detailChanges.length, 2)
  assert.match(detailChanges[0].fieldLabel, /工费明细（基础工费）/)

  const amountChanges = diffLaborFinalAmountChanges(
    { finalPrice: '12', finalPlateFee: '100' },
    { finalPrice: '15', finalPlateFee: '150' },
  )
  assert.equal(amountChanges.length, 2)

  await enqueueLaborContractChangeNotifications(client, config, {
    laborId: 'labor-1',
    productionQuoteId: 'pq-1',
    contractId: 'contract-1',
    productionOrderId: 'po-1',
    sourceLabel: '老板已修改最终价格/最终版费',
    changes: amountChanges,
    operatorUnionId: 'u-boss',
    operatorName: '吴老板',
    eventKey: 'evt-labor-1',
    quoterUnionId: 'u-quoter',
    followerUnionId: 'u-follower',
    laborStatus: '审核通过',
    purchaserUnionIds: ['u-purchaser'],
    supplierNames: ['甲厂'],
    beforeContractStatus: '已下发',
    afterContractStatus: '已变更',
  })

  const recipients = inserted.map((item) => item.recipient).sort()
  assert.deepEqual(recipients, ['u-boss', 'u-follower', 'u-purchaser', 'u-quoter'])
  for (const item of inserted) {
    assert.match(item.body, /最终价格：¥12 → ¥15/)
    assert.match(item.body, /最终版费：¥100 → ¥150/)
    assert.match(item.body, /合同状态：已下发供应商 → 合同已变更（待重新下发）/)
  }
  assert.equal(inserted.find((item) => item.recipient === 'u-purchaser')!.type, 'contract.status_changed')
  assert.match(inserted.find((item) => item.recipient === 'u-purchaser')!.actionUrl, /supplier-contracts\/contract-1$/)
  assert.equal(inserted.find((item) => item.recipient === 'u-follower')!.type, 'production.contract_changed')
  assert.match(inserted.find((item) => item.recipient === 'u-follower')!.actionUrl, /production-orders\/po-1$/)
  assert.equal(inserted.find((item) => item.recipient === 'u-quoter')!.type, 'labor.contract_changed')
  assert.match(inserted.find((item) => item.recipient === 'u-quoter')!.actionUrl, /labor-fee\/labor-1$/)
})

test('labor first fill before the contract is issued does not send a change notification', async () => {
  assert.equal(shouldNotifyContractContentChange('未下发'), false)
  assert.equal(shouldNotifyContractContentChange(''), false)
  assert.equal(shouldNotifyContractContentChange(null), false)
  assert.equal(shouldNotifyContractContentChange('已下发'), true)
  assert.equal(shouldNotifyContractContentChange('已撤回'), true)

  const calls: string[] = []
  const client = {
    query: async (sql: string) => {
      calls.push(sql)
      return { rows: [] }
    },
  } as unknown as Parameters<typeof enqueueLaborContractChangeNotifications>[0]
  const ids = await enqueueLaborContractChangeNotifications(client, config, {
    laborId: 'labor-first-fill',
    productionQuoteId: 'pq-first-fill',
    sourceLabel: '报价员已修改工费明细',
    changes: diffLaborDetailRowsChanges([], [{ groupKey: '基础工费', unitPrice: '5', quantity: '1', subtotal: '5' }]),
    operatorUnionId: 'u-quoter',
    operatorName: '黄晴晴',
    eventKey: 'detail:v1',
    quoterUnionId: 'u-quoter',
    laborStatus: '老板审核',
    beforeContractStatus: '未下发',
    afterContractStatus: '未下发',
  })

  assert.deepEqual(ids, [])
  assert.deepEqual(calls, [])
})

test('withdrawn contracts stay openable for purchasers while labor is being revised', async () => {
  const inserted: Array<{ recipient: string; type: string; actionUrl: string }> = []
  let seq = 0
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes("r.code = 'boss'")) return { rows: [{ feishu_union_id: 'u-boss' }] }
      if (sql.includes('FROM supplier_contracts') && sql.includes('WHERE production_quote_id = $1')) {
        return { rows: [{ id: 'contract-pending' }] }
      }
      if (sql.includes('INSERT INTO notifications')) {
        seq += 1
        inserted.push({
          recipient: String(params?.[0] ?? ''),
          type: String(params?.[1] ?? ''),
          actionUrl: String(params?.[6] ?? ''),
        })
        return { rows: [{ id: `labor-notif-${seq}` }] }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: `labor-outbox-${seq}` }] }
      return { rows: [] }
    },
  }

  await enqueueLaborContractChangeNotifications(client, config, {
    laborId: 'labor-pending',
    productionQuoteId: 'pq-pending',
    productionOrderId: 'po-pending',
    sourceLabel: '报价员已修改工费明细',
    changes: diffLaborFinalAmountChanges(
      { finalPrice: '37.7', finalPlateFee: '' },
      { finalPrice: '38.7', finalPlateFee: '' },
    ),
    operatorUnionId: 'u-quoter',
    operatorName: '黄晴晴',
    eventKey: 'detail:pending',
    quoterUnionId: 'u-quoter',
    followerUnionId: 'u-follower',
    laborStatus: '报价处理',
    purchaserUnionIds: ['u-purchaser'],
    supplierNames: ['骏诚'],
    beforeContractStatus: '已撤回',
    afterContractStatus: '已撤回',
  })

  assert.deepEqual(inserted.map((item) => item.recipient).sort(), ['u-boss', 'u-follower', 'u-purchaser', 'u-quoter'])
  assert.equal(inserted.find((item) => item.recipient === 'u-purchaser')!.type, 'contract.status_changed')
  assert.match(inserted.find((item) => item.recipient === 'u-purchaser')!.actionUrl, /supplier-contracts\/contract-pending$/)
})

test('syncProductionContractChangesToLinkedChain keeps labor_status unchanged and flips issued contract to 已变更', async () => {
  const executed: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      executed.push({ sql, params })
      if (sql.includes('FROM production_quotes pq')) {
        return {
          rows: [{
            quote_id: 'pq-1',
            feishu_record_id: null,
            labor_id: 'labor-1',
            contract_id: 'contract-1',
            labor_status: '审核通过',
            contract_status: '已下发',
            quoter_union_id: 'u-quoter',
            supplier_name: '原供应商',
            purchaser_union_id: 'u-p-old',
          }],
        }
      }
      return { rows: [] }
    },
  }

  const changes = diffProductionContractChanges(
    { orderType: '大货', payload: { supplier: '原供应商', orderQuantity: 10 } },
    { orderType: '大货', payload: { supplier: '新供应商', orderQuantity: 25 } },
  )
  const sync = await syncProductionContractChangesToLinkedChain(client, undefined, {
    orderId: 'po-1',
    orderType: '大货',
    beforePayload: { supplier: '原供应商', purchaserUnionId: 'u-p-old', orderQuantity: 10 },
    afterPayload: { supplier: '新供应商', purchaserUnionId: 'u-p-new', purchaserName: '新采购', orderQuantity: 25 },
    changes,
  })

  assert.equal(sync.beforeContractStatus, '已下发')
  assert.equal(sync.afterContractStatus, '已变更')
  assert.equal(sync.beforePurchaserUnionId, 'u-p-old')
  assert.equal(sync.afterPurchaserUnionId, 'u-p-new')

  const updateQuote = executed.find((entry) => entry.sql.includes('UPDATE production_quotes'))!
  assert.doesNotMatch(updateQuote.sql, /labor_status/)
  assert.equal(updateQuote.params?.[1], '新供应商')
  assert.equal(updateQuote.params?.[2], 'u-p-new')
  assert.equal(updateQuote.params?.[3], '已变更')

  const updateContract = executed.find((entry) => entry.sql.includes('UPDATE supplier_contracts'))!
  assert.equal(updateContract.params?.[1], '新供应商')
  assert.equal(updateContract.params?.[2], 'u-p-new')
  assert.equal(updateContract.params?.[3], '已变更')
})
