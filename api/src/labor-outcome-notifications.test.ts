import assert from 'node:assert/strict'
import test from 'node:test'
import { enqueueLaborOutcomeNotifications, enqueueLaborSuccessFeishu } from './labor-outcome-notifications.js'

function mockPool(rows: Array<Record<string, unknown>> = [{ id: 'audit-1' }]) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  return {
    calls,
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (/FROM audit_logs/.test(sql)) return { rows }
      return { rows: [{ id: `row-${calls.length}` }] }
    },
  } as unknown as { calls: typeof calls; query: import('pg').Pool['query'] }
}

test('enqueueLaborOutcomeNotifications writes Feishu jobs except the operator', async () => {
  const pool = mockPool()
  await enqueueLaborOutcomeNotifications(pool, {
    kind: 'approve',
    operatorUnionId: 'boss-1',
    operatorName: '老板甲',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    recipientUnionIds: ['boss-1', 'quoter-1', ''],
  })
  const notifications = pool.calls.filter((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]!.values?.[0], 'quoter-1')
  assert.equal(notifications[0]!.values?.[1], 'labor.approve')
  assert.equal(notifications[0]!.values?.[2], '工费已确认')
  assert.equal(notifications[0]!.values?.[3], '老板甲 已审核通过工费。')
  assert.equal(notifications[0]!.values?.[6], 'labor.approve:labor-1:audit-1:quoter-1')
  assert.equal(pool.calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.approve'), true)
})

test('return notifications include the reason and skip empty action urls', async () => {
  const pool = mockPool()
  await enqueueLaborOutcomeNotifications(pool, {
    kind: 'return',
    operatorUnionId: 'boss-1',
    operatorName: '老板甲',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    recipientUnionIds: ['quoter-1'],
    reason: '工费偏高',
  })
  const notification = pool.calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notification?.values?.[1], 'labor.return')
  assert.equal(notification?.values?.[2], '工费已退回')
  assert.equal(notification?.values?.[3], '老板甲 已退回工费。\n原因：工费偏高')
  assert.equal(pool.calls.some((item) => item.values?.[1] === 'feishu.notification.labor.return'), true)

  const empty = mockPool()
  await enqueueLaborOutcomeNotifications(empty, {
    kind: 'return_to_follower',
    operatorUnionId: 'boss-1',
    laborId: 'labor-1',
    actionUrl: '',
    recipientUnionIds: ['follower-1'],
    reason: '缺图',
  })
  assert.equal(empty.calls.length, 0)
})

test('enqueueLaborSuccessFeishu sends approve to the quoter and contract to the purchaser', async () => {
  const pool = mockPool()
  assert.equal(await enqueueLaborSuccessFeishu(pool, {
    action: 'approve',
    operatorUnionId: 'boss-1',
    operatorName: '老板甲',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['quoter-1'],
    purchaserUnionId: 'purchaser-1',
    contractActionUrl: 'http://127.0.0.1:5174/supplier-contracts/recv-1',
  }), true)
  const types = pool.calls.filter((item) => item.sql.includes('INSERT INTO notifications')).map((item) => item.values?.[1])
  assert.deepEqual(types, ['labor.approve', 'labor.supplier_contract'])
  const contract = pool.calls.find((item) => item.values?.[1] === 'labor.supplier_contract')
  assert.equal(contract?.values?.[0], 'purchaser-1')
  assert.equal(contract?.values?.[5], 'http://127.0.0.1:5174/supplier-contracts/recv-1')
  assert.equal(contract?.values?.[3], '老板甲 已审核通过工费，请及时下发合同。')
  assert.equal(pool.calls.some((item) => item.values?.[1] === 'feishu.notification.labor.supplier_contract'), true)
})

test('enqueueLaborSuccessFeishu extra-notifies 黄亚晓 for 广州番禺玉锦福 and 向先生', async () => {
  function poolWithHuang() {
    const calls: Array<{ sql: string; values?: unknown[] }> = []
    return {
      calls,
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values })
        if (/FROM users u/.test(sql) && values?.[0] === '黄亚晓') return { rows: [{ feishu_union_id: 'on-huang' }] }
        if (/FROM audit_logs/.test(sql)) return { rows: [{ id: 'audit-1' }] }
        return { rows: [{ id: `row-${calls.length}` }] }
      },
    }
  }
  const yujinfu = poolWithHuang()
  await enqueueLaborSuccessFeishu(yujinfu, {
    action: 'approve',
    operatorUnionId: 'boss-1',
    operatorName: '老板甲',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['quoter-1'],
    purchaserUnionId: 'purchaser-1',
    supplierName: '广州番禺玉锦福',
    contractActionUrl: 'http://127.0.0.1:5174/supplier-contracts/recv-1',
  })
  const yujinfuRecipients = yujinfu.calls
    .filter((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.supplier_contract')
    .map((item) => item.values?.[0])
  assert.deepEqual(yujinfuRecipients, ['purchaser-1', 'on-huang'])

  const xiang = poolWithHuang()
  await enqueueLaborSuccessFeishu(xiang, {
    action: 'approve',
    operatorUnionId: 'boss-1',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    purchaserUnionId: 'on-huang',
    supplierName: ' 向先生 ',
    contractActionUrl: 'http://127.0.0.1:5174/supplier-contracts/recv-1',
  })
  const xiangRecipients = xiang.calls
    .filter((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.supplier_contract')
    .map((item) => item.values?.[0])
  assert.deepEqual(xiangRecipients, ['on-huang'])

  const other = poolWithHuang()
  await enqueueLaborSuccessFeishu(other, {
    action: 'approve',
    operatorUnionId: 'boss-1',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    purchaserUnionId: 'purchaser-1',
    supplierName: '军盛黄铜',
    contractActionUrl: 'http://127.0.0.1:5174/supplier-contracts/recv-1',
  })
  const otherRecipients = other.calls
    .filter((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.supplier_contract')
    .map((item) => item.values?.[0])
  assert.deepEqual(otherRecipients, ['purchaser-1'])
  assert.equal(other.calls.some((item) => /FROM users u/.test(item.sql)), false)

  const noPurchaser = poolWithHuang()
  await enqueueLaborSuccessFeishu(noPurchaser, {
    action: 'approve',
    operatorUnionId: 'boss-1',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    supplierName: '广州番禺玉锦福',
    contractActionUrl: 'http://127.0.0.1:5174/supplier-contracts/recv-1',
  })
  const extraOnly = noPurchaser.calls
    .filter((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.supplier_contract')
    .map((item) => item.values?.[0])
  assert.deepEqual(extraOnly, ['on-huang'])

  const lookupFailed = poolWithHuang()
  const originalQuery = lookupFailed.query
  lookupFailed.query = async (sql: string, values?: unknown[]) => {
    if (/FROM users u/.test(sql) && values?.[0] === '黄亚晓') throw new Error('users unavailable')
    return originalQuery(sql, values)
  }
  await enqueueLaborSuccessFeishu(lookupFailed, {
    action: 'approve',
    operatorUnionId: 'boss-1',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    purchaserUnionId: 'purchaser-1',
    supplierName: '向先生',
    contractActionUrl: 'http://127.0.0.1:5174/supplier-contracts/recv-1',
  })
  const fallbackRecipients = lookupFailed.calls
    .filter((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.supplier_contract')
    .map((item) => item.values?.[0])
  assert.deepEqual(fallbackRecipients, ['purchaser-1'])
})

test('enqueueLaborSuccessFeishu skips contract cards without a purchaser or url', async () => {
  const pool = mockPool()
  await enqueueLaborSuccessFeishu(pool, {
    action: 'approve',
    operatorUnionId: 'boss-1',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['quoter-1'],
  })
  assert.equal(pool.calls.filter((item) => item.sql.includes('INSERT INTO notifications')).length, 1)
  assert.equal(pool.calls.some((item) => item.values?.[1] === 'labor.supplier_contract'), false)
})

test('enqueueLaborSuccessFeishu swallows writer errors for outcome actions', async () => {
  const pool = {
    query: async () => {
      throw new Error('notifications unavailable')
    },
  } as unknown as { query: import('pg').Pool['query'] }
  assert.equal(await enqueueLaborSuccessFeishu(pool, {
    action: 'return',
    operatorUnionId: 'boss-1',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['quoter-1'],
    reason: '工费偏高',
  }), true)
  assert.equal(await enqueueLaborSuccessFeishu(pool, {
    action: 'save',
    operatorUnionId: 'boss-1',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
  }), false)
})
