import { expect, test, type Page } from '@playwright/test'
import { mockTestScopes, scopeWorkspaces } from './test-record-scope-fixture'

const workspace = scopeWorkspaces.find(item => item.key === 'contract')!
const listPath = `${workspace.path}?status=${encodeURIComponent('已下发')}`
test.setTimeout(60_000)

async function refresh(page: Page, mobile: boolean) {
  if (mobile) await page.getByRole('button', { name: '刷新合同下单' }).click()
  else await page.evaluate(() => Reflect.get(window, 'emitScopeQuote')({}, 'supplier_roster.updated'))
}

for (const mobile of [false, true]) {
  test(`${mobile ? '手机' : '桌面'}合同列表只自动重试一次，保留当前条件与已有结果`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 })
    await mockTestScopes(page, workspace)
    const timings: unknown[] = []
    page.on('console', message => {
      if (message.text().startsWith('合同列表加载计时')) void message.args()[1].jsonValue().then(timing => timings.push(timing))
    })
    await page.goto(listPath)
    const record = mobile
      ? page.getByText('formal-SKU-1', { exact: true })
      : page.getByRole('checkbox', { name: '选择合同记录 formal-1', exact: true })
    await expect(record).toBeVisible({ timeout: 15_000 })
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    let mode = 'recover'
    const attempts: Array<{ url: string; id: string }> = []
    let release!: () => void
    const stalled = new Promise<void>(resolve => { release = resolve })
    await page.route('**' + workspace.api + '?*', async route => {
      const request = route.request()
      attempts.push({ url: request.url(), id: request.headers()['x-aibj-request-id'] })
      if (attempts.length === 1 || mode === 'stall') {
        await stalled
        return route.fulfill({ json: { records: [], total: 0, summary: { total: 0, byStatus: {} } } })
      }
      if (mode === 'denied') return route.fulfill({ status: 403, json: { error: 'contract_workspace_forbidden' } })
      return route.fallback()
    })
    try {
      await refresh(page, mobile)
      await expect.poll(() => attempts.length).toBe(1)
      await page.clock.runFor(15_150)
      await expect.poll(() => attempts.length).toBe(2)
      await expect.poll(() => timings).toEqual([
        expect.objectContaining({ requestId: attempts[0].id, attempt: 1, outcome: 'wait-timeout', waitMs: 15_000, receiveMs: null }),
        expect.objectContaining({ requestId: attempts[1].id, attempt: 2, outcome: 'received', status: 200 }),
      ])
      expect(attempts[0].id).not.toEqual(attempts[1].id)
      expect(attempts[0].url).toEqual(attempts[1].url)
      expect(new URL(attempts[1].url).searchParams.get('status')).toBe('已下发')
      await expect(record).toBeVisible()
      await expect(page.getByText('合同列表加载超时，请重试。', { exact: false })).toHaveCount(0)

      mode = 'stall'
      await refresh(page, mobile)
      await expect.poll(() => attempts.length).toBe(3)
      await page.clock.runFor(15_150)
      await expect.poll(() => attempts.length).toBe(4)
      await page.clock.runFor(15_500)
      const error = page.getByText('合同列表加载超时，请重试。', { exact: false })
      await expect(error).toContainText(attempts[3].id)
      await expect(record).toBeVisible()
      expect(attempts).toHaveLength(4)
      expect(attempts[3].url).toEqual(attempts[2].url)

      mode = 'denied'
      await page.getByRole('button', { name: '重试', exact: true }).click()
      await expect(page.getByText('当前账号没有合同下单工作台权限。', { exact: false })).toBeVisible()
      await expect(record).toHaveCount(0)
      expect(attempts).toHaveLength(5)
      expect(attempts[4].url).toEqual(attempts[3].url)
    } finally { release() }
  })
}
