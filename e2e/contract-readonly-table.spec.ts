import { expect, test, type Locator, type Page } from '@playwright/test'
import { contractColumnStorageKey, defaultContractColumnOrder, defaultContractVisibleFields } from '../web/src/contractTypes'
import { OPERATION_SETTINGS_STORAGE_KEY } from '../web/src/operationSettings'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

const cell = (page: Page, field: string, row = 0) => page.locator('.contract-workspace-table tbody tr').nth(row).locator(`[data-production-field="${field}"]`)
const header = (page: Page, field: string) => page.locator(`th[data-workspace-column="${field}"]`)
const handle = (page: Page, name: string) => page.getByRole('separator', { name: `调整${name}列宽`, exact: true })
async function copy(target: Locator) {
  return target.evaluate((element) => {
    const data = new DataTransfer()
    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }))
    return { text: data.getData('text/plain'), html: data.getData('text/html') }
  })
}
async function configure(page: Page) { await page.getByRole('button', { name: '字段配置', exact: true }).click(); return page.getByRole('dialog', { name: '字段配置', exact: true }) }
async function locate(page: Page, name: string) { const dialog = await configure(page); await dialog.getByRole('button', { name: `定位${name}列`, exact: true }).click() }

async function fixture(page: Page, count = 3) {
  const writes: Array<{ path: string; body: unknown }> = []
  let failing = false
  const records = Array.from({ length: count }, (_, index) => ({
    id: `contract-${index}`, feishuRecordId: null, businessId: `HT20261103000${index + 1}`,
    sku: index ? `SKU-${index}` : '00123', quantity: '8', image: null, material: 'S925', style: '戒指',
    productionRequirements: index ? `要求${index}` : '保留换行\n含"引号"与 <特殊字符>\n第三行\n第四行\n第五行',
    supplierName: '测试供应商', quoter: null, purchaser: null, laborType: '原始工费', laborStatus: '审核通过',
    contractStatus: index === 2 ? '已撤回' : '未下发', finalPrice: index === 0 ? 0 : 88, finalPlateFee: 12,
    ownerConfirmedAt: '2026-11-03T01:02:03Z', exportedAt: null, updatedAt: '2026-11-03T01:02:03Z', syncStatus: 'synced',
  }))
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (!['GET', 'HEAD'].includes(route.request().method())) writes.push({ path: url.pathname, body: route.request().postDataJSON() })
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'buyer', name: '只读验收用户', roles: [{ code: 'purchaser', name: '采购员' }] } } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ status: 204 })
    if (url.pathname === '/api/supplier-contracts') return route.fulfill(failing ? { status: 503, json: { error: 'service_unavailable' } } : { json: { records, canIssueContracts: true, total: records.length, page: 1, pageSize: 10, summary: { total: 3, byStatus: { 未下发: 2, 已撤回: 1 } } } })
    if (url.pathname === '/api/document-relationships/contract/contract-0/graph') {
      const { id, businessId, sku } = records[0]
      const root = { kind: 'contract', id, businessId, sku }
      return route.fulfill({ json: { root, nodes: [root], edges: [] } })
    }
    if (url.pathname.endsWith('/history')) return route.fulfill({ json: { approvals: [], exports: [], changes: [] } })
    return route.fulfill({ json: { users: [], records: [], notifications: [], unreadCount: 0 } })
  })
  await page.goto('/supplier-contracts')
  await expect(page.locator('.contract-workspace-table tbody tr')).toHaveCount(count, { timeout: 10_000 })
  return { records, writes, fail: () => { failing = true }, recover: () => { failing = false } }
}

test('contract ranges copy text and HTML, support keyboard navigation and never edit records', async ({ page }) => {
  const f = await fixture(page)
  const sku = cell(page, 'sku')
  await sku.click()
  await expect(page).toHaveURL(/\/supplier-contracts$/)
  await expect(sku).toHaveAttribute('data-range-selected', 'true')
  expect((await copy(sku)).text).toBe('00123')
  await sku.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowDown')
  const copied = await copy(page.locator('[data-active-cell="true"]'))
  expect(copied.text).toBe('00123\t"保留换行\n含""引号""与 <特殊字符>\n第三行\n第四行\n第五行"\nSKU-1\t要求1')
  expect(copied.html).toContain('x:str')
  expect(copied.html).toContain('&lt;特殊字符&gt;')
  await page.keyboard.press('Escape')
  await sku.focus()
  expect((await copy(sku)).text).toBe('00123')
  for (const key of ['F2', 'Enter', 'Delete', 'Backspace', 'x']) await sku.press(key)
  await sku.evaluate((element) => {
    const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', '改写SKU')
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  })
  await expect(sku).toHaveText('00123')
  await expect(page.getByRole('status').filter({ hasText: '不支持粘贴修改' })).toBeAttached()
  await sku.dblclick()
  await expect(sku.locator('input,textarea,[contenteditable="true"]')).toHaveCount(0)
  await sku.press('Control+a')
  await expect(page.locator('[data-range-selected="true"]')).toHaveCount(f.records.length * defaultContractVisibleFields.length)
  await expect(page.locator('tbody [data-production-field]:not([data-range-selected="true"])')).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(f.writes).toEqual([])
})

test('drag, whole column selection, row checkboxes and history are independent', async ({ page }) => {
  const f = await fixture(page)
  const start = (await cell(page, 'sku').boundingBox())!
  const end = (await cell(page, 'materialStyle', 1).boundingBox())!
  await page.mouse.move(start.x + 10, start.y + 10); await page.mouse.down()
  await page.mouse.move(end.x + 10, end.y + 10, { steps: 5 }); await page.mouse.up()
  await expect(page.locator('[data-range-selected="true"]')).toHaveCount(4)
  await header(page, 'sku').getByText('SKU', { exact: true }).click()
  expect((await copy(cell(page, 'sku'))).text).toBe('00123\nSKU-1\nSKU-2')
  await page.getByRole('checkbox', { name: '选择合同记录 HT202611030001', exact: true }).check()
  await expect(page.locator('[data-range-selected="true"]')).toHaveCount(0)
  await page.getByRole('button', { name: '提交', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: '下发供应商（导出文件）', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '导出', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: '导出合同（不变更状态）', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await cell(page, 'sku').click()
  await expect(page.getByRole('checkbox', { name: '选择合同记录 HT202611030001', exact: true })).not.toBeChecked()
  await page.getByRole('button', { name: '单据关系与历史 00123', exact: true }).click()
  await page.getByRole('button', { name: '历史记录', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '合同历史', exact: true })).toContainText('暂无导出记录')
  await page.getByRole('button', { name: '关闭合同历史', exact: true }).click()
  expect(f.writes).toEqual([])
})

test('custom contract export returns focus to the export category or the list menu', async ({ page }) => {
  await fixture(page)
  const row = page.getByRole('checkbox', { name: '选择合同记录 HT202611030001', exact: true })
  await row.check()
  const dialog = page.getByRole('dialog', { name: '自定义导出' })
  let menu = await openWorkspaceOperationMenu(page, '导出')
  await menu.getByRole('menuitem', { name: '自定义导出', exact: true }).press('Enter')
  await expect(dialog).toContainText('本次导出已勾选的 1 条记录')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: '导出', exact: true })).toBeFocused()
  await expect(row).toBeChecked()

  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ workspaceActionMode: 'context-menu' })), OPERATION_SETTINGS_STORAGE_KEY)
  await page.reload()
  await row.check()
  const trigger = page.getByRole('button', { name: '菜单', exact: true })
  await trigger.click()
  menu = await openWorkspaceOperationMenu(page, '导出', 'context')
  await menu.getByRole('menuitem', { name: '自定义导出', exact: true }).press('Enter')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(row).toBeChecked()
})

test('contract list scrolling stays within the viewport without a blank outer page', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ listPageVerticalScroll: false, listDensity: 'comfortable' })), OPERATION_SETTINGS_STORAGE_KEY)
  await fixture(page, 10)
  const viewport = page.locator('[data-workspace-table-scroll]')
  await expect(viewport).toHaveAttribute('data-page-vertical-scroll', 'false')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1)
  await viewport.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect(cell(page, 'sku', 9)).toBeInViewport()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await page.mouse.move(5, 5)
  await page.mouse.wheel(0, 1000)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await page.screenshot({ path: test.info().outputPath('contract-list-scroll.png'), fullPage: true })
})

test('contract history locks background scrolling and restores it after closing', async ({ page }) => {
  await fixture(page)
  await page.evaluate(() => {
    document.body.style.minHeight = '2200px'
    document.documentElement.style.overflow = 'auto'
  })
  await page.getByRole('button', { name: '单据关系与历史 00123', exact: true }).click()
  await page.getByRole('button', { name: '历史记录', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '合同历史', exact: true })
  await expect(dialog).toContainText('暂无导出记录')
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe('hidden')
  const scrollY = await page.evaluate(() => window.scrollY)
  await page.mouse.move(5, 5)
  await page.mouse.wheel(0, 500)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY)
  await page.getByRole('button', { name: '关闭合同历史', exact: true }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('auto')
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY)
  await page.mouse.wheel(0, 500)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollY)
})

test('column resize updates frozen offsets, supports cancel/reset and persists locally', async ({ page }) => {
  const f = await fixture(page)
  const original = (await header(page, 'image').boundingBox())!.width
  const styleLeft = (await cell(page, 'materialStyle').boundingBox())!.x
  const grip = handle(page, '产品图')
  const box = (await grip.boundingBox())!
  await page.mouse.move(box.x + 4, box.y + 10); await page.mouse.down()
  await page.mouse.move(box.x + 64, box.y + 10, { steps: 5 }); await page.mouse.up()
  await expect(grip).toHaveAttribute('aria-valuenow', String(original + 60))
  expect((await cell(page, 'materialStyle').boundingBox())!.x).toBeCloseTo(styleLeft + 60, 0)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aibj.contract-table-widths.v1') || '{}').image)).toBe(original + 60)
  await page.reload()
  await expect(grip).toHaveAttribute('aria-valuenow', String(original + 60))
  await grip.focus(); await grip.press('ArrowRight')
  await expect(grip).toHaveAttribute('aria-valuenow', String(original + 70))
  const next = (await grip.boundingBox())!
  await page.mouse.move(next.x + 4, next.y + 10); await page.mouse.down()
  await page.mouse.move(next.x + 44, next.y + 10, { steps: 5 }); await page.keyboard.press('Escape'); await page.mouse.up()
  await expect(grip).toHaveAttribute('aria-valuenow', String(original + 70))
  await grip.dblclick()
  await expect(grip).toHaveAttribute('aria-valuenow', String(original))
  const actions = handle(page, '操作')
  const actionsWidth = Number(await actions.getAttribute('aria-valuenow'))
  const minActionsWidth = Number(await actions.getAttribute('aria-valuemin'))
  for (let width = actionsWidth; width > minActionsWidth; width -= 50) await actions.press('Shift+ArrowLeft')
  await expect(actions).toHaveAttribute('aria-valuenow', String(minActionsWidth))
  await actions.press('ArrowRight')
  await expect(actions).toHaveAttribute('aria-valuenow', String(minActionsWidth + 10))
  await actions.press('ArrowRight')
  await expect(actions).toHaveAttribute('aria-valuenow', String(minActionsWidth + 20))
  const actionsHeader = page.getByRole('columnheader', { name: '操作', exact: true })
  expect((await actionsHeader.boundingBox())!.width).toBeCloseTo(minActionsWidth + 20, 0)
  await actions.dblclick()
  await expect(actions).toHaveAttribute('aria-valuenow', String(actionsWidth))
  expect(f.writes).toEqual([])
})

test('field configuration hides, locates, reorders and freezes columns without writes', async ({ page }, testInfo) => {
  const f = await fixture(page)
  let dialog = await configure(page)
  await dialog.getByRole('button', { name: '隐藏SKU', exact: true }).click()
  await expect(header(page, 'sku')).toHaveCount(0)
  await dialog.getByRole('button', { name: '定位SKU列', exact: true }).click()
  await expect(header(page, 'sku')).toHaveClass(/production-column-navigation-flash/)
  dialog = await configure(page)
  await dialog.getByRole('button', { name: '冻结SKU列', exact: true }).click()
  await dialog.getByRole('button', { name: '调整SKU顺序；可用上下箭头移动', exact: true }).press('ArrowUp')
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  const statusWidth = (await header(page, 'contractStatus').boundingBox())!.width
  await expect.poll(() => header(page, 'sku').evaluate((element) => getComputedStyle(element).left)).toBe(`${216 + statusWidth}px`)
  const viewport = page.locator('[data-workspace-table-scroll]')
  const before = (await cell(page, 'sku').boundingBox())!.x
  await viewport.evaluate((element) => { element.scrollLeft = 900 })
  expect((await cell(page, 'sku').boundingBox())!.x).toBeCloseTo(before, 0)
  const finalFrozenColumn = (await cell(page, 'materialStyle').boundingBox())!
  const actionColumn = (await page.locator('tbody [data-production-actions]').first().boundingBox())!
  const frozenRight = finalFrozenColumn.x + finalFrozenColumn.width
  expect(frozenRight).toBeLessThanOrEqual(actionColumn.x + 1)
  await locate(page, '生产要求')
  const requirements = cell(page, 'productionRequirements')
  await expect(requirements).toContainText('第五行')
  expect(await requirements.locator('.contract-row-cell-scroll').evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  const content = requirements.locator('.contract-row-cell-scroll')
  const actions = page.locator('tbody [data-production-actions]').first()
  const issue = actions.getByRole('button', { name: '下发供应商（导出文件） 00123', exact: true })
  await expect(issue).toHaveText('下发供应商（导出文件）')
  await issue.hover()
  await actions.getByRole('button', { name: '单据关系与历史 00123', exact: true }).hover()
  expect(await content.evaluate((element) => getComputedStyle(element, '::-webkit-scrollbar').display)).toBe('none')
  await content.hover({ position: { x: 10, y: 10 } })
  await page.mouse.wheel(0, 50)
  await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await testInfo.attach('列定位及滚动位置', { contentType: 'application/json', body: JSON.stringify({
    viewportWidth: page.viewportSize()?.width,
    frozenRight,
    actionLeft: actionColumn.x,
    actionsWidth: actionColumn.width,
    contentScrollTop: await content.evaluate((element) => element.scrollTop),
  }) })
  await page.screenshot({ path: test.info().outputPath('contract-readonly-table.png'), fullPage: true })
  dialog = await configure(page)
  await dialog.getByRole('button', { name: '恢复默认', exact: true }).click()
  await expect(header(page, 'sku')).toHaveCSS('left', 'auto')
  expect(f.writes).toEqual([])
})

test('contract workflow status stays first and frozen with an older display layout', async ({ page }) => {
  await page.addInitScript((key) => {
    if (sessionStorage.getItem('contract-layout-seeded')) return
    localStorage.setItem(key, JSON.stringify({
      order: ['image', 'sku', 'materialStyle', 'contractStatus'],
      hidden: ['contractStatus', 'materialStyle'],
      frozen: ['sku', 'image'],
    }))
    sessionStorage.setItem('contract-layout-seeded', 'yes')
  }, contractColumnStorageKey)
  await fixture(page)
  const fields = page.locator('.contract-workspace-table thead th[data-workspace-column]')
  const status = cell(page, 'contractStatus', 2)
  await expect(fields.nth(0)).toHaveAttribute('data-workspace-column', 'contractStatus')
  await expect(fields.nth(1)).toHaveAttribute('data-workspace-column', 'sku')
  await expect(fields.nth(2)).toHaveAttribute('data-workspace-column', 'image')
  await expect(header(page, 'materialStyle')).toHaveCount(0)
  await expect(status).toHaveText('待提交变更')
  const before = (await status.boundingBox())!.x
  await page.locator('[data-workspace-table-scroll]').evaluate((element) => { element.scrollLeft = 700 })
  expect((await status.boundingBox())!.x).toBeCloseTo(before, 0)
  const dialog = await configure(page)
  await expect(dialog.getByRole('button', { name: '隐藏流程状态', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '取消冻结流程状态列', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '状态固定在第一列并冻结', exact: true })).toBeDisabled()
  await page.reload()
  await expect(fields.nth(0)).toHaveAttribute('data-workspace-column', 'contractStatus')
  await expect(status).toHaveText('待提交变更')
})

test('invalid preferences recover and a failed new search hides stale records until retry', async ({ page }) => {
  await page.addInitScript(({ key, order }) => {
    if (sessionStorage.getItem('preferences-seeded')) return
    localStorage.setItem(key, JSON.stringify({ order, hidden: order, frozen: [] }))
    localStorage.setItem('aibj.contract-table-widths.v1', '{broken')
    sessionStorage.setItem('preferences-seeded', 'yes')
  }, { key: contractColumnStorageKey, order: defaultContractColumnOrder })
  const f = await fixture(page)
  await expect(cell(page, 'sku')).toBeVisible()
  f.fail()
  await page.getByRole('textbox', { name: '搜索', exact: true }).fill('00123')
  await expect(page.getByRole('alert')).toContainText('重试')
  await expect(cell(page, 'sku')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '搜索', exact: true })).toHaveValue('00123')
  f.recover()
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(cell(page, 'sku')).toHaveText('00123')
  expect(f.writes).toEqual([])
})
