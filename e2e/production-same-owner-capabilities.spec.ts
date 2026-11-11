import { expect, test, type Page } from '@playwright/test'
import { cell, edit, fixture, saveChanges } from './production-table-fixture'

test.setTimeout(60_000)
test.use({ actionTimeout: 15_000 })
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7mQAAAAASUVORK5CYII='

async function setup(page: Page, role: string) {
  const f = await fixture(page, role, false, false, ['sku', 'businessSku', 'followerSku', 'followerRequirements', 'remark', 'supplier', 'quoter', 'finalConfirmationImages', 'status'])
  const person = { unionId: role === 'sales' ? 'sales' : 'follower', name: '本人' }
  f.permissions.canUseSameOwnerFields = true
  Object.assign(f.records[0], {
    salesperson: person, handler: person, status: '待确认供应商', actions: ['confirm_supplier'],
    sameOwnerAccess: { editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] },
  })
  Object.assign(f.records[2], {
    salesperson: person, handler: person, status: '待确认供应商',
    sameOwnerAccess: { editSalesFields: false, editFollowerFields: false, actions: [] },
  })
  await page.reload()
  await expect(page.locator('.production-workspace-table tbody tr')).toHaveCount(6, { timeout: 30_000 })
  return f
}

for (const role of ['sales', 'order_follower']) {
  test(`${role} uses only this records same-owner capabilities for editing, supplier choices and actions`, async ({ page }) => {
    const f = await setup(page, role)
    const field = role === 'sales' ? 'followerSku' : 'businessSku'
    f.fail()
    const input = await edit(page, field)
    await input.fill('SAME-' + role)
    await input.press('Tab')
    await saveChanges(page)
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(cell(page, field)).toContainText('SAME-' + role)
    await page.getByRole('button', { name: '重试保存', exact: true }).click()
    await expect(page.getByRole('button', { name: '重试保存', exact: true })).toHaveCount(0)
    await edit(page, 'supplier')
    await page.getByRole('option', { name: '测试供应商', exact: true }).click()
    await saveChanges(page)
    await expect(cell(page, 'supplier')).toContainText('测试供应商')
    expect(f.writes.some(({ url, body }) => url.endsWith('/supplier-draft') && body.supplier === '测试供应商')).toBe(true)
    await expect(page.getByRole('button', { name: '提交 ' + f.records[0].businessId, exact: true })).toBeEnabled()
    await expect(cell(page, 'sku').locator('[data-production-edit-trigger]')).toHaveCount(0)
    await expect(cell(page, field, 1).locator('[data-production-edit-trigger]')).toHaveCount(0)
    await expect(cell(page, 'businessSku', 2).locator('[data-production-edit-trigger]')).toHaveCount(0)
    await expect(cell(page, 'followerSku', 2).locator('[data-production-edit-trigger]')).toHaveCount(0)
    await page.reload()
    await expect(cell(page, field)).toContainText('SAME-' + role, { timeout: 30_000 })
    await expect(cell(page, 'supplier')).toContainText('测试供应商')
  })

  test(`${role} uploads and pastes final confirmation images with failed-save retry and refresh`, async ({ page }) => {
    const f = await setup(page, role)
    const writes: string[] = []
    let fail = true
    let currentName = 'upload.png'
    await page.route('**/api/production-workspace/' + f.records[0].id, (route) => {
      if (route.request().method() !== 'PATCH' || !route.request().headers()['content-type']?.includes('multipart/form-data')) return route.fallback()
      writes.push(route.request().postData() ?? '')
      if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
      Object.assign(f.records[0], { finalConfirmationImages: [{ fileToken: currentName, name: currentName, url: 'data:image/png;base64,' + png, contentType: 'image/png' }] })
      return route.fulfill({ json: { ok: true } })
    })
    const target = cell(page, 'finalConfirmationImages')
    await target.locator('input[type=file]').setInputFiles({ name: 'upload.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    for (const mode of ['upload', 'paste']) {
      if (mode === 'paste') {
        currentName = 'paste.png'
        fail = true
        await target.click({ position: { x: 3, y: 3 } })
        expect(await page.evaluate((base64) => {
          const data = new DataTransfer()
          data.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], 'paste.png', { type: 'image/png' }))
          const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
          document.querySelector('td[data-production-active-cell=true]')!.dispatchEvent(event)
          return event.defaultPrevented
        }, png)).toBe(true)
      }
      await expect(target).toContainText(currentName)
      await saveChanges(page)
      await expect(target.getByRole('alert')).toBeVisible()
      await expect(target).toContainText(currentName)
      await saveChanges(page)
      await expect(target.getByRole('alert')).toHaveCount(0)
      await page.reload()
      await expect(target.getByRole('button', { name: '放大查看 ' + currentName, exact: true })).toBeVisible({ timeout: 30_000 })
    }
    expect(writes).toHaveLength(4)
    expect(writes.every((body) => body.includes('name="finalConfirmationImages"'))).toBe(true)
    expect(writes.at(-1)).toContain('paste.png')
    await expect(cell(page, 'finalConfirmationImages', 1).locator('input[type=file]')).toHaveCount(role === 'order_follower' ? 1 : 0)
    await expect(cell(page, 'finalConfirmationImages', 2).locator('input[type=file]')).toHaveCount(0)
  })
}
