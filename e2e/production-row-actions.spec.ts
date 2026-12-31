import { expect, test, type Page } from '@playwright/test'
import { cell, collapseComments, fixture, saveChanges } from './production-table-fixture'
import { clickWorkspaceOperation } from './workspace-operation-menu'

async function workflowFixture(page: Page, status: string, actions: string[]) {
  const follow = status === '待确认作废' || status === '待提交CAD'
  const f = await fixture(page, follow ? 'order_follower' : 'sales')
  const record = Object.assign(f.records[0], { status, actions })
  f.permissions.actions.push(...actions)
  const writes: Record<string, unknown>[] = []
  const confirmationFiles: string[][] = []
  let fail = false
  await page.route(new RegExp('/api/production-workspace/' + record.id + '(/actions)?$'), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: { ...record, payload: {}, cadImages: [], sampleImages: [], moldImages: [] } })
    let body: Record<string, unknown>
    const contentType = request.headers()['content-type']
    if (contentType.startsWith('multipart/form-data')) {
      const form = await new Response(new Uint8Array(request.postDataBuffer()!), { headers: { 'content-type': contentType } }).formData()
      body = JSON.parse(String(form.get('payload')))
      confirmationFiles.push(form.getAll('confirmationImages').filter(file => typeof file !== 'string').map(file => file.name))
    } else {
      body = request.postDataJSON() as Record<string, unknown>
    }
    writes.push(body)
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    Object.assign(record, body.action === 'return_to_step' ? { status: body.returnToStatus, actions: [] } : { status: '已作废', voided: true, actions: [] })
    return route.fulfill({ json: { ok: true } })
  })
  await page.reload()
  await collapseComments(page)
  const select = () => page.getByRole('checkbox', { name: '选择生产单 ' + record.businessId, exact: true }).check()
  return { ...f, record, actionWrites: writes, confirmationFiles, select, failAction: () => { fail = true } }
}

test('production shows row actions and workflow categories in the business order and colors', async ({ page }, info) => {
  test.setTimeout(45_000)
  const f = await fixture(page, 'sales', false, true)
  Object.assign(f.records[0], { actions: ['confirm_order', 'void', 'request_pause'] })
  Object.assign(f.records[1], { status: '待确认CAD', actions: ['confirm_cad'] })
  Object.assign(f.records[2], { status: '待提交CAD', actions: ['return_to_step'] })
  Object.assign(f.records[3], { status: '待提交样品图', actions: ['submit_sample_photos'], needsProductImages: false })
  await page.reload()
  await collapseComments(page)
  const categoryLabels = page.locator('button[data-workspace-operation-category]')
  await expect(categoryLabels).toHaveText(['提交', '导出', '复制', '退回', '作废', '其他'])
  for (const [category, color] of [['提交', 'background-color'], ['退回', 'color'], ['作废', 'color']]) {
    const trigger = page.getByRole('button', { name: category, exact: true }).and(categoryLabels)
    const token = category === '提交' ? '--color-brand' : category === '退回' ? '--color-warning' : '--color-danger'
    await expect.poll(() => trigger.evaluate((node, { color, token }) => {
      const reference = document.createElement('span')
      reference.style.setProperty(color, 'var(' + token + ')')
      document.body.append(reference)
      const expected = getComputedStyle(reference).getPropertyValue(color)
      reference.remove()
      return getComputedStyle(node).getPropertyValue(color) === expected
    }, { color, token })).toBe(true)
  }
  const cells = page.locator('[data-production-actions]')
  for (const [index, label] of [[0, '指派跟单'], [1, '确认CAD图']] as const) {
    const buttons = cells.nth(index).getByRole('button')
    await expect(buttons).toHaveCount(2)
    await expect(buttons.first()).toHaveAccessibleName(label)
    await expect(buttons.last()).toHaveAccessibleName(/^单据关系与历史 /)
  }
  await expect(cells.nth(2).getByRole('button')).toHaveCount(1)
  const directInboundCell = cells.nth(3)
  const directInbound = directInboundCell.getByRole('button', { name: '直接入库发货（免产品影像）', exact: true })
  await expect(directInbound).toBeInViewport({ ratio: 1 })
  await expect(directInboundCell.getByRole('button', { name: /^单据关系与历史 / })).toBeInViewport({ ratio: 1 })
  const layout = await directInbound.evaluate(button => {
    const cell = button.closest('td')!
    const history = cell.querySelector('button:last-of-type')!
    const labelNode = Array.from(button.childNodes).find(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())!
    const text = document.createRange()
    text.selectNodeContents(labelNode)
    const label = text.getBoundingClientRect()
    const buttonBox = button.getBoundingClientRect()
    const cellBox = cell.getBoundingClientRect()
    const historyBox = history.getBoundingClientRect()
    return {
      columnWidth: Math.round(cellBox.width),
      labelLines: new Set(Array.from(text.getClientRects(), rect => Math.round(rect.top))).size,
      labelFits: label.right <= buttonBox.right && label.bottom <= buttonBox.bottom,
      historyFits: buttonBox.right < historyBox.left && historyBox.right <= cellBox.right,
    }
  })
  expect(layout).toEqual({ columnWidth: 204, labelLines: 2, labelFits: true, historyFits: true })
  await page.screenshot({ path: info.outputPath('production-operation-categories.png'), animations: 'disabled' })
})

test('read-only production rows only offer the relationship and history action', async ({ page }) => {
  const f = await fixture(page, 'production_reader')
  const buttons = page.locator('[data-production-actions]').first().getByRole('button')
  await expect(buttons).toHaveCount(1)
  await expect(buttons).toHaveAccessibleName('单据关系与历史 ' + f.records[0].businessId)
  expect(f.writes).toHaveLength(0)
})

test('rejected cell drafts block row submission and selected voiding, retaining the edited value', async ({ page }) => {
  const f = await workflowFixture(page, '待指派跟单员', ['confirm_order', 'void'])
  const editor = cell(page, 'orderQuantity')
  await editor.focus()
  await editor.press('Enter')
  const input = editor.locator('input')
  await input.fill('-1')
  await input.press('Control+Enter')
  await saveChanges(page)
  await expect(page.getByRole('alert').filter({ hasText: '有效数字' })).toBeVisible()
  const submit = page.locator('[data-production-actions]').first().getByRole('button', { name: '指派跟单' })
  await expect(submit).toHaveAttribute('title', /保存后继续办理/)
  for (const invoke of [() => submit.click(), async () => { await f.select(); await clickWorkspaceOperation(page, '作废', '批量作废生产单') }]) {
    await invoke()
    const guard = page.getByRole('dialog', { name: '办理前保存业务数据', exact: true })
    await guard.getByRole('button', { name: '保存后继续办理', exact: true }).click()
    await expect(guard.getByRole('alert')).toContainText('未全部保存成功')
    expect(f.actionWrites).toHaveLength(0)
    await guard.getByRole('button', { name: '返回编辑', exact: true }).click()
  }
  await expect(editor).toContainText('-1')
  await page.getByRole('button', { name: '取消修改', exact: true }).click()
  await f.select()
  await clickWorkspaceOperation(page, '作废', '批量作废生产单')
  await expect(page.getByRole('dialog', { name: '批量作废生产单' })).toBeVisible()
  expect(f.actionWrites).toHaveLength(0)
})

test('confirming voiding from the selected records requires an individual supplier screenshot and supports retry', async ({ page }) => {
  const f = await workflowFixture(page, '待确认作废', ['confirm_void'])
  await f.select()
  await clickWorkspaceOperation(page, '作废', '确认作废生产单')
  const queue = page.getByRole('dialog', { name: '确认作废生产单', exact: true })
  await queue.getByRole('button', { name: '单独办理' }).click()
  const dialog = page.getByRole('dialog', { name: '列表办理：确认作废生产单', exact: true })
  const proceed = dialog.getByRole('button', { name: '确认作废生产单', exact: true })
  await expect(proceed).toBeDisabled()
  await dialog.locator('input[type="file"]').setInputFiles({ name: '供应商确认.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=', 'base64') })
  f.failAction()
  await proceed.click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await proceed.click()
  await expect(dialog).toHaveCount(0)
  await expect(queue).toContainText('已办理 1 条')
  expect(f.actionWrites).toEqual([{ action: 'confirm_void' }, { action: 'confirm_void' }])
  expect(f.confirmationFiles).toEqual([['供应商确认.png'], ['供应商确认.png']])
})

async function openCadReturn(page: Page) {
  await clickWorkspaceOperation(page, '退回', '退回给业务员重新指派跟单')
  await page.getByRole('dialog', { name: '退回给业务员重新指派跟单', exact: true }).getByRole('button', { name: '单独办理' }).click()
  return page.getByRole('dialog', { name: '列表办理：退回给业务员重新指派跟单', exact: true })
}

test('CAD return has only the reassignment target and requires a reason before submitting', async ({ page }) => {
  const f = await workflowFixture(page, '待提交CAD', ['return_to_step'])
  await f.select()
  const dialog = await openCadReturn(page)
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  await expect(dialog).toContainText('业务指派跟单')
  const proceed = dialog.getByRole('button', { name: '确认退回', exact: true })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('请填写退回原因')
  await dialog.getByRole('textbox', { name: '退回原因', exact: true }).fill('检查图纸')
  await proceed.click()
  await expect(dialog).toHaveCount(0)
  expect(f.actionWrites).toEqual([{ action: 'return_to_step', returnToStatus: '待指派跟单员', reason: '检查图纸' }])
  expect(f.writes).toHaveLength(0)
  expect(f.record.status).toBe('待指派跟单员')
})

test('return keeps input after failure and blocks permission changes before final submission', async ({ page }) => {
  const f = await workflowFixture(page, '待提交CAD', ['return_to_step'])
  await f.select()
  const dialog = await openCadReturn(page)
  await dialog.getByRole('textbox', { name: '退回原因', exact: true }).fill('核对供应商')
  const proceed = dialog.getByRole('button', { name: '确认退回', exact: true })
  f.failAction()
  await proceed.click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog).toContainText('业务指派跟单')
  await expect(dialog.getByRole('textbox', { name: '退回原因', exact: true })).toHaveValue('核对供应商')
  Object.assign(f.record, { actions: [] })
  await proceed.click()
  await expect(dialog.getByRole('alert')).toContainText('权限已变化')
  expect(f.actionWrites).toHaveLength(1)
})
