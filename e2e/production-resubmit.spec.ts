import { expect, test, type Page } from '@playwright/test'
import { fixture, collapseComments } from './production-table-fixture'

async function prepare(page: Page, status = '已作废', own = true) {
  const f = await fixture(page, 'sales')
  const record = Object.assign(f.records[0], { status, voided: status === '已作废', designSalesperson: true,
    canResubmit: own && status === '已作废', actions: status === '已作废' ? [] : ['void'] })
  const requests: Array<{ path: string; body: Record<string, unknown> }> = []
  let fail = false
  await page.route(new RegExp('/api/production-workspace/(?:' + record.id + '|' + record.businessId + ')(/actions|/resubmit)?$'), async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...record, payload: {}, cadImages: [], sampleImages: [], moldImages: [] } })
    const path = new URL(route.request().url()).pathname
    const body = route.request().postDataJSON() as Record<string, unknown>
    requests.push({ path, body })
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    if (path.endsWith('/actions')) Object.assign(record, { status: '已作废', voided: true, canResubmit: true, actions: [] })
    return route.fulfill({ json: { id: path.endsWith('/resubmit') ? 'new-production' : record.id, created: true } })
  })
  await page.reload(); await collapseComments(page)
  return { ...f, record, requests, fail: () => { fail = true } }
}

test('void control becomes resubmit and creates once after one confirmation, preserving table height', async ({ page }, info) => {
  const f = await prepare(page)
  const button = page.getByRole('button', { name: '再次提交 ' + f.record.businessId, exact: true })
  await expect(button).toBeEnabled()
  const header = await page.locator('thead').boundingBox()
  await button.click()
  const dialog = page.getByRole('dialog', { name: '列表办理：再次提交' })
  await expect(dialog).toContainText('全部业务资料和附件')
  await expect(dialog).toContainText('重新办理')
  await page.screenshot({ path: info.outputPath('resubmit-dialog.png') })
  await dialog.getByRole('button', { name: '再次提交', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.requests).toHaveLength(1)
  expect(f.requests[0].path).toMatch(/\/resubmit$/)
  expect(f.requests[0].body.idempotencyKey).toMatch(/^[\da-f-]{36}$/)
  expect((await page.locator('thead').boundingBox())!.y).toBe(header!.y)
  expect(f.record.status).toBe('已作废')
})

test('cancel does not create and failed resubmit retains retry key', async ({ page }) => {
  const f = await prepare(page)
  const button = page.getByRole('button', { name: '再次提交 ' + f.record.businessId, exact: true })
  await button.click()
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  expect(f.requests).toHaveLength(0)
  await button.click(); f.fail()
  const dialog = page.getByRole('dialog', { name: '列表办理：再次提交' })
  await dialog.getByRole('button', { name: '再次提交', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await dialog.getByRole('button', { name: '再次提交', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.requests).toHaveLength(2)
  expect(f.requests[0].body).toEqual(f.requests[1].body)
})

test('design void confirms once and immediately exposes resubmit', async ({ page }) => {
  const f = await prepare(page, '待确认供应商')
  await page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：确认作废' })
  await expect(dialog).toContainText('无需跟单再次确认')
  await dialog.getByRole('textbox', { name: '作废原因' }).fill('停止开发')
  await dialog.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.requests).toHaveLength(1)
  expect(f.requests[0].body).toEqual({ action: 'void', reason: '停止开发', expectedVoidMode: 'design' })
  await expect(page.getByRole('button', { name: '再次提交 ' + f.record.businessId, exact: true })).toBeEnabled()
})

test('other owner keeps disabled void control and cannot open resubmit', async ({ page }) => {
  const f = await prepare(page, '已作废', false)
  await expect(page.getByRole('button', { name: '再次提交 ' + f.record.businessId, exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '作废 ' + f.record.businessId, exact: true })).toBeDisabled()
})

test('design detail confirms void once without requesting follower approval', async ({ page }) => {
  const f = await prepare(page, '待确认供应商')
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/production-orders/' + f.record.id)
  await page.getByRole('button', { name: '确认作废', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '确认作废' })
  await expect(dialog).toContainText('无需跟单再次确认')
  await dialog.getByRole('textbox', { name: '作废原因' }).fill('停止开发')
  await dialog.getByRole('button', { name: '确认作废', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.requests).toHaveLength(1)
  expect(f.requests[0].body).toEqual({ action: 'void', reason: '停止开发' })
})
