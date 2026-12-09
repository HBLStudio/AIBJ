import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { verifyCollaborationSignature } from './supplier-collaboration-outbox.js'
import {
  buildSrmDeliveryProgressRequest,
  clearSrmDeliveryProgressCache,
  querySrmDeliveryProgress,
  registerSrmDeliveryProgressRoutes,
  sanitizeSrmDeliveryProgressForRole,
  SRM_DELIVERY_PROGRESS_PATH,
  type SrmDeliveryProgressItem,
} from './srm-delivery-progress.js'

const baseConfig = loadConfig({
  NODE_ENV: 'test',
  AUTH_SESSION_COOKIE: 'test_session',
  SUPPLIER_COLLABORATION_ENV: '测试',
  SUPPLIER_COLLABORATION_KEY_ID: 'key-pcm-test',
  SUPPLIER_COLLABORATION_SECRET: '0123456789abcdef0123456789abcdef',
  SUPPLIER_COLLABORATION_BASE_URL: 'https://srm.example.com/',
  SUPPLIER_COLLABORATION_DATA_SCOPE: '正式业务',
})

const unconfiguredConfig = loadConfig({
  NODE_ENV: 'test',
  AUTH_SESSION_COOKIE: 'test_session',
})

function sampleItem(overrides: Partial<SrmDeliveryProgressItem> = {}): SrmDeliveryProgressItem {
  return {
    contractId: '11111111-1111-4111-8111-111111111111',
    orderId: 'ord-9001',
    purchaseNo: 'PO-20261208-001',
    status: 'published',
    statusLabel: '已下发',
    effectiveQuantity: '100',
    shippedQuantity: '40',
    remainingQuantity: '60',
    unit: '件',
    dueDate: '2026-12-20',
    promisedShipDate: '2026-12-18',
    firstPromisedShipDate: '2026-12-16',
    progressNote: '抛光中，预计周五出货',
    progressUpdatedAt: '2026-12-08T10:00:00.000Z',
    overdueDays: 0,
    deliveryAlert: 'due_soon',
    shipmentCount: 2,
    lastShippedOn: '2026-12-06',
    productionState: 'normal',
    hasPendingChange: false,
    sourceConflict: false,
    updatedAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
  }
}

beforeEach(() => {
  clearSrmDeliveryProgressCache()
})

test('returns not_configured without network call when collaboration config is missing', async () => {
  let called = 0
  const result = await querySrmDeliveryProgress(unconfiguredConfig, 'c-1', {
    isTest: false,
    fetchImpl: (async () => {
      called += 1
      throw new Error('should_not_fetch')
    }) as typeof fetch,
  })
  assert.deepEqual(result, { available: false, reason: 'not_configured', item: null })
  assert.equal(called, 0)
})

test('builds signed POST request compatible with SRM verifyCollaborationSignature', () => {
  const collab = {
    env: '测试' as const,
    keyId: 'key-pcm-test',
    secret: '0123456789abcdef0123456789abcdef',
    targetBaseUrl: 'https://srm.example.com/',
    dataScope: '正式业务' as const,
  }
  const timestamp = String(Math.floor(Date.now() / 1000))
  const eventId = 'evt-12345'
  const built = buildSrmDeliveryProgressRequest(collab, '正式业务', ['c-1', 'c-2'], { timestamp, eventId })
  assert.equal(SRM_DELIVERY_PROGRESS_PATH, '/api/integrations/v1/delivery-progress/query')
  assert.equal(built.url, 'https://srm.example.com/api/integrations/v1/delivery-progress/query')
  assert.deepEqual(JSON.parse(built.bodyJson), {
    运行环境: '测试',
    数据范围: '正式业务',
    合同永久编号列表: ['c-1', 'c-2'],
  })
  const verified = verifyCollaborationSignature(
    {
      headers: built.headers,
      method: 'POST',
      url: SRM_DELIVERY_PROGRESS_PATH,
    },
    collab,
    eventId,
    built.bodyJson,
  )
  assert.equal(verified, true)
})

test('degrades gracefully on timeout, network error, or non-200 status without caching failure', async () => {
  let attempts = 0
  const timeoutResult = await querySrmDeliveryProgress(baseConfig, 'c-timeout', {
    isTest: false,
    timeoutMs: 25,
    fetchImpl: (async (_url, init) => {
      attempts += 1
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }) as typeof fetch,
  })
  assert.deepEqual(timeoutResult, { available: false, reason: 'unreachable', item: null })
  assert.equal(attempts, 1)

  const non200 = await querySrmDeliveryProgress(baseConfig, 'c-timeout', {
    isTest: false,
    fetchImpl: (async () => {
      attempts += 1
      return new Response('bad gateway', { status: 502 })
    }) as typeof fetch,
  })
  assert.deepEqual(non200, { available: false, reason: 'unreachable', item: null })
  assert.equal(attempts, 2)
})

test('caches successful query for 45s and bypasses cache when refresh=true', async () => {
  const item = sampleItem({ contractId: 'c-cache' })
  let calls = 0
  const fetchImpl = (async () => {
    calls += 1
    return new Response(JSON.stringify({ items: [{ ...item, shippedQuantity: String(calls * 10) }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch

  const first = await querySrmDeliveryProgress(baseConfig, 'c-cache', { isTest: false, fetchImpl, nowMs: 1_000 })
  assert.equal(first.available, true)
  assert.equal(first.item?.shippedQuantity, '10')
  assert.equal(calls, 1)

  const cached = await querySrmDeliveryProgress(baseConfig, 'c-cache', { isTest: false, fetchImpl, nowMs: 30_000 })
  assert.equal(cached.item?.shippedQuantity, '10')
  assert.equal(calls, 1)

  const refreshed = await querySrmDeliveryProgress(baseConfig, 'c-cache', { isTest: false, refresh: true, fetchImpl, nowMs: 31_000 })
  assert.equal(refreshed.item?.shippedQuantity, '20')
  assert.equal(calls, 2)

  const expired = await querySrmDeliveryProgress(baseConfig, 'c-cache', { isTest: false, fetchImpl, nowMs: 80_000 })
  assert.equal(expired.item?.shippedQuantity, '30')
  assert.equal(calls, 3)
})

test('enforces strict test-record isolation between 正式业务 and 隔离测试', async () => {
  const fetchedBodies: string[] = []
  const fetchImpl = (async (_url, init) => {
    fetchedBodies.push(String(init?.body ?? ''))
    return new Response(JSON.stringify({ items: [sampleItem({ contractId: 'c-iso' })] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch

  // Configured as 正式业务: querying a test record must return null without calling SRM.
  const testOnRegularConfig = await querySrmDeliveryProgress(baseConfig, 'c-iso', { isTest: true, fetchImpl })
  assert.deepEqual(testOnRegularConfig, { available: true, item: null })
  assert.equal(fetchedBodies.length, 0)

  // Configured as 隔离测试: querying a regular record must return null without calling SRM.
  const testScopeConfig = loadConfig({
    NODE_ENV: 'test',
    AUTH_SESSION_COOKIE: 'test_session',
    SUPPLIER_COLLABORATION_ENV: '测试',
    SUPPLIER_COLLABORATION_KEY_ID: 'key-pcm-test',
    SUPPLIER_COLLABORATION_SECRET: '0123456789abcdef0123456789abcdef',
    SUPPLIER_COLLABORATION_BASE_URL: 'https://srm.example.com',
    SUPPLIER_COLLABORATION_DATA_SCOPE: '隔离测试',
  })
  const regularOnTestConfig = await querySrmDeliveryProgress(testScopeConfig, 'c-iso', { isTest: false, fetchImpl })
  assert.deepEqual(regularOnTestConfig, { available: true, item: null })
  assert.equal(fetchedBodies.length, 0)

  // Configured as 隔离测试: querying a test record sends 数据范围='隔离测试'.
  const testOnTestConfig = await querySrmDeliveryProgress(testScopeConfig, 'c-iso', { isTest: true, fetchImpl })
  assert.equal(testOnTestConfig.available, true)
  assert.equal(testOnTestConfig.item?.contractId, 'c-iso')
  assert.equal(fetchedBodies.length, 1)
  assert.equal(JSON.parse(fetchedBodies[0]!).数据范围, '隔离测试')
})

test('sanitizes purchaseNo, orderId and srmOrderUrl for sales users without contract access', () => {
  const item = sampleItem()
  const salesView = sanitizeSrmDeliveryProgressForRole(item, {
    canAccessContract: false,
    baseUrl: 'https://srm.example.com/',
  })
  assert.equal(salesView.srmOrderUrl, undefined)
  assert.equal(salesView.item?.orderId, '')
  assert.equal(salesView.item?.purchaseNo, '')
  assert.equal(salesView.item?.shippedQuantity, '40')
  assert.equal(salesView.item?.effectiveQuantity, '100')
  assert.equal(salesView.item?.dueDate, '2026-12-20')
  assert.equal(salesView.item?.promisedShipDate, '2026-12-18')
  assert.equal(salesView.item?.deliveryAlert, 'due_soon')
  assert.equal(salesView.item?.shipmentCount, 2)
  assert.equal(salesView.item?.lastShippedOn, '2026-12-06')

  const purchaserView = sanitizeSrmDeliveryProgressForRole(item, {
    canAccessContract: true,
    baseUrl: 'https://srm.example.com/',
  })
  assert.equal(purchaserView.srmOrderUrl, 'https://srm.example.com/orders/ord-9001')
  assert.equal(purchaserView.item?.purchaseNo, 'PO-20261208-001')
  assert.equal(purchaserView.item?.orderId, 'ord-9001')
})

test('production delivery progress route applies auth, role sanitization and test isolation', async () => {
  const contractId = '11111111-1111-4111-8111-111111111111'
  const item = sampleItem({ contractId })

  const makePool = (userRole: 'sales' | 'purchaser', isTestOrder: boolean) => {
    const unionId = isTestOrder ? TEST_RECORD_OWNER_UNION_ID : 'on-user-1'
    const pool = {
      async query(sql: string) {
        if (sql.includes('FROM auth_sessions')) {
          return {
            rows: [{
              user_id: 'u-1',
              feishu_union_id: unionId,
              name: userRole === 'sales' ? '业务甲' : '采购甲',
              en_name: null,
              email: null,
              avatar_url: null,
              acting_as_role: null,
              gray_enabled: false,
            }],
          }
        }
        if (sql.includes('FROM role_assignments')) {
          const codes = userRole === 'sales' ? ['sales'] : ['purchaser', 'order_follower']
          return { rows: codes.map((code) => ({ code, name: code })) }
        }
        if (sql.includes('permission_policies') || sql.includes('role_permission')) {
          return { rows: [] }
        }
        if (sql.includes('FROM production_orders po')) {
          return {
            rows: [{
              id: 'po-1',
              feishu_record_id: null,
              salesperson_union_id: unionId,
              handler_union_id: userRole === 'purchaser' ? unionId : 'on-other-follower',
              payload: isTestOrder ? { [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID } : {},
            }],
          }
        }
        if (sql.includes('FROM production_quotes pq') && sql.includes('JOIN supplier_contracts c')) {
          return {
            rows: [{
              contract_id: contractId,
              pq_payload: isTestOrder ? { [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID } : {},
              purchaser_union_id: 'on-buyer-1',
              effective_quoter_union_id: 'on-quoter-1',
            }],
          }
        }
        return { rows: [] }
      },
    } as unknown as Pool
    return pool
  }

  let fetchCalls = 0
  const fetchImpl = (async () => {
    fetchCalls += 1
    return new Response(JSON.stringify({ items: [item] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch

  // 1) Unauthenticated request -> 401
  const appUnauth = Fastify()
  await appUnauth.register(cookie)
  await registerSrmDeliveryProgressRoutes(appUnauth, baseConfig, makePool('sales', false), { fetchImpl })
  const unauthRes = await appUnauth.inject({ method: 'GET', url: '/api/production-orders/po-1/srm-delivery-progress' })
  assert.equal(unauthRes.statusCode, 401)
  await appUnauth.close()

  // 2) Sales user -> receives sanitized delivery progress without srmOrderUrl or purchaseNo
  const appSales = Fastify()
  await appSales.register(cookie)
  await registerSrmDeliveryProgressRoutes(appSales, baseConfig, makePool('sales', false), { fetchImpl })
  const salesRes = await appSales.inject({
    method: 'GET',
    url: '/api/production-orders/po-1/srm-delivery-progress',
    cookies: { test_session: 'valid-token' },
  })
  assert.equal(salesRes.statusCode, 200)
  const salesBody = salesRes.json()
  assert.equal(salesBody.available, true)
  assert.equal(salesBody.srmOrderUrl, undefined)
  assert.equal(salesBody.item.purchaseNo, '')
  assert.equal(salesBody.item.shippedQuantity, '40')
  assert.equal(fetchCalls, 1)
  await appSales.close()

  // 3) Test record on 正式业务 config -> returns item: null without calling SRM
  clearSrmDeliveryProgressCache()
  fetchCalls = 0
  const appTestIso = Fastify()
  await appTestIso.register(cookie)
  await registerSrmDeliveryProgressRoutes(appTestIso, baseConfig, makePool('purchaser', true), { fetchImpl })
  const isoRes = await appTestIso.inject({
    method: 'GET',
    url: '/api/production-orders/po-1/srm-delivery-progress',
    cookies: { test_session: 'valid-token' },
  })
  assert.equal(isoRes.statusCode, 200)
  assert.deepEqual(isoRes.json(), { available: true, item: null })
  assert.equal(fetchCalls, 0)
  await appTestIso.close()
})
