import { expect, test, type Page } from '@playwright/test'

const adminUser = {
  unionId: 'on_admin',
  name: '管理员',
  grayEnabled: true,
  roles: [{ code: 'super_admin', name: '超级管理员' }],
  workspaceScopes: { read: [], edit: [] },
  permissions: ['quotation', 'production', 'labor', 'contract', 'data', 'operations', 'overview'].map((workspace) => ({
    workspace,
    actionKey: 'workspace.access',
    effect: 'allow',
  })),
}

const monitoringSnapshot = {
  generatedAt: '2026-12-05T07:00:00.000Z',
  refreshIntervalSeconds: 10,
  retentionMinutes: 15,
  status: { level: 'ok', title: '运行正常', detail: '本机服务、资源与任务检查均正常。' },
  checks: [
    { key: 'api', label: '接口服务', state: 'ok', detail: '当前接口服务已响应本次监控读取。' },
    { key: 'database', label: '数据库', state: 'ok', detail: '只读运行汇总已取得。' },
    { key: 'worker', label: '后台任务服务', state: 'ok', detail: '3 秒前更新心跳。' },
  ],
  runtime: { releaseId: '20261205-01', nodeVersion: 'v22.14.0', uptimeSeconds: 7200, startedAt: '2026-12-05T05:00:00.000Z' },
  host: { cpuPercent: 18.4, logicalCpus: 8, memoryUsedBytes: 6 * 1024 ** 3, memoryTotalBytes: 16 * 1024 ** 3, disk: { totalBytes: 500 * 1024 ** 3, availableBytes: 240 * 1024 ** 3 } },
  process: { cpuPercent: 4.2, memoryRssBytes: 180 * 1024 ** 2, heapUsedBytes: 72 * 1024 ** 2, heapTotalBytes: 120 * 1024 ** 2, eventLoopP95Ms: 8.5, eventLoopUtilizationPercent: 6.1 },
  http: { windowSeconds: 300, count: 184, errors5xx: 0, errors4xx: 2, requestsPerMinute: 36.8, averageMs: 42.1, p95Ms: 118.4, latencySampleCount: 184, active: 1, sseConnections: 4 },
  database: { state: 'ok', latencyMs: 6.2, poolTotal: 5, poolIdle: 4, poolWaiting: 0, poolMax: 10, totalConnections: 14, maxConnections: 100, lockWaiters: 0, sizeBytes: 412 * 1024 ** 2, waitP95Ms: 1.2, queryP95Ms: 14.5 },
  tasks: {
    active: 0, retrying: 0, running: 0, paused: 0, scheduled: 3, oldestActiveAgeSeconds: null, completedLast5m: 12, deadLetter: 1, deadLetterLast24h: 0,
    lanes: [
      { label: '珠宝报价读取', active: 0, retrying: 0, completedLast5m: 5 },
      { label: '工费报价单读取', active: 0, retrying: 0, completedLast5m: 4 },
      { label: '生产资料读取', active: 0, retrying: 0, completedLast5m: 3 },
    ],
  },
  history: [
    { at: '2026-12-05T06:58:00.000Z', cpuPercent: 16, memoryPercent: 37.5, requestP95Ms: 105, requestsPerMinute: 32, queueActive: 0 },
    { at: '2026-12-05T06:59:00.000Z', cpuPercent: 17, memoryPercent: 37.8, requestP95Ms: 112, requestsPerMinute: 35, queueActive: 0 },
    { at: '2026-12-05T07:00:00.000Z', cpuPercent: 18.4, memoryPercent: 37.5, requestP95Ms: 118.4, requestsPerMinute: 36.8, queueActive: 0 },
  ],
}

async function mockOperationsApi(page: Page) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: adminUser } })
    if (url.pathname === '/api/auth/config') return route.fulfill({ json: { configured: true } })
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { items: [], unreadCount: 0 } })
    if (url.pathname === '/api/admin/system-monitoring') return route.fulfill({ json: monitoringSnapshot })
    if (url.pathname === '/api/admin/metrics') {
      return route.fulfill({
        json: {
          generatedAt: '2026-12-05T07:00:00.000Z',
          health: { level: 'attention', title: '需要关注', detail: '1 条历史失败待人工处理。' },
          queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 1, deadLetterLast24h: 0, completed: 24, archived: 0 },
          inbound: { pending: 0, livePending: 0, residual: 142, processed: 120, ignored: 3, failed: 0, affectedRecords: 0, retrying: 0, retryReasons: [] },
          jobs: { byStatus: { dead_letter: 1 }, oldestPendingAgeSeconds: null },
          outbox: { byStatus: {}, oldestPendingAgeSeconds: null },
          inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null },
          deadLetterGroups: [{
            jobType: 'feishu.quote.sync',
            jobTypeLabel: '报价同步',
            errorSummary: 'external_request_timeout',
            errorLabel: '飞书请求超时',
            count: 1,
            oldestDeadLetteredAt: '2026-12-05T06:00:00.000Z',
            latestDeadLetteredAt: '2026-12-05T06:00:00.000Z',
            recommendationLabel: '网络恢复后可尝试重试',
            retryable: true,
          }],
        },
      })
    }
    if (url.pathname === '/api/admin/dead-letter-jobs') {
      return route.fulfill({
        json: {
          total: 1,
          page: 1,
          pageSize: 50,
          jobs: [{
            id: '00000000-0000-4000-8000-000000000001',
            jobType: 'feishu.quote.sync',
            jobTypeLabel: '报价同步',
            attempts: 5,
            maxAttempts: 5,
            lastError: 'external_request_timeout: upstream gateway took 15002ms',
            errorLabel: '飞书请求超时',
            createdAt: '2026-12-05T05:50:00.000Z',
            deadLetteredAt: '2026-12-05T06:00:00.000Z',
            outboxId: null,
            recordId: 'BJ202612050001',
            href: '/quotes/BJ202612050001',
            recommendationLabel: '网络恢复后可尝试重试',
            retryable: true,
          }],
        },
      })
    }
    if (url.pathname === '/api/integrations/supplier-collaboration/personnel-summary') {
      return route.fulfill({ json: { configured: true, env: '正式', dataScope: '正式业务', versionedSnapshot: true, purchasers: 4, followers: 6, total: 9 } })
    }
    if (url.pathname === '/api/integrations/supplier-collaboration/outbox') {
      return route.fulfill({
        json: {
          items: [{
            event_id: 'evt-1',
            contract_id: '00000000-0000-4000-8000-000000000011',
            contract_business_id: 'HT202612050001',
            supplier_name: '展晨首饰',
            sync_seq: 2,
            event_type: '合同变更',
            data_scope: '正式业务',
            status: 'sent',
            attempts: 1,
            last_error: null,
            receipt_id: 'rcpt-20261205-01',
            business_status: '已接收',
            next_attempt_at: null,
            sent_at: '2026-12-05T06:30:00.000Z',
            created_at: '2026-12-05T06:29:58.000Z',
          }],
        },
      })
    }
    if (url.pathname === '/api/admin/scheduled-tasks') {
      return route.fulfill({
        json: {
          generatedAt: '2026-12-05T07:00:00.000Z',
          tasks: [
            { key: 'contact_sync', jobType: 'feishu.contact.sync', label: '飞书通讯录同步', description: '自动更新在职状态。', schedule: '每 24 小时自动运行', enabled: true, status: 'completed', running: false, lastRunAt: '2026-12-05T01:00:00.000Z', nextRunAt: '2026-12-06T01:00:00.000Z', lastError: null, resultSummary: '在职 36 人 · 无人员变动', canTrigger: true },
            { key: 'disk_retention', jobType: 'ops.disk.retention', label: '历史队列与载荷清理', description: '清理 14 天前历史记录。', schedule: '每 24 小时自动运行', enabled: true, status: 'completed', running: false, lastRunAt: '2026-12-05T02:00:00.000Z', nextRunAt: '2026-12-06T02:00:00.000Z', lastError: null, resultSummary: '清理入站载荷 12 条 · 完成任务 45 条 · 外发记录 18 条', canTrigger: false },
          ],
        },
      })
    }
    if (url.pathname === '/api/admin/records') {
      return route.fulfill({
        json: {
          query: 'SC2026',
          records: [{
            id: 'prod-1',
            kind: 'production',
            kindLabel: '生产单',
            recordId: null,
            businessId: 'SC202612050008',
            sku: 'SKU-RING-88',
            status: '待确认供应商',
            customer: '测试客户A',
            updatedAt: '2026-12-05T06:40:00.000Z',
            href: '/production-orders/SC202612050008',
          }],
        },
      })
    }
    if (url.pathname === '/api/admin/records/production/prod-1/timeline') {
      return route.fulfill({
        json: {
          record: { id: 'prod-1', kind: 'production', kindLabel: '生产单', recordId: null, businessId: 'SC202612050008', sku: 'SKU-RING-88', status: '待确认供应商', customer: '测试客户A', updatedAt: '2026-12-05T06:40:00.000Z', href: '/production-orders/SC202612050008' },
          events: [{ id: 'ev-1', kind: 'save', kindLabel: '保存', type: 'production_order.assign', typeLabel: '指派跟单员', title: '指派跟单员', detail: '待确认供应商', actorName: '张三', status: '待确认供应商', statusLabel: '待确认供应商', createdAt: '2026-12-05T06:40:00.000Z', downloadHref: null }],
        },
      })
    }
    if (url.pathname === '/api/document-relationships/production/prod-1/graph') {
      return route.fulfill({
        json: {
          root: { kind: 'production', id: 'prod-1', businessId: 'SC202612050008' },
          nodes: [
            { kind: 'quotation', id: 'quote-1', businessId: 'BJ202612050001' },
            { kind: 'production', id: 'prod-1', businessId: 'SC202612050008' },
            { kind: 'labor', id: 'labor-1', businessId: 'GF202612050003' },
          ],
          edges: [
            { from: { kind: 'quotation', id: 'quote-1' }, to: { kind: 'production', id: 'prod-1' }, relations: ['quote_order'] },
            { from: { kind: 'production', id: 'prod-1' }, to: { kind: 'labor', id: 'labor-1' }, relations: ['production_labor'] },
          ],
        },
      })
    }
    if (url.pathname === '/api/admin/logs') {
      return route.fulfill({
        json: {
          category: 'notification',
          categories: [{ id: 'notification', name: '飞书通知' }, { id: 'approval', name: '审批' }],
          types: [{ id: 'quote.approve', label: '报价审核通过' }],
          total: 1,
          page: 1,
          pageSize: 50,
          items: [{ id: 'log-1', category: 'notification', categoryLabel: '飞书通知', type: 'quote.approve', typeLabel: '报价审核通过', title: '报价已审核通过', detail: 'BJ202612050001', actorName: '李四', recordId: 'BJ202612050001', href: '/quotes/BJ202612050001', status: null, statusLabel: null, createdAt: '2026-12-05T06:20:00.000Z' }],
        },
      })
    }
    if (url.pathname === '/api/admin/exports') {
      return route.fulfill({ json: { total: 0, page: 1, pageSize: 50, items: [] } })
    }
    if (url.pathname === '/api/admin/users') {
      return route.fulfill({
        json: {
          total: 1,
          page: 1,
          pageSize: 20,
          defaultQuoterOptions: [{ unionId: 'on_q1', name: '报价员甲', avatarUrl: null }],
          users: [{ unionId: 'on_u1', name: '业务员甲', avatarUrl: null, isActive: true, defaultQuoter: null, roles: [{ code: 'sales', name: '业务员' }], workspaceScopes: { read: [], edit: [] } }],
        },
      })
    }
    if (url.pathname === '/api/admin/access-requests') {
      return route.fulfill({
        json: {
          total: 1,
          page: 1,
          pageSize: 50,
          requests: [{ id: 'req-1', applicantUnionId: 'on_new', applicantName: '王五', roleCode: 'sales', roleName: '业务员', status: 'pending', grantStatus: null, reviewerName: null, createdAt: '2026-12-05T06:00:00.000Z', reviewedAt: null }],
        },
      })
    }
    if (url.pathname === '/api/admin/contact-sync') {
      return route.fulfill({ json: { status: 'completed', running: false, nextRunAt: '2026-12-06T01:00:00.000Z', lastRunAt: '2026-12-05T01:00:00.000Z', lastError: null, lastResult: { employed: 36, hired: 0, restored: 0, departed: 0, skipped: 0, updated: 0 } } })
    }
    if (url.pathname === '/api/admin/settings') {
      return route.fulfill({
        json: {
          settings: [{ key: 'sales_quote_urgent_daily_limit', label: '业务员每日可加急次数', description: '每位业务员每天可加急报价次数。', type: 'integer', min: 0, max: 99, value: 2 }],
          overview: {
            releaseId: '20261205-01',
            nodeVersion: 'v22.14.0',
            diskRetentionDays: 14,
            supplierCollaboration: { configured: true, env: '正式', dataScope: '正式业务', versionedSnapshot: true, hasTargetUrl: true },
            productionProgress: { enabled: true, flagEnabled: true, hasChatId: true, requirementsSource: 'follower' },
            publicApi: { tokenCount: 2, projectOwnerGrantCount: 3 },
            feishu: { oauthConfigured: true, eventSubscriptionConfigured: true },
          },
        },
      })
    }
    return route.fulfill({ status: 404, json: { error: 'unmocked_api' } })
  })
}

for (const viewport of [{ name: 'desktop', width: 1280, height: 820 }, { name: 'narrow', width: 900, height: 760 }]) {
  test(`operations 5-module redesign works cleanly on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await mockOperationsApi(page)
    await page.goto('/operations')

    // 1. Default lands on 运行监控 with badges for tasks & people
    await expect(page.getByRole('heading', { level: 1, name: '运行监控' })).toBeVisible()
    await expect(page.getByRole('tab', { name: '任务与协作（1）' })).toBeVisible()
    await expect(page.getByRole('tab', { name: '人员与权限（1）' })).toBeVisible()

    // Jump from monitor task card to 任务与协作
    await page.getByRole('button', { name: '查看任务队列与失败处理 →' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '任务与协作' })).toBeVisible()
    await expect(page.getByText('历史入站事件说明（142 条历史残留）')).toBeVisible()
    await page.getByRole('button', { name: '查看原始报错' }).click()
    await expect(page.getByText('upstream gateway took 15002ms')).toBeVisible()

    // Switch to 供应商协作（SRM） and verify general outbox + backfill (no hardcoded 2-contract notice)
    await page.getByRole('tab', { name: '供应商协作（SRM）' }).click()
    await expect(page.getByText('SRM 协作通道与人员名单')).toBeVisible()
    await expect(page.getByText('HT202612050001')).toBeVisible()
    await expect(page.getByText('仅逐笔处理本次获准的两份展晨合同')).toHaveCount(0)

    // Switch to 定时维护任务
    await page.getByRole('tab', { name: '定时维护任务' }).click()
    await expect(page.getByText('历史队列与载荷清理')).toBeVisible()

    // 3. 审计与追溯: production order search + timeline + interactive relationship graph + global logs
    await page.getByRole('tab', { name: '审计与追溯' }).click()
    await page.getByLabel('业务单号、SKU、客户名称或飞书记录 ID').fill('SC2026')
    await page.getByRole('button', { name: '查找' }).click()
    await expect(page.getByText('SC202612050008')).toBeVisible()
    await page.getByText('SC202612050008').click()
    await expect(page.getByText('指派跟单员')).toBeVisible()
    await page.getByRole('tab', { name: '单据关系' }).click()
    const graph = page.getByRole('region', { name: '单据关系图' })
    await expect(graph).toBeVisible()
    await expect(graph.getByText('BJ202612050001')).toBeVisible()
    await expect(graph.getByText('GF202612050003')).toBeVisible()
    await graph.getByRole('button', { name: /关系筛选/ }).click()
    await graph.getByRole('checkbox', { name: '下生产单' }).uncheck()
    await expect(graph.getByText('BJ202612050001')).toHaveCount(0)
    await expect(graph.getByText('已显示 2 张单据 · 1 条关系')).toBeVisible()
    await graph.getByRole('checkbox', { name: '下生产单' }).check()
    await expect(graph.getByText('BJ202612050001')).toBeVisible()

    await page.getByRole('tab', { name: '全局日志' }).click()
    await expect(page.getByText('报价已审核通过')).toBeVisible()

    // 4. 人员与权限: no 灰度启用 column, separated 权限申请 sub-tab
    await page.getByRole('tab', { name: '人员与权限（1）' }).click()
    await expect(page.getByText('业务员甲')).toBeVisible()
    await expect(page.getByText('灰度启用')).toHaveCount(0)
    await expect(page.getByText('有 1 条待审批权限申请')).toBeVisible()
    await page.getByRole('tab', { name: /权限申请/ }).click()
    await expect(page.getByText('王五')).toBeVisible()

    // 5. 系统配置: editable setting + read-only overview
    await page.getByRole('tab', { name: '系统配置' }).click()
    await expect(page.getByText('业务员每日可加急次数')).toBeVisible()
    await expect(page.getByText('系统接入与运行概览（只读）')).toBeVisible()
    await expect(page.getByText('外部开放接口（Jewelry AI）')).toBeVisible()

    // No horizontal page overflow at document root
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)
  })
}
