import { expect, test } from '@playwright/test'

const userPayload = {
  user: {
    unionId: 'e2e-admin-union',
    name: '测试管理员',
    enName: null,
    email: 'admin@example.com',
    avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  },
}

test('shows a recoverable error when the operations chunk fails to load', async ({ page }) => {
  let failNextChunk = true
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/admin/metrics', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generatedAt: '2026-09-01T12:34:56.000Z', health: { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }, jobs: { byStatus: {}, oldestPendingAgeSeconds: null }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null }, queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 0, deadLetterLast24h: 0, completed: 0, archived: 0 }, inbound: { pending: 0, livePending: 0, residual: 0, processed: 0, ignored: 0, failed: 0 } }) }))
  await page.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], total: 0, page: 1, pageSize: 50 }) }))
  await page.route('**/src/OperationsWorkspace.tsx*', async (route) => {
    if (failNextChunk) {
      failNextChunk = false
      await route.fulfill({ status: 503, contentType: 'text/plain', body: 'simulated chunk outage' })
      return
    }
    await route.continue()
  })

  await page.goto('/operations')
  await expect(page.getByRole('alert')).toContainText('页面加载失败')
  const reload = page.waitForEvent('load')
  await page.getByRole('button', { name: '重新加载' }).click()
  await reload
  await expect(page.getByRole('tab', { name: '同步', exact: true })).toBeVisible()
})

test('loads operations metrics and refreshes after retrying a dead-letter job', async ({ page }) => {
  let retried = false
  let retryRequests = 0
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/admin/metrics', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      generatedAt: '2026-09-01T12:34:56.000Z',
      health: { level: retried ? 'ok' : 'attention', title: retried ? '同步正常' : '需要关注', detail: retried ? '当前没有排队任务，24 小时内没有新的失败。' : '1 条历史失败待人工处理。' },
      jobs: { byStatus: { pending: 2, dead_letter: retried ? 0 : 1 }, oldestPendingAgeSeconds: 90 },
      outbox: { byStatus: { pending: 1 }, oldestPendingAgeSeconds: 30 },
      inboundEvents: { byStatus: { processed: 4 }, oldestPendingAgeSeconds: null },
      queue: { pending: 2, retrying: 0, running: 0, active: 2, oldestActiveAgeSeconds: 90, deadLetter: retried ? 0 : 1, deadLetterLast24h: 0, completed: 0, archived: 0 },
      inbound: { pending: 0, livePending: 0, residual: 0, processed: 4, ignored: 0, failed: 0 },
      deadLetterGroups: retried ? [] : [{ jobType: 'feishu.quote.sync', jobTypeLabel: '报价同步', errorSummary: 'RecordIdNotFound', errorLabel: '飞书记录不存在', count: 12, oldestDeadLetteredAt: '2026-08-30T12:30:00.000Z', latestDeadLetteredAt: '2026-09-01T12:30:00.000Z', recommendation: 'manual_review', recommendationLabel: '请先核对失败原因再决定是否重试', retryable: true }],
    }),
  }))
  await page.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ jobs: retried ? [] : [{ id: '00000000-0000-4000-8000-000000000001', jobType: 'feishu.quote.sync', jobTypeLabel: '报价同步', attempts: 5, maxAttempts: 5, lastError: '飞书请求超时', errorLabel: '飞书请求超时', createdAt: '2026-09-01T12:00:00.000Z', deadLetteredAt: '2026-09-01T12:30:00.000Z', outboxId: null, retryable: true, recommendationLabel: '请先核对失败原因再决定是否重试' }], total: retried ? 0 : 1, page: 1, pageSize: 50 }),
  }))
  await page.route('**/api/admin/jobs/*/retry', async (route) => {
    retryRequests += 1
    retried = true
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ retried: true, jobId: '00000000-0000-4000-8000-000000000001' }) })
  })
  await page.route('**/api/admin/jobs/*', async (route) => {
    if (route.request().url().includes('/retry')) {
      await route.fallback()
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobId: '00000000-0000-4000-8000-000000000001', status: 'pending', outboxStatus: 'pending' }) })
  })

  await page.goto('/operations')
  await page.getByRole('tab', { name: /^任务与协作/ }).click()
  await expect(page.getByText('当前排队')).toBeVisible()
  await expect(page.getByRole('heading', { name: '失败分类' })).toBeVisible()
  await expect(page.getByText('飞书记录不存在')).toBeVisible()
  await expect(page.getByText('飞书请求超时')).toBeVisible()
  const retryButton = page.getByRole('button', { name: /重试任务 报价同步/ })
  await retryButton.click()
  const dialog = page.getByRole('dialog', { name: '确认重试死信任务' })
  await expect(dialog).toContainText('重试后可能再次写入飞书')
  const cancel = dialog.getByRole('button', { name: '取消' })
  const confirm = dialog.getByRole('button', { name: '确认重试' })
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirm).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(retryButton).toBeFocused()
  expect(retryRequests).toBe(0)
  await retryButton.click()
  await page.getByRole('dialog', { name: '确认重试死信任务' }).getByRole('button', { name: '确认重试' }).click()
  await expect(page.getByText('暂无需要人工处理的失败')).toBeVisible()
  expect(retryRequests).toBe(1)
})

test('switches an administrator to sales permissions and restores the administrator workspaces', async ({ page }) => {
  const actingRoles: Array<string | null> = []
  const context = page.context()
  await context.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await context.route('**/api/admin/users', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) }))
  await context.route('**/api/auth/acting-role', async (route) => {
    actingRoles.push((route.request().postDataJSON() as { roleCode: string | null }).roleCode)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ actingRoleCode: actingRoles.at(-1) }) })
  })
  await context.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await context.route('**/api/quotes?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }) }))
  await context.route('**/api/admin/metrics', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generatedAt: '2026-09-01T12:34:56.000Z', health: { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }, jobs: { byStatus: {}, oldestPendingAgeSeconds: null }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null }, queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 0, deadLetterLast24h: 0, completed: 0, archived: 0 }, inbound: { pending: 0, livePending: 0, residual: 0, processed: 0, ignored: 0, failed: 0 } }) }))
  await context.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], total: 0, page: 1, pageSize: 50 }) }))

  await page.goto('/operations', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('tab', { name: '同步', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '身份切换' }).click()
  await expect(page.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeHidden()
  await page.getByRole('button', { name: '身份切换' }).click()
  await page.getByRole('button', { name: /测试管理员.*业务员/ }).click()

  await expect(page).toHaveURL(/\/quotes$/)
  await expect(page.getByText('当前身份为“测试管理员 · 业务员”')).toBeVisible()
  await expect(page.getByRole('heading', { name: '报价记录' })).toHaveCount(0)

  await page.getByRole('button', { name: /当前：测试管理员.*业务员/ }).click()
  const currentPanel = page.locator('[data-floating-window]')
  await expect(currentPanel.getByText('珠宝报价工作台', { exact: true })).toHaveCount(0)
  await expect(currentPanel.getByText('生产数据工作台', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '超级管理员（我的实际身份）' }).click()
  await expect(page.getByRole('button', { name: '身份切换', exact: true })).toBeVisible()
  const compactNav = page.getByRole('button', { name: '打开工作台导航', exact: true })
  const usesDrawer = await compactNav.isVisible()
  if (usesDrawer) await compactNav.click()
  const businessNav = page.getByRole('navigation', { name: '业务工作台' })
  await expect(businessNav.getByRole('link')).toHaveText(['珠宝报价', '生产数据', '工费审核', '合同下单'])
  const managementNav = page.getByRole('navigation', { name: usesDrawer ? '管理' : '管理工作台', exact: true })
  await expect(managementNav.getByRole('link')).toHaveText(['仪表盘', '数据管理', '运维管理'])
  for (const name of ['珠宝报价', '生产数据', '工费审核', '合同下单']) {
    await expect(managementNav.getByRole('link', { name, exact: true })).toHaveCount(0)
  }
  for (const description of ['创建并管理产品报价', '核验明细与审核工费', '生成、下发与追踪供应商合同', '同步、任务、权限与健康状态']) {
    await expect(page.locator('[data-app-header-bar]').getByText(description, { exact: true })).toHaveCount(0)
  }
  await managementNav.getByRole('link', { name: '运维管理', exact: true }).click()

  await expect(page).toHaveURL(/\/operations$/)
  await expect(page.getByRole('tab', { name: '同步', exact: true })).toBeVisible()
  expect(actingRoles).toEqual(['sales', null])
})

test('shows a traceable error when administrator role switching fails', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/admin/users', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) }))
  await page.route('**/api/auth/acting-role', async (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_acting_role', requestId: 'e2e-acting-role-1' }) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/admin/metrics', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generatedAt: '2026-09-01T12:34:56.000Z', health: { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }, jobs: { byStatus: {}, oldestPendingAgeSeconds: null }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null }, queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 0, deadLetterLast24h: 0, completed: 0, archived: 0 }, inbound: { pending: 0, livePending: 0, residual: 0, processed: 0, ignored: 0, failed: 0 } }) }))
  await page.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], total: 0, page: 1, pageSize: 50 }) }))

  await page.goto('/operations', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '身份切换' }).click()
  await page.getByRole('button', { name: /测试管理员.*业务员/ }).click()
  await expect(page.getByText('身份角色无效，请重新选择。 请求 ID：e2e-acting-role-1')).toBeVisible()
  await expect(page).toHaveURL(/\/operations$/)
})

test('retries loading administrator user permissions after a traceable failure', async ({ page }) => {
  let userRequests = 0
  let allowUsers = false
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/admin/users', async (route) => {
    userRequests += 1
    if (!allowUsers) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'admin_users_failed', requestId: 'e2e-admin-users-1' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) })
  })
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/admin/metrics', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generatedAt: '2026-09-01T12:34:56.000Z', health: { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }, jobs: { byStatus: {}, oldestPendingAgeSeconds: null }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null }, queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 0, deadLetterLast24h: 0, completed: 0, archived: 0 }, inbound: { pending: 0, livePending: 0, residual: 0, processed: 0, ignored: 0, failed: 0 } }) }))
  await page.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], total: 0, page: 1, pageSize: 50 }) }))

  await page.goto('/operations')
  await expect(page.getByRole('tab', { name: '同步', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '身份切换' }).click()
  await expect(page.getByText('无法读取用户权限，请稍后重试。 请求 ID：e2e-admin-users-1')).toBeVisible()
  allowUsers = true
  await page.getByRole('button', { name: '重新读取用户权限' }).click()
  await expect(page.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeVisible()
  expect(userRequests).toBeGreaterThanOrEqual(2)
})

test('filters identity-switcher search and shows Chinese permission labels', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/admin/users', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      users: [{
        unionId: 'on_chen',
        name: '陈灿雪',
        avatarUrl: null,
        isActive: true,
        roles: [{ code: 'sales', name: '业务员' }],
        permissions: [
          { workspace: 'quotation', actionKey: 'quote.reidentify', fieldKey: null, effect: 'allow' },
          { workspace: 'quotation', actionKey: 'quote.submit_review', fieldKey: null, effect: 'allow' },
          { workspace: 'quotation', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' },
        ],
      }],
    }),
  }))
  await page.route('**/api/auth/acting-role', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ actingRoleCode: null }) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }) }))
  await page.route('**/api/admin/metrics', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generatedAt: '2026-09-01T12:34:56.000Z', health: { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }, jobs: { byStatus: {}, oldestPendingAgeSeconds: null }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null }, queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 0, deadLetterLast24h: 0, completed: 0, archived: 0 }, inbound: { pending: 0, livePending: 0, residual: 0, processed: 0, ignored: 0, failed: 0 } }) }))
  await page.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], total: 0, page: 1, pageSize: 50 }) }))

  await page.goto('/operations', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '身份切换' }).click()
  await expect(page.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeVisible()
  await expect(page.getByRole('button', { name: '测试管理员 · 业务员' })).toBeVisible()
  await expect(page.getByRole('button', { name: /陈灿雪/ })).toBeVisible()

  await page.getByLabel('搜索姓名或角色').fill('陈灿')
  await expect(page.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeVisible()
  await expect(page.getByRole('button', { name: '测试管理员 · 业务员' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /陈灿雪/ })).toBeVisible()
  await expect(page.getByText('没有匹配的人员或角色')).toHaveCount(0)

  await page.getByRole('button', { name: /陈灿雪/ }).click()
  await expect(page.getByRole('button', { name: /预览：陈灿雪/ })).toBeVisible()
  await page.getByRole('button', { name: /预览：陈灿雪/ }).click()
  const panel = page.locator('[data-floating-window]')
  await expect(panel.getByText('珠宝报价工作台', { exact: true })).toHaveCount(0)
  await expect(panel.getByText('生产数据工作台', { exact: true })).toHaveCount(0)
  await expect(panel.getByText('重新识别', { exact: true })).toBeVisible()
  await expect(panel.getByText('提交审核', { exact: true })).toBeVisible()
  await expect(panel.getByText('仅预览入口和权限，资料读取仍按本人权限，不能代替他人操作。', { exact: true })).toBeVisible()
  await expect(panel.getByText('quote.reidentify')).toHaveCount(0)
  await expect(panel.getByText('quote.submit_review')).toHaveCount(0)
})

const emptyMetrics = {
  generatedAt: '2026-09-01T12:34:56.000Z',
  health: { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' },
  jobs: { byStatus: {}, oldestPendingAgeSeconds: null },
  outbox: { byStatus: {}, oldestPendingAgeSeconds: null },
  inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null },
  queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 0, deadLetterLast24h: 0, completed: 0, archived: 0 },
  inbound: { pending: 0, livePending: 0, residual: 0, processed: 0, ignored: 0, failed: 0 },
}

test('looks up a record timeline, export files, and reviews an access request', async ({ page }) => {
  let accessStatus: 'pending' | 'approved' = 'pending'
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/admin/metrics', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptyMetrics) }))
  await page.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], total: 0, page: 1, pageSize: 50 }) }))
  await page.route('**/api/admin/records?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      query: 'recABC123',
      records: [{
        id: 'quote-id',
        kind: 'quote',
        kindLabel: '珠宝报价',
        recordId: 'recABC123',
        status: '报价审核',
        customer: '测试客户',
        updatedAt: '2026-09-13T00:00:00.000Z',
        href: '/quotes/recABC123',
      }],
    }),
  }))
  await page.route('**/api/admin/records/**/timeline', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      record: {
        id: 'quote-id',
        kind: 'quote',
        kindLabel: '珠宝报价',
        recordId: 'recABC123',
        status: '报价审核',
        customer: '测试客户',
        updatedAt: '2026-09-13T00:00:00.000Z',
        href: '/quotes/recABC123',
      },
      events: [
        { id: 's1', kind: 'save', kindLabel: '保存', type: 'quote.pricing.save', typeLabel: '保存计价', title: '保存计价', detail: '第 2 版', actorName: '报价员', status: 'quote_review', statusLabel: '报价审核', createdAt: '2026-09-13T00:02:00.000Z', downloadHref: null },
        { id: 'c1', kind: 'comment', kindLabel: '评论', type: 'quoter_note', typeLabel: '报价员备注', title: '报价员备注内容', detail: null, actorName: '报价员', status: null, statusLabel: null, createdAt: '2026-09-13T00:01:00.000Z', downloadHref: null },
        { id: 'n1', kind: 'notification', kindLabel: '通知', type: 'quote.submit_review', typeLabel: '报价提交审核', title: '报价待审核', detail: '请处理', actorName: '业务员', status: null, statusLabel: null, createdAt: '2026-09-13T00:00:00.000Z', downloadHref: null },
        { id: 'j1', kind: 'job', kindLabel: '任务', type: 'feishu.quote.sync', typeLabel: '报价同步', title: '报价同步', detail: null, actorName: null, status: 'completed', statusLabel: '已完成', createdAt: '2026-09-13T00:00:30.000Z', downloadHref: null },
      ],
    }),
  }))
  await page.route('**/api/admin/exports?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      items: [{
        id: '11111111-1111-4111-8111-111111111111',
        fileName: '供应商合同.xlsx',
        recordCount: 2,
        actorName: '采购员',
        exportedAt: '2026-09-13T00:00:00.000Z',
        relatedRecordIds: ['recCONTRACT'],
        downloadable: true,
        href: '/api/admin/exports/11111111-1111-4111-8111-111111111111/file',
      }],
      total: 1,
      page: 1,
      pageSize: 50,
    }),
  }))
  const salesUser = { unionId: 'on_sales', name: '业务员甲', avatarUrl: null, isActive: true, defaultQuoter: null as { unionId: string; name: string } | null, roles: [{ code: 'sales', name: '业务员' }] }
  let lastUsersUrl = ''
  let savedRoleCodes: string[] | null = null
  let savedDefaultQuoter: string | null = null
  const savedRoles: Array<{ unionId: string; roleCodes: string[] }> = []
  const savedDefaultQuoters: Array<{ unionId: string; defaultQuoterUnionId: string | null }> = []
  const roleNames: Record<string, string> = {
    super_admin: '超级管理员',
    quoter: '报价员',
    design_dev: '设计开发',
    sales: '业务员',
    boss: '老板',
    purchaser: '采购员',
    order_follower: '跟单员',
    labor_fee_reader: '确认工费只读',
  }
  let contactSyncPosted = false
  await page.route('**/api/admin/users**', async (route) => {
    const url = route.request().url()
    if (url.includes('/role') || url.includes('/employment') || url.includes('/default-quoter')) {
      await route.fallback()
      return
    }
    lastUsersUrl = url
    const parsed = new URL(url)
    const pageNo = Number(parsed.searchParams.get('page') ?? '1')
    const query = parsed.searchParams.get('q') ?? ''
    const status = parsed.searchParams.get('status') ?? 'all'
    const role = parsed.searchParams.get('role') ?? ''
    const currentSales = {
      ...salesUser,
      isActive: salesUser.isActive,
      defaultQuoter: savedDefaultQuoter === 'on_sales'
        ? { unionId: 'on_sales', name: '业务员甲' }
        : savedDefaultQuoter === 'on_quoter'
          ? { unionId: 'on_quoter', name: '报价员乙' }
          : salesUser.defaultQuoter,
      roles: savedRoleCodes?.includes('quoter')
        ? [{ code: 'quoter', name: '报价员' }, { code: 'sales', name: '业务员' }]
        : salesUser.roles,
    }
    const pageTwo = { unionId: 'on_page2', name: '第二页人员', avatarUrl: null, isActive: true, roles: [] }
    const matchesSales = !query || currentSales.name.includes(query)
    const statusOk = status === 'all' || (status === 'active' ? currentSales.isActive : !currentSales.isActive)
    const roleOk = !role || currentSales.roles.some((item) => item.code === role)
    const users = query
      ? (matchesSales && statusOk && roleOk ? [currentSales] : [])
      : role
        ? (statusOk && roleOk ? [currentSales] : [])
        : pageNo === 2
          ? [pageTwo]
          : (statusOk ? [currentSales, ...Array.from({ length: 19 }, (_, index) => ({ unionId: `on_other_${index}`, name: `同事${index + 1}`, avatarUrl: null, isActive: true, roles: [] }))] : [])
    const total = query || role ? users.length : (statusOk ? 21 : 0)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        total,
        page: pageNo,
        pageSize: 20,
        users,
        defaultQuoterOptions: [
          { unionId: 'on_quoter', name: '报价员乙', avatarUrl: null },
          ...(savedRoleCodes?.includes('quoter') ? [{ unionId: 'on_sales', name: '业务员甲', avatarUrl: null }] : []),
        ],
      }),
    })
  })
  await page.route('**/api/admin/access-requests?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      total: 1,
      page: 1,
      pageSize: 50,
      requests: [{
        id: '11111111-1111-4111-8111-111111111111',
        applicantUnionId: 'on_applicant',
        applicantName: '测试申请人',
        roleCode: 'sales',
        roleName: '业务员',
        status: accessStatus,
        grantStatus: accessStatus === 'approved' ? 'pending' : null,
        reviewerName: accessStatus === 'approved' ? '测试管理员' : null,
        createdAt: '2026-09-13T00:00:00.000Z',
        reviewedAt: accessStatus === 'approved' ? '2026-09-13T00:05:00.000Z' : null,
      }],
    }),
  }))
  await page.route('**/api/admin/users/*/default-quoter', async (route) => {
    const unionId = new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
    const defaultQuoterUnionId = (route.request().postDataJSON() as { defaultQuoterUnionId: string | null }).defaultQuoterUnionId
    savedDefaultQuoters.push({ unionId, defaultQuoterUnionId })
    if (unionId === 'on_sales') savedDefaultQuoter = defaultQuoterUnionId
    const name = unionId === 'on_sales'
      ? '业务员甲'
      : unionId.startsWith('on_other_')
        ? `同事${Number(unionId.slice('on_other_'.length)) + 1}`
        : unionId
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId,
          name,
          avatarUrl: null,
          isActive: true,
          defaultQuoter: defaultQuoterUnionId === 'on_sales'
            ? { unionId: 'on_sales', name: '业务员甲' }
            : defaultQuoterUnionId
              ? { unionId: defaultQuoterUnionId, name: '报价员乙' }
              : null,
          roles: unionId === 'on_sales' && savedRoleCodes?.includes('quoter')
            ? [{ code: 'quoter', name: '报价员' }, { code: 'sales', name: '业务员' }]
            : unionId === 'on_sales'
              ? [{ code: 'sales', name: '业务员' }]
              : [],
        },
      }),
    })
  })
  await page.route('**/api/admin/contact-sync', async (route) => {
    if (route.request().method() === 'POST') {
      contactSyncPosted = true
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ alreadyRunning: false, job: { id: 'job-1', status: 'pending', availableAt: '2026-09-14T03:00:00.000Z' } }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: contactSyncPosted ? 'pending' : 'idle',
        running: false,
        nextRunAt: '2026-09-15T02:00:00.000Z',
        lastRunAt: '2026-09-14T02:00:00.000Z',
        lastError: null,
        lastResult: { employed: 8, hired: 1, restored: 0, departed: 0, skipped: 0, updated: 0 },
      }),
    })
  })
  await page.route('**/api/admin/users/*/role', async (route) => {
    const unionId = new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
    const roleCodes = (route.request().postDataJSON() as { roleCodes: string[] }).roleCodes
    savedRoles.push({ unionId, roleCodes })
    if (unionId === 'on_sales') savedRoleCodes = roleCodes
    const name = unionId === 'on_sales'
      ? '业务员甲'
      : unionId.startsWith('on_other_')
        ? `同事${Number(unionId.slice('on_other_'.length)) + 1}`
        : unionId
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId,
          name,
          avatarUrl: null,
          isActive: true,
          roles: roleCodes.map((code) => ({ code, name: roleNames[code] ?? code })),
        },
      }),
    })
  })
  await page.route('**/api/admin/access-requests/*/review', async (route) => {
    accessStatus = 'approved'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        request: {
          id: '11111111-1111-4111-8111-111111111111',
          applicantUnionId: 'on_applicant',
          applicantName: '测试申请人',
          roleCode: 'sales',
          roleName: '业务员',
          status: 'approved',
          grantStatus: 'pending',
          reviewerName: '测试管理员',
          createdAt: '2026-09-13T00:00:00.000Z',
          reviewedAt: '2026-09-13T00:05:00.000Z',
        },
      }),
    })
  })

  await page.goto('/operations')
  await expect(page.getByRole('tab', { name: /^任务与协作/ })).toBeVisible()
  const audit = page.getByRole('tab', { name: '审计与追溯' })
  const people = page.getByRole('tab', { name: /^人员与权限/ })
  await expect(audit).toBeVisible()
  await expect(people).toBeVisible()
  await expect(page.getByRole('tab', { name: '系统配置', exact: true })).toBeVisible()

  await audit.click()
  await expect(page.getByText('不再写入飞书日志表')).toHaveCount(0)
  await expect(page.getByText('不会读取飞书业务数据')).toHaveCount(0)
  await page.getByLabel('业务单号、SKU、客户名称或飞书记录 ID').fill('recABC123')
  await page.getByRole('button', { name: '查找' }).click()
  await expect(page.getByRole('heading', { name: 'recABC123', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '珠宝报价 recABC123' }).getByText('珠宝报价', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '打开详情' })).toHaveAttribute('href', '/quotes/recABC123')
  await page.getByRole('heading', { name: 'recABC123', exact: true }).click()
  await expect(page.getByText('报价员备注内容')).toBeVisible()
  await expect(page.getByText('报价待审核')).toBeVisible()
  const syncEvent = page.getByRole('listitem').filter({ hasText: '报价同步' })
  await expect(syncEvent.getByText('已完成', { exact: true })).toBeVisible()

  await page.getByRole('tab', { name: '合同导出归档' }).click()
  await expect(page.getByText('合同导出文件保存在本地')).toHaveCount(0)
  await expect(page.getByText('新导出不再投影')).toHaveCount(0)
  await expect(page.getByText('供应商合同.xlsx')).toBeVisible()
  await expect(page.getByRole('button', { name: '下载 供应商合同.xlsx' })).toBeVisible()

  await people.click()
  await expect(page.getByRole('tab', { name: /权限申请/ })).toBeVisible()
  await expect(page.getByText('业务员甲')).toBeVisible()
  await expect(page.getByRole('heading', { name: '运维管理' })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: 'union_id' })).toHaveCount(0)
  await expect(page.getByText('on_sales')).toHaveCount(0)
  await expect(page.getByText('on_applicant')).toHaveCount(0)
  await expect(page.getByText('共 21 人')).toBeVisible()
  await page.getByLabel('筛选角色').selectOption({ label: '业务员' })
  await expect.poll(() => lastUsersUrl).toContain('role=sales')
  await expect(page.getByText('共 1 人')).toBeVisible()
  await expect(page.getByText('业务员甲')).toBeVisible()
  await expect(page.getByText('同事1')).toHaveCount(0)
  await page.getByLabel('筛选角色').selectOption({ label: '全部角色' })
  await expect(page.getByText('共 21 人')).toBeVisible()
  await expect(page.getByRole('button', { name: '立即更新' })).toBeVisible()
  await expect(page.getByText('不读写飞书人员表')).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '保存' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '保存已修改', exact: true })).toBeDisabled()
  const roleBox = await page.getByLabel('业务员甲的角色').boundingBox()
  const quoterBox = await page.getByLabel('业务员甲的默认报价员').boundingBox()
  expect(roleBox?.width ?? 999).toBeLessThan(200)
  expect(quoterBox?.width ?? 999).toBeLessThan(200)
  await page.getByLabel('同事1的角色').click()
  const colleagueRoles = page.getByRole('listbox', { name: '同事1的角色' })
  await expect(colleagueRoles).toBeInViewport()
  await expect(colleagueRoles.getByRole('checkbox', { name: '超级管理员' })).toBeFocused()
  await colleagueRoles.getByRole('checkbox', { name: '业务员' }).check()
  await page.screenshot({ path: test.info().outputPath('people-role-viewport.png') })
  await page.keyboard.press('Escape')
  await page.getByLabel('同事2的角色').click()
  await page.getByRole('listbox', { name: '同事2的角色' }).getByRole('checkbox', { name: '业务员' }).check()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '保存已修改（2）' }).click()
  const batchDialog = page.getByRole('dialog', { name: '保存已修改人员' })
  await expect(batchDialog).toContainText('同事1、同事2')
  await expect(batchDialog).toContainText('保存后立即生效')
  await batchDialog.getByRole('button', { name: '确认保存' }).click()
  await expect.poll(() => savedRoles).toEqual([
    { unionId: 'on_other_0', roleCodes: ['sales'] },
    { unionId: 'on_other_1', roleCodes: ['sales'] },
  ])
  await expect(page.getByRole('button', { name: '保存已修改', exact: true })).toBeDisabled()
  await expect(page.getByText('办理离职')).toHaveCount(0)
  await page.getByRole('button', { name: '下一页人员' }).click()
  await expect(page.getByText('第二页人员')).toBeVisible()
  await page.getByRole('button', { name: '上一页人员' }).click()
  await expect(page.getByText('业务员甲')).toBeVisible()
  await page.getByLabel('搜索姓名').fill('业务员甲')
  await expect.poll(() => decodeURIComponent(lastUsersUrl)).toContain('q=业务员甲')
  await expect(page.getByText('共 1 人')).toBeVisible()
  await page.getByLabel('业务员甲的角色').click()
  const salesRoles = page.getByRole('listbox', { name: '业务员甲的角色' })
  await expect(salesRoles).toBeVisible()
  await salesRoles.getByRole('checkbox', { name: '报价员', exact: true }).check()
  await expect(salesRoles.getByRole('checkbox', { name: '业务员', exact: true })).toBeChecked()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '保存已修改（1）' }).click()
  const roleDialog = page.getByRole('dialog', { name: '保存角色' })
  await expect(roleDialog).toContainText('保存后立即生效')
  await expect(roleDialog).not.toContainText('飞书人员表')
  await roleDialog.getByRole('button', { name: '确认保存' }).click()
  await expect.poll(() => savedRoleCodes).toEqual(['quoter', 'sales'])
  await expect(page.getByLabel('业务员甲的角色')).toContainText('报价员、业务员')
  await page.getByLabel('业务员甲的默认报价员').click()
  await page.getByRole('option', { name: '业务员甲' }).click()
  await page.getByRole('button', { name: '保存已修改（1）' }).click()
  await page.getByRole('dialog', { name: '保存默认报价员' }).getByRole('button', { name: '确认保存' }).click()
  await expect.poll(() => savedDefaultQuoter).toBe('on_sales')
  await expect(page.getByLabel('业务员甲的默认报价员')).toContainText('业务员甲')
  await page.getByRole('button', { name: '立即更新' }).click()
  await expect.poll(() => contactSyncPosted).toBe(true)
  await page.getByRole('tab', { name: /权限申请/ }).click()
  await expect(page.getByRole('heading', { name: '权限申请' })).toBeVisible()
  await expect(page.getByText('测试申请人')).toBeVisible()
  await expect(page.getByText('on_applicant')).toHaveCount(0)
  await expect(page.getByText('同意后会写入本地角色，与卡片审批同一条路径。')).toHaveCount(0)
  await page.getByRole('button', { name: '同意' }).click()
  const grantDialog = page.getByRole('dialog', { name: '同意开通权限' })
  await expect(grantDialog).toContainText('写入本地角色')
  await expect(grantDialog).not.toContainText('飞书人员表')
  await grantDialog.getByRole('button', { name: '确认同意' }).click()
  await expect(page.getByText('已同意')).toBeVisible()
})

test('lets a super administrator change the salesperson daily quote-urgent limit', async ({ page }) => {
  const setting = {
    key: 'sales_quote_urgent_daily_limit',
    label: '业务员每日可加急次数',
    description: '每位业务员每个北京自然日可加急报价的次数，含加急提交和报价审核中的独立加急。改为 0 则当天不能加急。',
    type: 'integer',
    min: 0,
    max: 99,
    value: 2,
  }
  let saved: { key: string; value: number } | null = null
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/admin/metrics', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generatedAt: '2026-09-01T12:34:56.000Z', health: { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }, jobs: { byStatus: {}, oldestPendingAgeSeconds: null }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null }, queue: { pending: 0, retrying: 0, running: 0, active: 0, oldestActiveAgeSeconds: null, deadLetter: 0, deadLetterLast24h: 0, completed: 0, archived: 0 }, inbound: { pending: 0, livePending: 0, residual: 0, processed: 0, ignored: 0, failed: 0 } }) }))
  await page.route('**/api/admin/dead-letter-jobs?*', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobs: [], total: 0, page: 1, pageSize: 50 }) }))
  await page.route('**/api/admin/settings', async (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON() as { key: string; value: number }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, value: saved.value, settings: [{ ...setting, value: saved.value }] }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ settings: [setting] }) })
  })

  await page.goto('/operations')
  await page.getByRole('tab', { name: '系统配置', exact: true }).click()
  const input = page.getByRole('spinbutton', { name: '业务员每日可加急次数' })
  await expect(input).toHaveValue('2')
  await expect(page.getByRole('button', { name: '保存' })).toBeDisabled()
  await input.fill('3')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByText('已保存')).toBeVisible()
  expect(saved).toEqual({ key: 'sales_quote_urgent_daily_limit', value: 3 })
  await expect(input).toHaveValue('3')
})
