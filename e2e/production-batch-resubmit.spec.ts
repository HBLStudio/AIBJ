import { expect, test, type Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { collapseComments, edit, fixture } from './production-table-fixture'

async function prepare(page: Page) {
  const f = await fixture(page, 'sales', false, true)
  const records = f.records.slice(0, 3).map((record, index) => Object.assign(record, {
    status: '已作废', voided: true, canResubmit: true, actions: [] as string[],
    designSalesperson: index === 0, updatedAt: '2026-11-13T06:00:00Z',
  }))
  const requests: Array<{ id: string; path: string; body: Record<string, unknown> }> = []
  const created = new Map<string, string>()
  let lost = ''
  let denied = ''
  await page.route(/\/api\/production-workspace\/[^/?]+(?:\/actions|\/resubmit)?$/, async route => {
    const path = new URL(route.request().url()).pathname
    const id = path.split('/')[3]
    const record = records.find(item => item.id === id)
    if (!record) return route.fallback()
    if (route.request().method() === 'GET') return route.fulfill({ json: {
      ...record, ...(denied === id ? { canResubmit: false } : {}),
      payload: { needsCadConfirmation: false, needsMold: false, remark: '', orderQuantity: 0 },
      finalConfirmationImages: [], sampleImages: [], moldImages: [],
    } })
    const body = route.request().postDataJSON() as Record<string, unknown>
    requests.push({ id, path, body })
    if (path.endsWith('/resubmit')) {
      const key = id + ':' + String(body.idempotencyKey)
      if (!created.has(key)) created.set(key, '新生产单-' + created.size)
      if (lost === id) { lost = ''; return route.abort('failed') }
      return route.fulfill({ json: { id: created.get(key), created: true } })
    }
    if (!path.endsWith('/actions') || body.action !== 'confirm_order') return route.fulfill({ status: 400, json: { error: 'production_order_action_invalid' } })
    Object.assign(record, { status: '待确认供应商', actions: ['confirm_supplier'] })
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  await collapseComments(page)
  const select = async (indices = [0, 1]) => {
    for (const index of indices) await page.getByRole('checkbox', { name: '选择生产单 ' + records[index].businessId, exact: true }).check()
  }
  const open = async (mode: 'submit' | 'resubmit' = 'resubmit') => {
    const button = page.getByRole('button', { name: '批量提交', exact: true })
    if (!await button.isVisible()) await page.getByRole('button', { name: '导出与批量', exact: true }).click()
    if (mode === 'resubmit') {
      const checked = await page.getByRole('checkbox', { name: /^选择生产单 /, checked: true }).count()
      await page.getByRole('button', { name: '批量提交更多操作', exact: true }).click()
      await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(checked)
      await page.getByRole('menuitem', { name: '批量重新提交', exact: true }).click()
    } else await button.click()
    const dialog = page.getByRole('dialog', { name: mode === 'resubmit' ? '批量重新提交生产单' : '批量提交生产单', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('正在逐单核对资料…')).toHaveCount(0)
    return dialog
  }
  return { ...f, records, requests, created, select, open,
    loseResponse: (id: string) => { lost = id }, deny: (id: string) => { denied = id } }
}

test('batch submit dropdown opens a dedicated resubmission checklist and cancels without writes', async ({ page }, info) => {
  const f = await prepare(page)
  const header = await page.locator('thead').boundingBox()
  await f.select()
  const dialog = await f.open()
  await expect(dialog.getByRole('region', { name: '生产单 ' + f.records[0].businessId })).toContainText('再次提交')
  await expect(dialog).toContainText('原作废单')
  await expect(dialog).toContainText('新生产单')
  await expect(dialog.getByRole('button', { name: '确认批量重新提交', exact: true })).toBeEnabled()
  expect(f.requests).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('batch-resubmit-preview.png'), animations: 'disabled' })
  await writeFile(info.outputPath('batch-resubmit-visible.txt'), await dialog.innerText(), 'utf8')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  expect(f.requests).toHaveLength(0)
  expect((await page.locator('thead').boundingBox())!.y).toBe(header!.y)
})

test('the primary action and resubmission dropdown each process only their own eligible selected orders', async ({ page }) => {
  const f = await prepare(page)
  Object.assign(f.records[1], { status: '待指派跟单员', voided: false, canResubmit: false, actions: ['confirm_order'] })
  f.records[2].canResubmit = false
  await page.reload()
  await f.select([0, 1, 2])
  const dialog = await f.open()
  await dialog.getByRole('button', { name: '确认批量重新提交', exact: true }).evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click() })
  await expect(dialog).toContainText('已成功 1 条，未成功 2 条')
  expect(f.requests).toHaveLength(1)
  expect(f.requests[0].path).toBe('/api/production-workspace/' + f.records[0].id + '/resubmit')
  expect(f.requests[0].body.idempotencyKey).toMatch(/^[\da-f-]{36}$/)
  expect(f.records[0].status).toBe('已作废')
  expect(f.created.size).toBe(1)
  await expect(dialog.getByRole('region', { name: '生产单 ' + f.records[2].businessId })).toContainText('暂不可提交')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await f.select([0, 1])
  const normal = await f.open('submit')
  await expect(normal.getByRole('region', { name: '生产单 ' + f.records[0].businessId })).toContainText('暂不可提交')
  await normal.getByRole('button', { name: '确认批量提交', exact: true }).click()
  await expect(normal).toContainText('已成功 1 条，未成功 1 条')
  expect(f.requests).toHaveLength(2)
  expect(f.requests[1].path).toBe('/api/production-workspace/' + f.records[1].id + '/actions')
  expect(f.requests[1].body.action).toBe('confirm_order')
})

test('response loss retries only unconfirmed orders with the same per-order submission key', async ({ page }) => {
  const f = await prepare(page)
  await f.select()
  const dialog = await f.open()
  f.loseResponse(f.records[1].id)
  await dialog.getByRole('button', { name: '确认批量重新提交', exact: true }).click()
  await expect(dialog).toContainText('已成功 1 条，未成功 1 条')
  await dialog.getByRole('button', { name: '重试未成功项', exact: true }).click()
  await expect(dialog).toContainText('已成功 2 条')
  expect(f.requests.map(item => item.id)).toEqual([f.records[0].id, f.records[1].id, f.records[1].id])
  expect(f.requests[1].body).toEqual(f.requests[2].body)
  expect(f.requests[0].body.idempotencyKey).not.toBe(f.requests[1].body.idempotencyKey)
  expect(f.created.size).toBe(2)
})

test('switching a failed batch resubmission to single-order handling keeps the original submission key', async ({ page }) => {
  const f = await prepare(page)
  await f.select([0])
  const dialog = await f.open()
  f.loseResponse(f.records[0].id)
  await dialog.getByRole('button', { name: '确认批量重新提交', exact: true }).click()
  await expect(dialog).toContainText('已成功 0 条')
  const card = dialog.getByRole('region', { name: '生产单 ' + f.records[0].businessId })
  await card.getByRole('button', { name: '单独重试', exact: true }).click()
  const single = page.getByRole('dialog', { name: '列表办理：再次提交', exact: true })
  await single.getByRole('button', { name: '再次提交', exact: true }).click()
  await expect(single).toHaveCount(0)
  await expect(dialog).toContainText('已成功 1 条')
  expect(f.requests).toHaveLength(2)
  expect(f.requests[0].body).toEqual(f.requests[1].body)
  expect(f.created.size).toBe(1)
})

test('batch rechecks resubmission permissions and saved data before writing', async ({ page }) => {
  const f = await prepare(page)
  await f.select()
  const dialog = await f.open()
  f.deny(f.records[0].id)
  f.records[1].updatedAt = '2026-11-13T06:01:00Z'
  await dialog.getByRole('button', { name: '确认批量重新提交', exact: true }).click()
  await expect(dialog).toContainText('已成功 0 条')
  await expect(dialog.getByRole('region', { name: '生产单 ' + f.records[0].businessId })).toContainText('权限已变化')
  await expect(dialog.getByRole('region', { name: '生产单 ' + f.records[1].businessId })).toContainText('生产资料已变化')
  expect(f.requests).toHaveLength(0)
})

test('closing and reopening an unconfirmed resubmission preserves its original key after source changes', async ({ page }) => {
  const f = await prepare(page)
  await f.select([0])
  let dialog = await f.open()
  f.loseResponse(f.records[0].id)
  await dialog.getByRole('button', { name: '确认批量重新提交', exact: true }).click()
  await expect(dialog).toContainText('已成功 0 条')
  f.records[0].updatedAt = '2026-11-13T06:01:00Z'
  await dialog.getByRole('button', { name: '重试未成功项', exact: true }).click()
  await expect(dialog).toContainText('生产资料已变化')
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await f.select([0])
  dialog = await f.open()
  await expect(dialog).toContainText('提交结果尚未确认')
  await dialog.getByRole('button', { name: '确认批量重新提交', exact: true }).click()
  await expect(dialog).toContainText('已成功 1 条')
  expect(f.requests).toHaveLength(2)
  expect(f.requests[0].body).toEqual(f.requests[1].body)
  expect(f.created.size).toBe(1)
})

test('single retry rechecks the reviewed batch source before sending another resubmission', async ({ page }) => {
  const f = await prepare(page)
  await f.select([0])
  const dialog = await f.open()
  f.loseResponse(f.records[0].id)
  await dialog.getByRole('button', { name: '确认批量重新提交', exact: true }).click()
  await expect(dialog).toContainText('已成功 0 条')
  await dialog.getByRole('button', { name: '单独重试', exact: true }).click()
  const single = page.getByRole('dialog', { name: '列表办理：再次提交', exact: true })
  await expect(single).toContainText('全部业务资料和附件')
  f.records[0].designSalesperson = false
  f.records[0].updatedAt = '2026-11-13T06:01:00Z'
  await single.getByRole('button', { name: '再次提交', exact: true }).click()
  await expect(single.getByRole('alert')).toContainText('生产资料已变化')
  expect(f.requests).toHaveLength(1)
})

test('voided orders selected across pages are all resubmitted and successful results survive list refresh failure', async ({ page }) => {
  const f = await prepare(page)
  await page.route(/\/api\/production-workspace\?/, route => {
    const currentPage = Number(new URL(route.request().url()).searchParams.get('page') || 1)
    return route.fulfill({ json: { page: currentPage, pageSize: 10, total: 11, permissions: f.permissions,
      summary: { all: 11, void: 11 }, records: [f.records[currentPage === 2 ? 1 : 0]] } })
  })
  await page.reload()
  await f.select([0])
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await f.select([1])
  const dialog = await f.open()
  await expect(dialog).toContainText('已勾选 2 条')
  await page.route(/\/api\/production-workspace\?/, route => route.fulfill({ status: 503, json: { error: 'service_unavailable' } }))
  await dialog.getByRole('button', { name: '确认批量重新提交', exact: true }).click()
  await expect(dialog).toContainText('已成功 2 条')
  await expect(page.getByRole('alert').filter({ hasText: '已保留上次成功加载的数据' })).toBeVisible()
  expect(f.requests.map(item => item.id)).toEqual([f.records[0].id, f.records[1].id])
  await expect(dialog.getByRole('button', { name: '重试未成功项', exact: true })).toBeDisabled()
})

test('dropdown keeps checked orders, supports keyboard closing and never moves the table', async ({ page }, info) => {
  const f = await prepare(page)
  await f.select()
  const toggle = page.getByRole('button', { name: '批量提交更多操作', exact: true })
  const header = await page.locator('thead').boundingBox()
  const toolbar = await page.locator('[data-production-batch-submit]').boundingBox()
  await toggle.focus()
  await toggle.press('ArrowDown')
  const item = page.getByRole('menuitem', { name: '批量重新提交', exact: true })
  await expect(page.getByRole('menuitem', { name: '批量确认供应商', exact: true })).toHaveCount(0)
  await expect(item).toBeFocused()
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(2)
  expect((await page.locator('thead').boundingBox())!.y).toBe(header!.y)
  expect((await page.locator('[data-production-batch-submit]').boundingBox())!.height).toBe(toolbar!.height)
  await page.screenshot({ path: info.outputPath('batch-submit-dropdown.png'), animations: 'disabled' })
  await item.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(toggle).toBeFocused()
  expect(f.requests).toHaveLength(0)
  await toggle.click()
  await page.getByRole('textbox', { name: '搜索', exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(0)
})

test('resubmission dropdown in the narrow export menu retains selected orders through the draft save guard', async ({ page }) => {
  const f = await prepare(page)
  const input = await edit(page, 'mabangOrder', 3)
  await input.fill('再次提交前的业务草稿')
  await input.press('Tab')
  await f.select()
  const main = page.getByRole('button', { name: '批量提交', exact: true })
  if (!await main.isVisible()) await page.getByRole('button', { name: '导出与批量', exact: true }).click()
  const header = await page.locator('thead').boundingBox()
  await page.getByRole('button', { name: '批量提交更多操作', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(2)
  await page.getByRole('menuitem', { name: '批量重新提交', exact: true }).click()
  const guard = page.getByRole('dialog', { name: '办理前保存业务数据', exact: true })
  await expect(guard).toBeVisible()
  expect(f.requests).toHaveLength(0)
  await guard.getByRole('button', { name: '保存后继续办理', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '批量重新提交生产单', exact: true })
  await expect(dialog).toContainText('已勾选 2 条')
  expect((await page.locator('thead').boundingBox())!.y).toBe(header!.y)
  expect(f.writes).toHaveLength(1)
  expect(f.requests).toHaveLength(0)
})
