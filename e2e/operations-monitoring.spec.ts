import { expect, test, type Page, type Route } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import type { SystemMonitoringSnapshot } from '../shared/system-monitoring'

function snapshot(): SystemMonitoringSnapshot {
  const now = Date.now()
  return {
    generatedAt: new Date(now).toISOString(), refreshIntervalSeconds: 10, retentionMinutes: 15,
    status: { level: 'attention', title: '需要关注', detail: '生产资料读取存在积压。' },
    checks: [
      { key: 'worker', label: '后台服务', state: 'ok', detail: '心跳及时' },
      { key: 'watchdog', label: '运行守护', state: 'unknown', detail: '尚未接入' },
      { key: 'release', label: '版本检查', state: 'attention', detail: '后台服务版本待核对' },
    ],
    runtime: { releaseId: '20261117-135605048', nodeVersion: 'v24.11.0', startedAt: new Date(now - 3_600_000).toISOString(), uptimeSeconds: 3600 },
    host: { cpuPercent: 31.5, logicalCpus: 8, memoryUsedBytes: 6 * 1024 ** 3, memoryTotalBytes: 16 * 1024 ** 3, disk: { totalBytes: 500 * 1024 ** 3, availableBytes: 123 * 1024 ** 3 } },
    process: { cpuPercent: 12.5, memoryRssBytes: 123 * 1024 ** 2, heapUsedBytes: 32 * 1024 ** 2, heapTotalBytes: 64 * 1024 ** 2, eventLoopP95Ms: 1.5, eventLoopUtilizationPercent: 2.5 },
    http: { windowSeconds: 300, count: 312, latencySampleCount: 312, errors5xx: 2, errors4xx: 4, requestsPerMinute: 62.4, averageMs: 51, p95Ms: 187, active: 3, sseConnections: 7 },
    database: { state: 'ok', latencyMs: 4, poolTotal: 6, poolIdle: 3, poolWaiting: 0, poolMax: 9, totalConnections: 14, maxConnections: 100, lockWaiters: 0, sizeBytes: 3 * 1024 ** 3, waitP95Ms: 2, queryP95Ms: 12 },
    tasks: { active: 11, retrying: 4, running: 2, paused: 3, scheduled: 8, oldestActiveAgeSeconds: 90, completedLast5m: 29, deadLetter: 7, deadLetterLast24h: 1,
      lanes: [
        { label: '珠宝报价读取', active: 1, retrying: 0, completedLast5m: 17 },
        { label: '工费报价单读取', active: 2, retrying: 1, completedLast5m: 8 },
        { label: '生产资料读取', active: 8, retrying: 3, completedLast5m: 4 },
      ] },
    history: [60, 30, 0].map((seconds, index) => ({ at: new Date(now - seconds * 1000).toISOString(), cpuPercent: 10 + index * 10, memoryPercent: 37.5, requestP95Ms: index === 1 ? null : 187, requestsPerMinute: 62.4, queueActive: 11 })),
  }
}

async function mockBase(page: Page) {
  const calls: string[] = []
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    calls.push(url.pathname)
    // No test can fall through to a real API or external write.
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'monitor-admin', name: '测试管理员', roles: [{ code: 'super_admin', name: '超级管理员' }] } } })
    if (url.pathname.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/admin/metrics') return route.fulfill({ json: { generatedAt: new Date().toISOString(), health: { level: 'ok', title: '同步正常', detail: '没有排队任务。' }, jobs: { byStatus: {}, oldestPendingAgeSeconds: null }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null } } })
    if (url.pathname === '/api/admin/dead-letter-jobs') return route.fulfill({ json: { jobs: [], total: 0, page: 1, pageSize: 50 } })
    if (url.pathname === '/api/admin/users') return route.fulfill({ json: { users: [{ unionId: 'person-1', name: '测试员工', isActive: true, roles: [{ code: 'sales', name: '业务员' }], defaultQuoter: null, grayEnabled: false, avatarUrl: null }], total: 1, page: 1 } })
    if (url.pathname === '/api/admin/access-requests') return route.fulfill({ json: { requests: [] } })
    if (url.pathname === '/api/admin/contact-sync') return route.fulfill({ json: { status: 'idle', running: false, nextRunAt: null, lastRunAt: null, lastError: null, lastResult: null } })
    if (url.pathname === '/api/admin/settings') return route.fulfill({ json: { settings: [{ key: 'test_limit', label: '读取并发上限', description: '限制同时读取的数量。', type: 'integer', min: 1, max: 100, value: 10 }] } })
    return route.fulfill({ status: 404, json: { error: 'not_found' } })
  })
  return calls
}

async function openMonitor(page: Page, handler?: (route: Route) => Promise<unknown>) {
  const calls = await mockBase(page)
  let reads = 0
  await page.route('**/api/admin/system-monitoring', async route => {
    reads++
    if (handler) await handler(route)
    else await route.fulfill({ json: snapshot() })
  })
  await page.goto('/operations?view=monitor')
  await expect(page.getByRole('tab', { name: '运行监控', exact: true })).toHaveAttribute('aria-selected', 'true')
  return { calls, reads: () => reads }
}

test('monitor opens directly and presents real metrics, gaps and responsive hierarchy', async ({ page }, info) => {
  await openMonitor(page)
  const panel = page.getByRole('tabpanel', { name: '运行监控', exact: true })
  await expect(panel.getByRole('heading', { name: '服务器资源' })).toBeVisible()
  await expect(panel.getByText('31.5%', { exact: true })).toBeVisible()
  await expect(panel.getByText('123 MB', { exact: true })).toBeVisible()
  await expect(panel.getByText('187 毫秒', { exact: true }).first()).toBeVisible()
  await expect(panel.getByText('生产资料读取', { exact: true })).toBeVisible()
  await expect(panel.getByText('当前排队', { exact: true })).toBeVisible()
  await expect(panel.getByText('定时等待', { exact: true })).toBeVisible()
  await expect(panel.getByText('待处理', { exact: true })).toHaveCount(3)
  await expect(panel.getByText(/含自动重试等待与运行中，不含暂停或未到期定时任务/)).toBeVisible()
  await expect(panel.getByRole('img', { name: /排队与处理中趋势/ })).toBeVisible()
  await expect(panel.getByText(/到期任务|尚未到期任务/)).toHaveCount(0)
  await expect(panel.getByText('尚未接入', { exact: true })).toBeVisible()
  await expect(panel.getByRole('img', { name: /接口完成耗时趋势/ })).toBeVisible()
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('monitor-viewport-top.png') })
  await panel.getByRole('heading', { name: '数据库与连接' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('monitor-viewport-database.png') })
  await panel.getByRole('heading', { name: '任务与读取链路' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('monitor-viewport-lower.png') })
  await panel.getByRole('heading', { name: '最近15分钟趋势' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('monitor-viewport-trends.png') })
  await writeFile(info.outputPath('monitor-visible-text.txt'), await page.getByRole('region', { name: '运维中心', exact: true }).innerText(), 'utf8')
  await page.screenshot({ path: info.outputPath('monitor-overview.png'), fullPage: true })
})

test('visible polling, pause and resume never refresh personnel or configuration drafts', async ({ page }) => {
  await page.clock.install()
  const state = await openMonitor(page)
  await expect(page.getByText('31.5%', { exact: true })).toBeVisible()
  const initialReads = state.reads()
  await page.clock.fastForward(10_100)
  await expect.poll(state.reads).toBe(initialReads + 1)
  await page.getByRole('button', { name: '暂停自动刷新' }).click()
  await page.clock.fastForward(30_000)
  expect(state.reads()).toBe(initialReads + 1)
  await page.getByRole('button', { name: '恢复自动刷新' }).click()
  await expect.poll(state.reads).toBe(initialReads + 2)
  await page.getByRole('tab', { name: '系统配置', exact: true }).click()
  await page.getByRole('spinbutton', { name: '读取并发上限' }).fill('19')
  const settingsReads = state.calls.filter(path => path === '/api/admin/settings').length
  await page.getByRole('tab', { name: '人员与权限', exact: true }).click()
  await expect(page.getByRole('heading', { name: '本地人员' })).toBeVisible()
  await page.getByRole('button', { name: '测试员工的角色' }).click()
  await page.getByRole('checkbox', { name: '采购员', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '保存已修改（1）' })).toBeEnabled()
  const peopleReads = state.calls.filter(path => path === '/api/admin/users').length
  await page.getByRole('tab', { name: '运行监控', exact: true }).click()
  await page.clock.fastForward(20_000)
  expect(state.calls.filter(path => path === '/api/admin/users')).toHaveLength(peopleReads)
  await page.getByRole('tab', { name: '系统配置', exact: true }).click()
  await expect(page.getByRole('spinbutton', { name: '读取并发上限' })).toHaveValue('19')
  expect(state.calls.filter(path => path === '/api/admin/settings')).toHaveLength(settingsReads)
  await page.getByRole('tab', { name: '人员与权限', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存已修改（1）' })).toBeEnabled()
  await expect.poll(() => state.calls.filter(path => path === '/api/admin/users').length).toBeGreaterThan(peopleReads)
})

test('temporary or malformed response retains timestamped values and allows retry; unavailable endpoint is explicit', async ({ page }) => {
  let fail = false
  let malformed = false
  let missingVersion = false
  await openMonitor(page, route => {
    if (fail) return route.fulfill({ status: 404, json: { error: 'not_found' } })
    const data = snapshot()
    return route.fulfill({ json: { ...data, runtime: { ...data.runtime, releaseId: malformed ? { value: 'invalid' } : missingVersion ? null : data.runtime.releaseId } } })
  })
  await expect(page.getByText('31.5%', { exact: true })).toBeVisible()
  fail = true
  await page.getByRole('button', { name: '刷新系统监控', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('连接中断')
  await expect(page.getByRole('alert')).toContainText('数据过期')
  await expect(page.getByRole('alert')).toContainText('上次成功')
  await expect(page.getByText('31.5%', { exact: true })).toBeVisible()
  fail = false
  await page.getByRole('button', { name: '重试监控连接' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  malformed = true
  await page.getByRole('button', { name: '刷新系统监控', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('连接中断')
  await expect(page.getByText('31.5%', { exact: true })).toBeVisible()
  await expect(page.getByText('20261117-135605048', { exact: true })).toBeVisible()
  malformed = false
  missingVersion = true
  await page.getByRole('button', { name: '重试监控连接' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText('未接入', { exact: true })).toBeVisible()
})

for (const status of [401, 403]) {
  test(`access ${status} clears every metric and stops automatic requests`, async ({ page }) => {
    await page.clock.install()
    let deny = false
    const state = await openMonitor(page, route => deny ? route.fulfill({ status, json: { error: status === 401 ? 'unauthenticated' : 'forbidden' } }) : route.fulfill({ json: snapshot() }))
    await expect(page.getByText('31.5%', { exact: true })).toBeVisible()
    const initialReads = state.reads()
    deny = true
    await page.getByRole('button', { name: '刷新系统监控', exact: true }).click()
    await expect(page.getByText('31.5%', { exact: true })).toHaveCount(0)
    await expect(page.getByText('123 MB', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('img', { name: /趋势/ })).toHaveCount(0)
    await page.clock.fastForward(40_000)
    expect(state.reads()).toBe(initialReads + 1)
  })
}

test('hidden page stops reads and restores immediately; cancelled late response never fills values', async ({ page }) => {
  await page.clock.install()
  const releases: Array<() => void> = []
  let delayed = true
  const state = await openMonitor(page, async route => {
    const wasDelayed = delayed
    const old = snapshot()
    old.host.cpuPercent = 99.9
    if (wasDelayed) await new Promise<void>(resolve => { releases.push(resolve) })
    await route.fulfill({ json: wasDelayed ? old : snapshot() }).catch(() => undefined)
  })
  const initialReads = state.reads()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.fastForward(30_000)
  expect(state.reads()).toBe(initialReads)
  delayed = false
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.getByText('31.5%', { exact: true })).toBeVisible()
  releases.forEach(release => release())
  await expect(page.getByText('99.9%', { exact: true })).toHaveCount(0)
  expect(state.reads()).toBe(initialReads + 1)
})

test('slow requests time out without overlap and missing history does not create a curve', async ({ page }) => {
  await page.clock.install()
  const releases: Array<() => void> = []
  const state = await openMonitor(page, async route => {
    await new Promise<void>(resolve => { releases.push(resolve) })
    const data = snapshot()
    data.history = []
    data.host.cpuPercent = null
    await route.fulfill({ json: data }).catch(() => undefined)
  })
  const initialReads = state.reads()
  await expect(page.getByRole('button', { name: '刷新系统监控', exact: true })).toBeDisabled()
  await page.clock.runFor(7000)
  expect(state.reads()).toBe(initialReads)
  await page.clock.runFor(1100)
  await expect(page.getByRole('alert')).toContainText('超时')
  expect(state.reads()).toBe(initialReads)
  releases.forEach(release => release())
  await page.unroute('**/api/admin/system-monitoring')
  await page.route('**/api/admin/system-monitoring', route => { const data = snapshot(); data.history = []; data.host.cpuPercent = null; return route.fulfill({ json: data }) })
  await page.getByRole('button', { name: '重试监控连接' }).click()
  await expect(page.getByText('尚无采样', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('31.5%', { exact: true })).toHaveCount(0)
  await expect(page.locator('[data-monitor-trend] polyline')).toHaveCount(0)
})

test('390px phone retains usable monitoring controls and no content overflow', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openMonitor(page)
  const panel = page.getByRole('tabpanel', { name: '运行监控', exact: true })
  await expect(panel.getByRole('heading', { name: '服务器资源' })).toBeVisible()
  expect(await panel.evaluate(el => ({ fits: el.scrollWidth <= el.clientWidth, right: el.getBoundingClientRect().right })).then(result => result.fits && result.right <= 390)).toBe(true)
  expect(await panel.getByRole('status').evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(220)
  await page.getByRole('button', { name: '暂停自动刷新' }).click()
  await expect(page.getByRole('button', { name: '恢复自动刷新' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('monitor-phone-top.png') })
  await panel.getByRole('heading', { name: '任务与读取链路' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('monitor-phone-lower.png') })
  await panel.getByRole('heading', { name: '最近15分钟趋势' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('monitor-phone-trends.png') })
  await page.screenshot({ path: info.outputPath('monitor-phone.png'), fullPage: true })
})

test('default synchronization entry and original names remain available', async ({ page }) => {
  await mockBase(page)
  await page.goto('/operations')
  await expect(page.getByRole('tab', { name: '运行监控', exact: true })).toHaveAttribute('aria-selected', 'true')
  const tasks = page.getByRole('tab', { name: '任务与协作', exact: true })
  await tasks.click()
  await expect(tasks).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: '同步正常' })).toBeVisible()
  for (const name of ['审计与追溯', '人员与权限', '系统配置']) await expect(page.getByRole('tab', { name, exact: true })).toBeVisible()
})

test('database failure does not turn unavailable tasks into zero and all sample limits are readable', async ({ page }) => {
  await openMonitor(page, route => {
    const data = snapshot()
    data.database.state = 'problem'
    data.database.latencyMs = null
    data.tasks = null
    data.host.disk = null
    return route.fulfill({ json: data })
  })
  const panel = page.getByRole('tabpanel', { name: '运行监控', exact: true })
  await expect(panel.getByText('任务资料暂不可用，请恢复数据库连接后重试。')).toBeVisible()
  await expect(panel.getByText('当前排队', { exact: true })).toHaveCount(0)
  await expect(panel.getByText(/最多2000次完成样本/)).toBeVisible()
  await expect(panel.getByText(/最近最多100段计时/)).toBeVisible()
  await expect(panel.getByText(/不是正式业务统计/)).toBeVisible()
  await expect(panel.getByText(/公网可达性需独立验收/)).toBeVisible()
})

test('empty task queue and query pool statistics use accurate scopes', async ({ page }) => {
  await openMonitor(page, route => {
    const data = snapshot()
    data.tasks!.active = 0
    data.tasks!.oldestActiveAgeSeconds = null
    return route.fulfill({ json: data })
  })
  const panel = page.getByRole('tabpanel', { name: '运行监控', exact: true })
  await expect(panel.getByText('无排队', { exact: true })).toBeVisible()
  await expect(panel.getByText('运行汇总读取耗时', { exact: true })).toBeVisible()
  await expect(panel.getByText('连通耗时', { exact: true })).toHaveCount(0)
  await expect(panel.getByText(/普通接口统计不含运维请求、健康检查和实时长连接/)).toBeVisible()
  await expect(panel.getByText(/不含专用通知监听池；数据库总连接为服务器物理总连接/)).toBeVisible()
})

for (const kind of ['save', 'scopes', 'approval', 'picker'] as const) {
  test(`personnel ${kind} portal leaves the monitoring page on browser back and keeps drafts on return`, async ({ page }) => {
    await openMonitor(page)
    await page.route('**/api/admin/access-requests?*', route => route.fulfill({ json: { requests: [{ id: 'request-1', applicantUnionId: 'applicant-1', applicantName: '测试申请人', roleCode: 'sales', roleName: '业务员', status: 'pending', grantStatus: null, reviewerName: null, createdAt: new Date().toISOString(), reviewedAt: null }] } }))
    await page.getByRole('tab', { name: '人员与权限', exact: true }).click()
    await page.getByRole('button', { name: '测试员工的角色' }).click()
    await page.getByRole('checkbox', { name: '采购员', exact: true }).check()
    await page.keyboard.press('Escape')
    if (kind === 'save') await page.getByRole('button', { name: '保存已修改（1）' }).click()
    if (kind === 'scopes') await page.getByRole('button', { name: '测试员工的工作台范围' }).click()
    if (kind === 'approval') await page.getByRole('button', { name: '同意', exact: true }).click()
    if (kind === 'picker') await page.getByRole('button', { name: '测试员工的角色' }).click()
    await expect(page.getByRole(kind === 'picker' ? 'listbox' : 'dialog')).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('tab', { name: '运行监控', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await page.getByRole('button', { name: '暂停自动刷新' }).focus()
    await expect(page.getByRole('button', { name: '暂停自动刷新' })).toBeFocused()
    await page.goForward()
    await expect(page.getByRole('tab', { name: '人员与权限', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: '保存已修改（1）' })).toBeEnabled()
  })
}
