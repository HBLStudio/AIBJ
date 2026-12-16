import { expect, test, type Page } from '@playwright/test'
import { fixture } from './production-table-fixture'

const table = (page: Page) => page.locator('.production-workspace-table')
const rows = (page: Page) => table(page).locator('tbody tr[data-production-record]')
const row = (page: Page, index: number) => table(page).locator(`tr[data-production-record="visible-${index}"]`)
const field = (page: Page, index: number, name: string) => row(page, index).locator(`[data-production-field="${name}"]`)

async function measuredStep<T>(name: string, action: () => Promise<T>) {
  return test.step(name, async () => {
    const started = Date.now()
    console.info(`[production-window] ${new Date(started).toISOString()} start: ${name}`)
    try { return await action() }
    finally { console.info(`[production-window] ${name}: ${Date.now() - started}ms`) }
  })
}

async function stageDraft(page: Page) {
  const target = field(page, 0, 'productionRequirements')
  await measuredStep('滚动到生产要求单元格', () => target.scrollIntoViewIfNeeded())
  await measuredStep('双击打开生产要求编辑', () => target.dblclick({ position: { x: 3, y: 3 } }))
  const input = target.locator('textarea')
  await expect(input).toBeVisible()
  await measuredStep('输入两行未保存草稿', () => input.fill('窗口回归未保存草稿\n第二行'))
  await expect(rows(page)).toHaveCount(50)
  expect((await row(page, 0).boundingBox())!.height).toBeGreaterThanOrEqual(168)
  await measuredStep('结束编辑暂存草稿', () => input.press('Control+Enter'))
  return target
}

async function largePage(page: Page, pageScroll: boolean) {
  await page.addInitScript((pageScroll) => {
    localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ listPageVerticalScroll: pageScroll }))
  }, pageScroll)
  const f = await fixture(page, 'sales', true)
  const records = Array.from({ length: 100 }, (_, index) => ({
    ...structuredClone(f.records[0]), id: `visible-${index}`, businessId: `可见行-${index + 1}`,
    sku: `SKU-${index + 1}`, businessSku: `SKU-${index + 1}`,
    rowHeight: [56, 80, 168, 240][index % 4],
    productionRequirements: '生产要求-' + (index + 1),
  }))
  const writes: unknown[] = []
  await page.route('**/api/production-workspace?**', async route => {
    const url = new URL(route.request().url())
    const current = Number(url.searchParams.get('page') || 1)
    const size = Number(url.searchParams.get('pageSize') || 10)
    await route.fulfill({ json: {
      records: records.slice((current - 1) * size, current * size), total: records.length,
      page: current, pageSize: size, permissions: f.permissions, summary: { all: records.length },
    } })
  })
  await page.route('**/api/production-workspace/visible-*/row-height', async route => {
    console.info(`[production-window] ${new Date().toISOString()} row-height PATCH received`)
    const body = route.request().postDataJSON() as { rowHeight: number }
    const index = Number(new URL(route.request().url()).pathname.split('/')[3].replace('visible-', ''))
    records[index].rowHeight = body.rowHeight
    writes.push(body)
    await route.fulfill({ json: body })
  })
  await page.reload()
  await page.getByRole('combobox', { name: '每页条数' }).selectOption('50')
  await expect.poll(() => rows(page).count()).toBeLessThan(30)
  await expect(rows(page).first()).toHaveAttribute('data-production-record', 'visible-0')
  return { records, writes, f }
}

async function scrollTo(page: Page, pageScroll: boolean, y: number) {
  await table(page).evaluate((node, { pageScroll, y }) => {
    const scroller = node.closest<HTMLElement>('[data-workspace-table-scroll]')!
    if (pageScroll) window.scrollTo(0, node.getBoundingClientRect().top + window.scrollY + y)
    else scroller.scrollTop = y
  }, { pageScroll, y })
}

async function copy(page: Page) {
  return table(page).evaluate(node => {
    const clipboardData = new DataTransfer()
    node.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }))
    return clipboardData.getData('text/plain')
  })
}

async function windowDom(page: Page) {
  return table(page).evaluate(node => {
    const body = node.querySelector('tbody')!
    const spacerHeight = (row: Element | null) =>
      row?.hasAttribute('data-production-window-spacer') ? row.getBoundingClientRect().height : 0
    return {
      mountedBusinessRows: body.querySelectorAll('tr[data-production-record]').length,
      topSpacerHeight: spacerHeight(body.firstElementChild),
      bottomSpacerHeight: spacerHeight(body.lastElementChild),
      totalBodyHeight: body.getBoundingClientRect().height,
    }
  })
}

for (const pageScroll of [true, false]) {
  const mode = pageScroll ? '整页' : '列表'

  test(`${mode}: 50 variable-height rows window on scroll with stable extent, header and frozen cells`, async ({ page }) => {
    const { records, writes, f } = await largePage(page, pageScroll)
    const totalHeight = (await table(page).locator('tbody').boundingBox())!.height
    const initial = await windowDom(page)
    const header = table(page).locator('th[data-workspace-column=status]')
    await scrollTo(page, pageScroll, 2500)
    await expect(row(page, 0)).toHaveCount(0)
    await expect.poll(() => rows(page).count()).toBeLessThan(30)
    expect((await table(page).locator('tbody').boundingBox())!.height).toBeCloseTo(totalHeight, 0)
    const middle = await windowDom(page)
    const id = await rows(page).first().getAttribute('data-production-record')
    expect(Number(id!.replace('visible-', ''))).toBeGreaterThan(0)
    const firstIndex = Number(id!.replace('visible-', ''))
    await expect(rows(page).first().locator('td').nth(1)).toContainText(String(firstIndex + 1))
    await table(page).evaluate(node => { node.parentElement!.scrollLeft = 450 })
    const frozen = rows(page).first().locator('[data-production-field=status]')
    await expect(frozen).toHaveCSS('position', 'sticky')
    expect((await frozen.boundingBox())!.x).toBeCloseTo((await header.boundingBox())!.x, 0)
    await expect(header).toHaveCSS('position', 'sticky')
    await scrollTo(page, pageScroll, 100_000)
    await expect(row(page, 49)).toHaveCount(1)
    const end = await windowDom(page)
    const domEvidence = {
      project: test.info().project.name, mode, viewport: page.viewportSize(),
      pageRecordCount: records.slice(0, 50).length, initial, middle, end,
    }
    await test.info().attach(`production-window-dom-${mode}.json`, {
      body: JSON.stringify(domEvidence, null, 2), contentType: 'application/json',
    })
    console.info('[production-window-dom] ' + JSON.stringify(domEvidence))
    await scrollTo(page, pageScroll, 0)
    await expect(row(page, 0)).toHaveCount(1)
    expect((await table(page).locator('tbody').boundingBox())!.height).toBeCloseTo(totalHeight, 0)
    expect(writes).toEqual([])
    expect(f.writes).toEqual([])
    await page.screenshot({ path: test.info().outputPath(`production-window-${mode}.png`) })
  })

  test(`${mode}: column copy includes all 50 rows and keyboard can reach offscreen rows`, async ({ page }) => {
    await largePage(page, pageScroll)
    // Start without a range: row focus itself must restore keyboard destinations.
    await row(page, 0).focus()
    await expect(rows(page)).toHaveCount(50)
    for (let i = 0; i < 35; i++) await page.keyboard.press('ArrowDown')
    await expect(row(page, 35)).toBeFocused()
    // Cell navigation still uses the page's full records and real DOM.
    await field(page, 35, 'businessSku').focus()
    await page.keyboard.press('ArrowDown')
    await expect(field(page, 36, 'businessSku')).toHaveAttribute('data-production-range-selected', 'true')
    await page.keyboard.press('Shift+ArrowDown')
    expect(await copy(page)).toBe('SKU-37\nSKU-38')
    // Header selection must include the complete page, even after scrolling.
    await table(page).locator('th[data-workspace-column=businessSku]').click({ position: { x: 24, y: 20 } })
    await expect(rows(page)).toHaveCount(50)
    expect(await copy(page)).toBe(Array.from({ length: 50 }, (_, i) => 'SKU-' + (i + 1)).join('\n'))
    await page.locator('[data-workspace-select-all="production"]').click()
    await expect(page.locator('[data-workspace-select-all="production"]')).toHaveAttribute('aria-checked', 'true')
    await expect.poll(() => rows(page).count()).toBeLessThan(30)
    await scrollTo(page, pageScroll, 100_000)
    await expect(row(page, 49).getByRole('checkbox', { name: '选择生产单 可见行-50', exact: true })).toBeChecked()
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    await expect(rows(page).getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(50)
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  })

  test(`${mode}: 勾选与取消保留焦点、行高和可见行范围`, async ({ page }) => {
    await largePage(page, pageScroll)
    const first = row(page, 0).getByRole('checkbox', { name: '选择生产单 可见行-1', exact: true })
    const last = row(page, 49).getByRole('checkbox', { name: '选择生产单 可见行-50', exact: true })
    const original = await windowDom(page)
    await first.hover()
    await page.mouse.down()
    try {
      await expect(first).toBeFocused()
      expect(await rows(page).count()).toBeLessThan(30)
    } finally { await page.mouse.up() }
    await expect(first).toBeChecked()
    await scrollTo(page, pageScroll, 100_000)
    await expect(last).toBeInViewport()
    await expect(first).toBeFocused()
    expect((await windowDom(page)).totalBodyHeight).toBeCloseTo(original.totalBodyHeight, 0)
    await page.keyboard.press('Space')
    await expect(first).not.toBeChecked()
    await last.check()
    await scrollTo(page, pageScroll, 0)
    await expect(first).toBeInViewport()
    await expect(last).toBeFocused()
    await row(page, 0).locator('td').first().click({ position: { x: 3, y: 10 } })
    await expect(first).toBeChecked()
    await expect(row(page, 49)).toHaveCount(0)
    await scrollTo(page, pageScroll, 100_000)
    await expect(last).toBeChecked()
    expect(await rows(page).count()).toBeLessThan(30)
  })

  test(`${mode}: editor expands to 168px and drafts, cross-page checks survive`, async ({ page }) => {
    const { writes, f } = await measuredStep('独立准备50行大分页', () => largePage(page, pageScroll))
    const target = await stageDraft(page)
    await measuredStep('草稿期间向下及返回滚动', async () => {
      await scrollTo(page, pageScroll, 2500)
      await scrollTo(page, pageScroll, 0)
    })
    await expect(target).toContainText('窗口回归未保存草稿')
    const selected = page.getByRole('checkbox', { name: '选择生产单 可见行-1', exact: true })
    await measuredStep('勾选第一页首条', () => selected.check())
    await measuredStep('翻至第二页', () => page.getByRole('button', { name: '下一页', exact: true }).click())
    await measuredStep('跨页累加勾选', () => page.getByRole('checkbox', { name: '选择生产单 可见行-51', exact: true }).check())
    await measuredStep('返回第一页', () => page.getByRole('button', { name: '上一页', exact: true }).click())
    await expect(selected).toBeChecked()
    const actionMenu = page.getByRole('button', { name: '导出与批量', exact: true })
    const usesActionMenu = await actionMenu.isVisible()
    if (usesActionMenu) {
      await measuredStep('展开导出与批量核对跨页摘要', () => actionMenu.click())
      await expect(actionMenu).toHaveAttribute('aria-expanded', 'true')
    }
    await expect(page.getByText('已选择 2 条（含其他页）', { exact: true })).toBeVisible()
    await expect(selected).toBeChecked()
    if (usesActionMenu) {
      await measuredStep('关闭导出与批量返回草稿', () => actionMenu.click())
      await expect(actionMenu).toHaveAttribute('aria-expanded', 'false')
    }
    await expect(selected).toBeChecked()
    await expect(target).toContainText('窗口回归未保存草稿')
    await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
    expect(writes).toEqual([])
    expect(f.writes).toEqual([])
  })

  test(`${mode}: row-height save and viewport resize preserve draft and checks`, async ({ page }) => {
    const { writes, f } = await measuredStep('独立准备50行大分页', () => largePage(page, pageScroll))
    const target = await stageDraft(page)
    const selected = page.getByRole('checkbox', { name: '选择生产单 可见行-1', exact: true })
    await measuredStep('勾选首条以保护批量状态', () => selected.check())
    const handle = row(page, 0).getByRole('separator', { name: /^调整.*行高$/ })
    await measuredStep('聚焦首行行高手柄', () => handle.focus())
    const [response] = await Promise.all([
      measuredStep('等待首行行高PATCH响应', () => page.waitForResponse(response =>
        new URL(response.url()).pathname === '/api/production-workspace/visible-0/row-height'
        && response.request().method() === 'PATCH')),
      measuredStep('键盘End提交600行高', () => handle.press('End')),
    ])
    expect(response.status()).toBe(200)
    expect(response.request().postDataJSON()).toEqual({ rowHeight: 600 })
    expect(await response.json()).toEqual({ rowHeight: 600 })
    await expect(handle).toHaveAttribute('aria-disabled', 'false')
    await expect.poll(async () => (await row(page, 0).boundingBox())!.height).toBeCloseTo(600, 0)
    await measuredStep('调整视口宽高', () => page.setViewportSize({ width: test.info().project.name === 'desktop' ? 1280 : 900, height: 700 }))
    await expect(target).toContainText('窗口回归未保存草稿')
    await expect(selected).toBeChecked()
    await expect(page.getByRole('button', { name: '保存修改', exact: true })).toBeEnabled()
    expect(writes).toEqual([{ rowHeight: 600 }])
    expect(f.writes).toEqual([])
  })

  test(`${mode}: pointer range drag can extend into rows that started outside the window`, async ({ page }) => {
    const { f, writes } = await largePage(page, pageScroll)
    const source = field(page, 0, 'status')
    await source.scrollIntoViewIfNeeded()
    const start = (await source.boundingBox())!
    // The padding is outside the native readonly-text selection region.
    await page.mouse.move(start.x + 3, start.y + 3)
    await page.mouse.down()
    try {
      await expect(rows(page)).toHaveCount(50)
      const target = field(page, 35, 'status')
      await target.scrollIntoViewIfNeeded()
      const end = (await target.boundingBox())!
      await page.mouse.move(end.x + 3, end.y + end.height / 2, { steps: 8 })
    } finally { await page.mouse.up() }
    await expect(table(page).locator('[data-production-field=status][data-production-range-selected=true]')).toHaveCount(36)
    expect((await copy(page)).split('\n')).toHaveLength(36)
    expect(f.writes).toEqual([])
    expect(writes).toEqual([])
  })

  test(`${mode}: printing restores all records and small pagination remains complete`, async ({ page }) => {
    await largePage(page, pageScroll)
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    await expect(rows(page)).toHaveCount(50)
    await expect(table(page).locator('[data-production-window-spacer]')).toHaveCount(0)
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await expect.poll(() => rows(page).count()).toBeLessThan(30)
    await page.getByRole('combobox', { name: '每页条数' }).selectOption('10')
    await expect(rows(page)).toHaveCount(10)
    await expect(table(page).locator('[data-production-window-spacer]')).toHaveCount(0)
  })

  test(`${mode}: status column width and shared height changes rebuild variable row measurements`, async ({ page }) => {
    const { records } = await largePage(page, pageScroll)
    records.forEach((record) => { Object.assign(record, { rowHeight: 56, status: '待确认模具影像', orderStatus: '已变更' }) })
    await page.reload()
    await page.getByRole('combobox', { name: '每页条数' }).selectOption('50')
    const grip = table(page).locator('[data-column-resize=status]')
    await grip.focus()
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft')
    // Compare a windowed extent to the complete measured DOM after wrapping.
    await expect.poll(() => rows(page).count()).toBeLessThan(30)
    const windowHeight = (await table(page).locator('tbody').boundingBox())!.height
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    await expect(rows(page)).toHaveCount(50)
    const completeHeight = (await table(page).locator('tbody').boundingBox())!.height
    expect(windowHeight).toBeCloseTo(completeHeight, 0)
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await scrollTo(page, pageScroll, 1300)
    await expect(row(page, 0)).toHaveCount(0)
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    expect((await table(page).locator('tbody').boundingBox())!.height).toBeCloseTo(completeHeight, 0)
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  })
}
