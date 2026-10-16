import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppConfig } from '../../shared/config.js'
import {
  backfillMissingLaborSubmitReviewNotifications,
  enqueueLaborOrderCreatedNotification,
  enqueueLaborSubmitReviewNotifications,
  extraLaborRecipients,
  laborActionLabels,
  laborEntityUrl,
  laborFollowerUnionId,
  listMissingLaborSubmitReviewRecipients,
  notifyLaborResult,
  notifyLaborSuccess,
  shouldSuppressLaborOrderCreatedNotification,
  shouldNotifyLaborOrderCreated,
} from './labor-notifications.js'

function mockPool(rows: Array<Record<string, unknown>> = []) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  return {
    calls,
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (/FROM users u/.test(sql)) return { rows }
      return { rows: [{ id: 'notification-1' }] }
    },
  } as unknown as { calls: typeof calls; query: import('pg').Pool['query'] }
}

test('laborEntityUrl prefers PUBLIC_BASE_URL and falls back to WEB_BASE_URL', () => {
  assert.equal(
    laborEntityUrl({ PUBLIC_BASE_URL: 'https://app.example/', WEB_BASE_URL: 'http://127.0.0.1:5174' } as AppConfig, 'recv-1'),
    'https://app.example/labor-fee/recv-1',
  )
  assert.equal(
    laborEntityUrl({ WEB_BASE_URL: 'http://127.0.0.1:5174' } as AppConfig, 'labor 1'),
    'http://127.0.0.1:5174/labor-fee/labor%201',
  )
})

test('extraLaborRecipients load bosses for submit_review and the assigned quoter for approve/return', async () => {
  const pool = mockPool([{ feishu_union_id: 'boss-1' }, { feishu_union_id: 'boss-2' }])
  assert.deepEqual(await extraLaborRecipients(pool, 'submit_review', 'quoter-1'), ['boss-1', 'boss-2'])
  assert.deepEqual(await extraLaborRecipients(pool, 'urgent', 'quoter-1'), ['boss-1', 'boss-2'])
  assert.deepEqual(await extraLaborRecipients(pool, 'withdraw_review', 'quoter-1'), ['boss-1', 'boss-2'])
  assert.match(pool.calls[0]!.sql, /r\.code = 'boss'/)
  assert.match(pool.calls[0]!.sql, /u\.name = '吴缺'/)
  assert.deepEqual(await extraLaborRecipients(pool, 'approve', 'quoter-1'), ['quoter-1'])
  assert.deepEqual(await extraLaborRecipients(pool, 'return', 'quoter-1'), ['quoter-1'])
  assert.deepEqual(await extraLaborRecipients(pool, 'return', 'quoter-1', 'on_follower'), ['quoter-1', 'on_follower'])
  assert.deepEqual(await extraLaborRecipients(pool, 'return', 'quoter-1', 'quoter-1'), ['quoter-1'])
  assert.deepEqual(await extraLaborRecipients(pool, 'withdraw_approval', 'quoter-1'), ['quoter-1'])
  assert.equal(laborActionLabels.withdraw_approval, '撤回审核')
  assert.deepEqual(await extraLaborRecipients(pool, 'save', 'quoter-1'), [])
  assert.deepEqual(await extraLaborRecipients(pool, 'update_labor', 'quoter-1'), [])
  assert.deepEqual(await extraLaborRecipients(pool, 'increase_labor', 'quoter-1'), [])
  assert.deepEqual(await extraLaborRecipients(pool, 'return_to_follower', 'quoter-1'), [])
  assert.deepEqual(await extraLaborRecipients(pool, 'return_to_follower', 'quoter-1', 'on_follower'), ['on_follower'])
})

test('laborFollowerUnionId reads union_id from 跟单员 and fills a unique local name', async () => {
  assert.equal(await laborFollowerUnionId(mockPool(), {
    跟单员: { users: [{ id: 'on_follower', name: '苏高品' }] },
  }), 'on_follower')

  const named = mockPool()
  named.query = async (sql: string, values?: unknown[]) => {
    named.calls.push({ sql, values })
    if (/FROM users/.test(sql)) return { rows: [{ feishu_union_id: 'on_named', name: '苏高品', avatar_url: null }] }
    return { rows: [] }
  }
  assert.equal(await laborFollowerUnionId(named, { 跟单员: { users: [{ name: '苏高品' }] } }), 'on_named')
  assert.equal(await laborFollowerUnionId(named, { 跟单员: [{ id: 'ou_open', name: '苏高品' }] }), 'on_named')
  assert.equal(await laborFollowerUnionId(mockPool(), { 跟单员: '跟单员' }), null)
  assert.equal(await laborFollowerUnionId(mockPool(), null), null)
})

test('notifyLaborResult writes extras except the operator, and writes nothing on failure', async () => {
  const pool = mockPool()
  await notifyLaborResult(pool, {
    operatorUnionId: 'op-1',
    action: 'submit_review',
    ok: true,
    entityId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/labor-1',
    extraUnionIds: ['op-1', 'boss-1'],
    label: laborActionLabels.submit_review,
  })
  assert.equal(pool.calls.length, 1)
  assert.equal(pool.calls[0]!.values?.[0], 'boss-1')
  assert.equal(pool.calls[0]!.values?.[2], '提交审核成功')
  assert.equal(pool.calls[0]!.values?.[4], 'labor_fee_confirmation')

  const failure = mockPool()
  await notifyLaborResult(failure, {
    operatorUnionId: 'op-1',
    action: 'save',
    ok: false,
    entityId: 'labor-1',
    extraUnionIds: ['boss-1'],
    label: laborActionLabels.save,
  })
  assert.equal(failure.calls.length, 0)
})

test('notifyLaborResult swallows writer errors so the business response stays intact', async () => {
  const pool = {
    query: async () => {
      throw new Error('notifications unavailable')
    },
  } as unknown as { query: import('pg').Pool['query'] }
  await notifyLaborResult(pool, {
    operatorUnionId: 'op-1',
    action: 'save',
    ok: true,
    label: laborActionLabels.save,
  })
})

test('enqueueLaborSubmitReviewNotifications writes Feishu jobs for bosses except the operator', async () => {
  const pool = mockPool()
  await enqueueLaborSubmitReviewNotifications(pool, {
    operatorUnionId: 'boss-1',
    operatorName: '黄晓玲',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['boss-1', 'boss-2', ''],
  })
  const audit = pool.calls.find((item) => item.sql.includes('FROM audit_logs'))
  assert.ok(audit)
  const notifications = pool.calls.filter((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]!.values?.[0], 'boss-2')
  assert.equal(notifications[0]!.values?.[1], '工费待审核')
  assert.equal(notifications[0]!.values?.[2], '黄晓玲 已提交一条工费，请及时审核。')
  assert.equal(notifications[0]!.values?.[3], 'labor-1')
  assert.match(String(notifications[0]!.values?.[5]), /^labor\.submit_review:labor-1:/)
  assert.equal(pool.calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.submit_review'), true)
})

test('enqueueLaborSubmitReviewNotifications marks 加急 title, body and job payload', async () => {
  const pool = mockPool()
  await enqueueLaborSubmitReviewNotifications(pool, {
    operatorUnionId: 'quoter-1',
    operatorName: '黄晓玲',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['boss-2'],
    urgent: true,
  })
  const notification = pool.calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notification?.values?.[1], '工费待审核（加急）')
  assert.equal(notification?.values?.[2], '黄晓玲 已加急提交一条工费，请尽快审核。')
  const outbox = pool.calls.find((item) => item.sql.includes('INSERT INTO outbox_messages'))
  assert.equal((outbox?.values?.[1] as { urgent?: boolean } | undefined)?.urgent, true)
})

test('listMissingLaborSubmitReviewRecipients only targets current 老板审核 without sent/pending/retrying Feishu cards', async () => {
  const pool = mockPool()
  await listMissingLaborSubmitReviewRecipients(pool)
  const sql = pool.calls[0]!.sql
  assert.match(sql, /pq\.labor_status = '老板审核'/)
  assert.match(sql, /n\.notification_type = 'labor\.submit_review'/)
  assert.match(sql, /n\.delivery_channel = 'feishu'/)
  assert.match(sql, /n\.feishu_status IN \('sent', 'pending', 'retrying'\)/)
  assert.match(sql, /boss\.feishu_union_id IS DISTINCT FROM actor\.feishu_union_id/)
})

test('backfillMissingLaborSubmitReviewNotifications enqueues only missing boss recipients', async () => {
  const missing = [
    { labor_id: 'labor-missing', record_id: 'recv-gsr', sku: 'GSR1547-18K-6-2.5U', operator_name: '黄晓玲', operator_union_id: 'quoter-1', recipient_union_id: 'boss-1' },
    { labor_id: 'labor-missing', record_id: 'recv-gsr', sku: 'GSR1547-18K-6-2.5U', operator_name: '黄晓玲', operator_union_id: 'quoter-1', recipient_union_id: 'boss-2' },
  ]
  let listCalls = 0
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    calls,
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes("pq.labor_status = '老板审核'")) {
        listCalls += 1
        return { rows: listCalls === 1 ? missing : [] }
      }
      if (sql.includes('FROM audit_logs')) return { rows: [{ id: 'audit-1' }] }
      return { rows: [{ id: `row-${calls.length}` }] }
    },
  } as unknown as { calls: typeof calls; query: import('pg').Pool['query'] }

  const result = await backfillMissingLaborSubmitReviewNotifications(pool, {
    PUBLIC_BASE_URL: 'https://app.example',
    WEB_BASE_URL: 'http://127.0.0.1:5174',
  } as AppConfig)
  assert.equal(result.missingBefore, 2)
  assert.equal(result.laborsEnqueued, 1)
  assert.deepEqual(result.records, [{ recordId: 'recv-gsr', sku: 'GSR1547-18K-6-2.5U', recipientCount: 2 }])
  assert.equal(result.remaining, 0)
  const notifications = calls.filter((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 2)
  assert.deepEqual(notifications.map((item) => item.values?.[0]).sort(), ['boss-1', 'boss-2'])
  assert.equal(notifications[0]!.values?.[4], 'https://app.example/labor-fee/recv-gsr')
  assert.equal(calls.filter((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.submit_review').length, 2)
})

test('backfillMissingLaborSubmitReviewNotifications does not enqueue when Feishu cards already sent or queued', async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    calls,
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      return { rows: [] }
    },
  } as unknown as { calls: typeof calls; query: import('pg').Pool['query'] }
  const result = await backfillMissingLaborSubmitReviewNotifications(pool, {
    WEB_BASE_URL: 'http://127.0.0.1:5174',
  } as AppConfig)
  assert.equal(result.missingBefore, 0)
  assert.equal(result.laborsEnqueued, 0)
  assert.equal(result.remaining, 0)
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO notifications')), false)
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs')), false)
})

test('shouldNotifyLaborOrderCreated only fires on Feishu record_added', () => {
  assert.equal(shouldNotifyLaborOrderCreated('added'), true)
  assert.equal(shouldNotifyLaborOrderCreated('changed'), false)
  assert.equal(shouldNotifyLaborOrderCreated('deleted'), false)
  assert.equal(shouldNotifyLaborOrderCreated(undefined), false)
})

test('labor order-created notifications require an unskipped pending labor record', () => {
  assert.equal(shouldSuppressLaborOrderCreatedNotification({
    skipLaborConfirmation: false,
    productionQuoteStatus: '报价处理',
    laborConfirmationStatus: '报价处理',
  }), false)
  assert.equal(shouldSuppressLaborOrderCreatedNotification({
    skipLaborConfirmation: true,
    productionQuoteStatus: '审核通过',
    laborConfirmationStatus: '审核通过',
  }), true)
  assert.equal(shouldSuppressLaborOrderCreatedNotification({
    skipLaborConfirmation: false,
    productionQuoteStatus: '审核通过',
    laborConfirmationStatus: '审核通过',
  }), true)
  assert.equal(shouldSuppressLaborOrderCreatedNotification({
    skipLaborConfirmation: false,
    productionQuoteStatus: '报价处理',
    laborConfirmationStatus: '审核通过',
  }), true)
})

test('enqueueLaborOrderCreatedNotification writes a Feishu job for the assigned quoter', async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM production_quotes pq')) {
        return { rows: [{ labor_id: 'labor-1', feishu_record_id: 'recv-1', effective_quoter_union_id: 'on_quoter', source_production_quote_id: null, labor_status: '报价处理', labor_confirmation_status: '报价处理', skip_labor_confirmation: false }] }
      }
      return { rows: [{ id: `row-${calls.length}` }] }
    },
  } as unknown as { query: import('pg').Pool['query'] }
  const result = await enqueueLaborOrderCreatedNotification(pool, {
    PUBLIC_BASE_URL: 'https://app.example/',
    WEB_BASE_URL: 'http://127.0.0.1:5174',
  } as AppConfig, 'recv-1')
  assert.deepEqual(result, { enqueued: true, laborId: 'labor-1', notificationId: 'row-2' })
  const notification = calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notification?.values?.[0], 'on_quoter')
  assert.equal(notification?.values?.[1], '跟单已提交一条工费确认，请及时处理。')
  assert.equal(notification?.values?.[2], 'labor-1')
  assert.equal(notification?.values?.[3], 'https://app.example/labor-fee/recv-1')
  assert.equal(notification?.values?.[4], 'labor.order_created:labor-1:on_quoter')
  assert.match(notification?.sql ?? '', /ON CONFLICT \(recipient_union_id, dedupe_key\).*DO NOTHING/s)
  const laborQuery = calls.find((item) => item.sql.includes('FROM production_quotes pq'))
  assert.match(laborQuery?.sql ?? '', /pq\.labor_status/)
  assert.match(laborQuery?.sql ?? '', /l\.status AS labor_confirmation_status/)
  assert.match(laborQuery?.sql ?? '', /po\.payload->>'skipLaborConfirmation'/)
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.order_created'), true)
})

test('enqueueLaborOrderCreatedNotification skips explicitly skipped or completed labor confirmations', async () => {
  const cases = [
    {
      labor_status: '审核通过',
      labor_confirmation_status: '审核通过',
      skip_labor_confirmation: true,
      reason: 'labor_skipped',
    },
    {
      labor_status: '审核通过',
      labor_confirmation_status: '审核通过',
      skip_labor_confirmation: false,
      reason: 'labor_not_pending',
    },
    {
      labor_status: '报价处理',
      labor_confirmation_status: '审核通过',
      skip_labor_confirmation: false,
      reason: 'labor_not_pending',
    },
  ] as const

  for (const item of cases) {
    const calls: string[] = []
    const pool = {
      query: async (sql: string) => {
        calls.push(sql)
        return {
          rows: [{
            labor_id: 'labor-1',
            feishu_record_id: 'recv-1',
            effective_quoter_union_id: 'on_quoter',
            source_production_quote_id: null,
            labor_status: item.labor_status,
            labor_confirmation_status: item.labor_confirmation_status,
            skip_labor_confirmation: item.skip_labor_confirmation,
          }],
        }
      },
    } as unknown as { query: import('pg').Pool['query'] }

    assert.deepEqual(await enqueueLaborOrderCreatedNotification(pool, {
      WEB_BASE_URL: 'http://127.0.0.1:5174',
    } as AppConfig, 'recv-1'), { enqueued: false, reason: item.reason })
    assert.equal(calls.length, 1)
  }
})

test('enqueueLaborOrderCreatedNotification skips increase-labor copies, missing quoters and duplicates', async () => {
  const increase = {
    query: async () => ({
      rows: [{ labor_id: 'labor-2', feishu_record_id: 'recv-2', effective_quoter_union_id: 'on_quoter', source_production_quote_id: 'source-1' }],
    }),
  } as unknown as { query: import('pg').Pool['query'] }
  assert.deepEqual(await enqueueLaborOrderCreatedNotification(increase, { WEB_BASE_URL: 'http://127.0.0.1:5174' } as AppConfig, 'recv-2'), {
    enqueued: false, reason: 'increase_labor',
  })

  const missingQuoter = {
    query: async () => ({
      rows: [{ labor_id: 'labor-3', feishu_record_id: 'recv-3', effective_quoter_union_id: null, source_production_quote_id: null, labor_status: '报价处理', labor_confirmation_status: '报价处理', skip_labor_confirmation: false }],
    }),
  } as unknown as { query: import('pg').Pool['query'] }
  assert.deepEqual(await enqueueLaborOrderCreatedNotification(missingQuoter, { WEB_BASE_URL: 'http://127.0.0.1:5174' } as AppConfig, 'recv-3'), {
    enqueued: false, reason: 'quoter_missing',
  })

  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const duplicate = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM production_quotes pq')) {
        return { rows: [{ labor_id: 'labor-1', feishu_record_id: 'recv-1', effective_quoter_union_id: 'on_quoter', source_production_quote_id: null, labor_status: '报价处理', labor_confirmation_status: '报价处理', skip_labor_confirmation: false }] }
      }
      return { rows: [] }
    },
  } as unknown as { query: import('pg').Pool['query'] }
  assert.deepEqual(await enqueueLaborOrderCreatedNotification(duplicate, { WEB_BASE_URL: 'http://127.0.0.1:5174' } as AppConfig, 'recv-1'), {
    enqueued: false, reason: 'already_notified',
  })
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs')), false)
})

test('enqueueLaborOrderCreatedNotification requeues a pending unsent notification', async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM production_quotes pq')) {
        return { rows: [{ labor_id: 'labor-1', feishu_record_id: 'recv-1', effective_quoter_union_id: 'on_quoter', source_production_quote_id: null, labor_status: '报价处理', labor_confirmation_status: '报价处理', skip_labor_confirmation: false }] }
      }
      if (sql.includes('INSERT INTO notifications')) return { rows: [] }
      if (sql.includes('FROM notifications')) {
        return { rows: [{ id: 'existing-pending', feishu_status: 'pending', feishu_message_id: null }] }
      }
      return { rows: [{ id: `row-${calls.length}` }] }
    },
  } as unknown as { query: import('pg').Pool['query'] }
  const result = await enqueueLaborOrderCreatedNotification(pool, {
    WEB_BASE_URL: 'http://127.0.0.1:5174',
  } as AppConfig, 'recv-1')
  assert.deepEqual(result, { enqueued: true, laborId: 'labor-1', notificationId: 'existing-pending' })
  assert.equal(calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.order_created'), true)
})

test('notifyLaborSuccess uses Feishu submit-review jobs instead of system extras', async () => {
  const pool = mockPool()
  await notifyLaborSuccess(pool, {
    operatorUnionId: 'op-1',
    operatorName: '报价员甲',
    action: 'submit_review',
    entityId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/labor-1',
    extraUnionIds: ['boss-1'],
    label: laborActionLabels.submit_review,
  })
  assert.equal(pool.calls.some((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[2]?.toString().includes('已提交一条工费')), true)
  assert.equal(pool.calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.submit_review'), true)
  assert.equal(pool.calls.some((item) => item.values?.[2] === '提交审核成功'), false)
})

test('notifyLaborSuccess uses Feishu jobs for approve, return and return_to_follower', async () => {
  const pool = mockPool()
  await notifyLaborSuccess(pool, {
    operatorUnionId: 'boss-1',
    operatorName: '老板甲',
    action: 'approve',
    entityId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['quoter-1'],
    purchaserUnionId: 'purchaser-1',
    contractActionUrl: 'http://127.0.0.1:5174/supplier-contracts/recv-1',
    label: laborActionLabels.approve,
  })
  assert.equal(pool.calls.some((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.approve'), true)
  assert.equal(pool.calls.some((item) => item.sql.includes('INSERT INTO notifications') && item.values?.[1] === 'labor.supplier_contract'), true)
  assert.equal(pool.calls.some((item) => item.values?.[1] === 'feishu.notification.labor.approve'), true)
  assert.equal(pool.calls.some((item) => item.values?.[1] === 'feishu.notification.labor.supplier_contract'), true)
  assert.equal(pool.calls.some((item) => item.values?.[2] === '审核通过成功'), false)

  const returned = mockPool()
  await notifyLaborSuccess(returned, {
    operatorUnionId: 'boss-1',
    operatorName: '老板甲',
    action: 'return',
    entityId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['quoter-1'],
    reason: '工费偏高',
    label: laborActionLabels.return,
  })
  const returnNotification = returned.calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(returnNotification?.values?.[1], 'labor.return')
  assert.equal(returnNotification?.values?.[3], '老板甲 已退回工费。\n原因：工费偏高')
  assert.equal(returned.calls.some((item) => item.values?.[1] === 'feishu.notification.labor.return'), true)

  const follower = mockPool()
  await notifyLaborSuccess(follower, {
    operatorUnionId: 'boss-1',
    operatorName: '老板甲',
    action: 'return_to_follower',
    entityId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['purchaser-1'],
    reason: '缺图',
    label: laborActionLabels.return_to_follower,
  })
  const followerNotification = follower.calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(followerNotification?.values?.[1], 'labor.return_to_follower')
  assert.equal(followerNotification?.values?.[3], '老板甲 已退回跟单。\n原因：缺图')
  assert.equal(follower.calls.some((item) => item.values?.[1] === 'feishu.notification.labor.return_to_follower'), true)
})
