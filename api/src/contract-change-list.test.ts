import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import {
  canBatchUpdateLaborFinalResults,
  laborDetailRowsEditAllowed,
  laborFieldsSaveAllowed,
  laborFinalAmountsEditAllowed,
  laborRequirementsEditAllowed,
} from '../../shared/labor-actions.js'
import {
  diffLaborDetailRowsChanges,
  diffLaborFinalAmountChanges,
  diffProductionContractChanges,
  enqueueLaborContractChangeNotifications,
  enqueueProductionContractChangeNotifications,
  filterChangesForSales,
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
  })
  assert.equal(recipients.includes('u-sales'), false)
  assert.deepEqual(recipients.sort(), ['u-follower', 'u-p1', 'u-p2', 'u-quoter'])
})

test('labor workspace permission split: quoter edits detail rows anytime, boss edits final amounts anytime, approved requirements remain locked', () => {
  const assignedQuoter = { actorUnionId: 'u-q', assignedQuoterUnionId: 'u-q' }
  const otherQuoter = { actorUnionId: 'u-other', assignedQuoterUnionId: 'u-q' }

  // Quoter can edit detail rows even after 审核通过 or 老板审核, ONLY for own assigned order.
  for (const status of ['报价处理', '退回报价', '老板审核', '审核通过', '退回跟单']) {
    assert.equal(laborDetailRowsEditAllowed(['quoter'], status, assignedQuoter), true, `quoter detail ${status}`)
    assert.equal(laborDetailRowsEditAllowed(['quoter'], status, otherQuoter), false, `other quoter detail ${status}`)
  }
  // Quoter CANNOT edit final price / final plate fee or requirements after 审核通过.
  assert.equal(laborFinalAmountsEditAllowed(['quoter'], '审核通过', assignedQuoter), false)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '审核通过', ['最终价格'], assignedQuoter), false)
  assert.equal(laborFieldsSaveAllowed(['quoter'], '审核通过', ['最终版费'], assignedQuoter), false)
  assert.equal(laborRequirementsEditAllowed(['quoter'], '审核通过', assignedQuoter), false)
  assert.equal(canBatchUpdateLaborFinalResults(['quoter'], '审核通过'), false)

  // Boss can edit final price and final plate fee anytime across boss-visible statuses (including 审核通过).
  for (const status of ['老板审核', '审核通过', '退回报价', '退回跟单']) {
    assert.equal(laborFinalAmountsEditAllowed(['boss'], status), true, `boss final ${status}`)
    assert.equal(laborFieldsSaveAllowed(['boss'], status, ['最终价格', '最终版费']), true, `boss fields ${status}`)
    assert.equal(canBatchUpdateLaborFinalResults(['boss'], status), true, `boss batch ${status}`)
  }
  // Boss CANNOT edit detail rows or requirements after 审核通过.
  assert.equal(laborDetailRowsEditAllowed(['boss'], '审核通过'), false)
  assert.equal(laborRequirementsEditAllowed(['boss'], '审核通过'), false)
  assert.equal(laborFieldsSaveAllowed(['boss'], '审核通过', ['生产要求']), false)
  assert.equal(laborFieldsSaveAllowed(['boss'], '审核通过', ['最终价格', '生产要求']), false)
  assert.equal(laborFieldsSaveAllowed(['super_admin'], '审核通过', ['生产要求']), false)
})

test('enqueueLaborContractChangeNotifications notifies quoter, boss, follower, purchaser and operator self, excluding salesperson', async () => {
  const inserted: Array<{ recipient: string; body: string; actionUrl: string }> = []
  let seq = 0
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes("r.code = 'boss'")) return { rows: [{ feishu_union_id: 'u-boss' }] }
      if (sql.includes('INSERT INTO notifications')) {
        seq += 1
        inserted.push({
          recipient: String(params?.[0] ?? ''),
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
  assert.match(inserted.find((item) => item.recipient === 'u-purchaser')!.actionUrl, /supplier-contracts/)
  assert.match(inserted.find((item) => item.recipient === 'u-follower')!.actionUrl, /production-orders/)
  assert.match(inserted.find((item) => item.recipient === 'u-quoter')!.actionUrl, /labor-fee/)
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
