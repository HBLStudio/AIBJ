import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { cell, collapseComments, fixture } from './production-table-fixture'
import { openWorkspaceFieldFilter } from './workspace-condition-assertions'

const table = (page: Page) => page.locator('.production-workspace-table')
const header = (page: Page, field: string) => table(page).locator(`th[data-workspace-column="${field}"]`)
const workflow = '业务指派跟单'
const image = {
  name: '冻结遮挡验证.svg', fileToken: 'frozen-visibility',
  url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#719f92"/><circle cx="60" cy="60" r="30" fill="#f8faf9"/></svg>'),
}

// Restore only the two pre-fix stacking levels. The app still supplies the
// original left:auto rule, column order, widths, media and real event handlers.
const oldStacking = `@media (max-width: 1100px) {
  .production-workspace-table:not([data-production-custom-frozen='true']) thead [data-workspace-column='sku'],
  .production-workspace-table:not([data-production-custom-frozen='true']) thead [data-workspace-column='image'] { z-index: 5 !important; }
  .production-workspace-table:not([data-production-custom-frozen='true']) tbody [data-production-field='sku'],
  .production-workspace-table:not([data-production-custom-frozen='true']) tbody [data-production-field='image'] { z-index: 2 !important; }
}`

async function setup(page: Page, pageScroll: boolean) {
  await page.addInitScript(pageScroll => {
    localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ listPageVerticalScroll: pageScroll }))
  }, pageScroll)
  const f = await fixture(page, 'sales', true)
  for (const record of f.records) Object.assign(record, { productImages: [image], rowHeight: 168 })
  await page.reload()
  await collapseComments(page)
  await expect(table(page).locator('tbody tr[data-production-record]')).toHaveCount(6)
  await expect(table(page)).not.toHaveAttribute('data-production-custom-frozen', 'true')
  await expect(table(page).locator('thead th[data-workspace-column]').first()).toHaveAttribute('data-workspace-column', 'status')
  await expect(cell(page, 'image').locator('img')).toHaveJSProperty('complete', true)
  await expect.poll(() => cell(page, 'image').locator('img').evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  return f
}

async function horizontalScroll(page: Page, left: number) {
  await table(page).evaluate((node, left) => { node.parentElement!.scrollLeft = left }, left)
  await expect.poll(() => table(page).evaluate(node => node.parentElement!.scrollLeft)).toBe(left)
  await page.mouse.move(2, 2)
}

// Check the actual glyphs, including the first character. Equal outer cell
// coordinates do not detect another cell painting over its text.
async function textProbe(target: Locator, text: string) {
  return target.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) if (node.textContent === text) break
    if (!node) throw new Error(`Missing rendered text: ${text}`)
    const owner = element.closest('td,th')
    const points = Array.from(text).map((character, index) => {
      const range = document.createRange()
      range.setStart(node!, index)
      range.setEnd(node!, index + character.length)
      const rect = range.getBoundingClientRect()
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height / 2
      const hit = document.elementFromPoint(x, y)
      const hitCell = hit?.closest('td,th')
      return {
        character, x, y, width: rect.width, height: rect.height,
        inViewport: x >= 0 && x < innerWidth && y >= 0 && y < innerHeight,
        ownsHit: hitCell === owner,
        hitField: hitCell?.getAttribute('data-production-field'),
        hitColumn: hitCell?.getAttribute('data-workspace-column'),
      }
    })
    return { text, fontSize: getComputedStyle(node.parentElement!).fontSize, points }
  }, text)
}

async function snapshot(page: Page, row = 0) {
  const layers = await table(page).evaluate(node =>
    Array.from(node.querySelectorAll('th[data-workspace-column],tbody tr[data-production-record]:first-child td[data-production-field]'))
      .filter(element => ['status', 'sku', 'image'].includes(element.getAttribute('data-workspace-column') ?? element.getAttribute('data-production-field') ?? ''))
      .map(element => {
        const style = getComputedStyle(element)
        return {
          tag: element.tagName, field: element.getAttribute('data-workspace-column') ?? element.getAttribute('data-production-field'),
          position: style.position, left: style.left, zIndex: style.zIndex, top: style.top,
        }
      }))
  return {
    layers,
    workflow: await textProbe(cell(page, 'status', row).locator('[data-workspace-workflow-status]'), workflow),
    order: await textProbe(cell(page, 'status', row).locator('[data-workspace-order-status]'), '—'),
    header: await textProbe(header(page, 'status'), '状态'),
  }
}

async function attach(info: TestInfo, name: string, evidence: unknown) {
  await info.attach(name, { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' })
}

async function assertVisible(page: Page, info: TestInfo, name: string, row = 0) {
  const evidence = await snapshot(page, row)
  await attach(info, name, evidence)
  for (const probe of [evidence.workflow, evidence.order, evidence.header]) {
    expect(Number.parseFloat(probe.fontSize)).toBeGreaterThanOrEqual(12)
    for (const point of probe.points) {
      expect(point.width).toBeGreaterThan(0)
      expect(point.height).toBeGreaterThan(0)
      expect(point.inViewport, `${name}: ${probe.text}/${point.character} 在可见区`).toBe(true)
      expect(point.ownsHit, `${name}: ${probe.text}/${point.character} 命中所属状态格`).toBe(true)
    }
  }
}

async function openStatusAtFirstCharacter(page: Page, row: number, businessId: string) {
  const probe = await textProbe(cell(page, 'status', row).locator('[data-workspace-workflow-status]'), workflow)
  const point = probe.points[0]
  expect(point.ownsHit).toBe(true)
  // A real mouse double click at the glyph, with no forced click or DOM event.
  await page.mouse.dblclick(point.x, point.y)
  const viewer = cell(page, 'status', row).getByRole('textbox', { name: `查看 ${businessId} 状态`, exact: true })
  await expect(viewer).toBeFocused()
  await expect(viewer).toHaveValue('业务指派跟单·—')
  await viewer.press('Escape')
  await expect(viewer).toHaveCount(0)
  await page.mouse.move(2, 2)
}

for (const pageScroll of [true, false]) {
  const mode = pageScroll ? '整页' : '列表'

  test(`${mode}: 默认冻结缩减后状态文字完整命中、可点击且表头可操作`, async ({ page }, info) => {
    const f = await setup(page, pageScroll)
    const narrow = page.viewportSize()!.width <= 1100
    await cell(page, 'status').scrollIntoViewIfNeeded()
    await horizontalScroll(page, 450)
    await expect(cell(page, 'status')).toHaveCSS('position', 'sticky')

    if (narrow) {
      await test.step('红对照：旧层级的真实 computedStyle 和文字命中复现遮挡', async () => {
        const oldStyle = await page.addStyleTag({ content: oldStacking })
        try {
          const red = await snapshot(page)
          await attach(info, `${mode}-旧层级-遮挡证据`, red)
          await expect(cell(page, 'image')).toHaveCSS('left', 'auto')
          await expect(cell(page, 'image')).toHaveCSS('z-index', '2')
          await expect(header(page, 'image')).toHaveCSS('z-index', '5')
          expect(red.workflow.points[0].ownsHit).toBe(false)
          expect(red.workflow.points[0].hitField).toBe('image')
          await page.screenshot({ path: info.outputPath(`production-frozen-${mode}-旧层级.png`) })
          await horizontalScroll(page, 250)
          const skuRed = await snapshot(page)
          await attach(info, `${mode}-旧层级-SKU遮挡证据`, skuRed)
          expect(skuRed.workflow.points[0].ownsHit).toBe(false)
          expect(skuRed.workflow.points[0].hitField).toBe('sku')
        } finally {
          await oldStyle.evaluate(node => node.parentNode?.removeChild(node))
          await horizontalScroll(page, 450)
        }
      })
    }

    for (const field of ['sku', 'image']) {
      if (narrow) {
        await expect(cell(page, field)).toHaveCSS('left', 'auto')
        await expect(header(page, field)).toHaveCSS('left', 'auto')
      } else {
        await expect(cell(page, field)).not.toHaveCSS('left', 'auto')
        await expect(header(page, field)).not.toHaveCSS('left', 'auto')
      }
      await expect(cell(page, field)).toHaveCSS('z-index', narrow ? 'auto' : '2')
      await expect(header(page, field)).toHaveCSS('z-index', narrow ? '3' : '5')
      // Keep the header vertically sticky when cancelling only left freezing.
      await expect(header(page, field)).toHaveCSS('position', 'sticky')
      await expect(header(page, field)).toHaveCSS('top', '0px')
    }
    await assertVisible(page, info, `${mode}-横向450`)
    await page.screenshot({ path: info.outputPath(`production-frozen-${mode}-修复后.png`) })
    await openStatusAtFirstCharacter(page, 0, f.records[0].businessId)
    await horizontalScroll(page, 250)
    await assertVisible(page, info, `${mode}-横向250`)
    await openStatusAtFirstCharacter(page, 0, f.records[0].businessId)
    await horizontalScroll(page, 450)

    // Exercise real vertical scrolling in each mode, keeping row 2 fully visible.
    await table(page).evaluate((node, pageScroll) => {
      const scroller = node.parentElement!
      if (pageScroll) {
        const appBottom = document.querySelector('[data-app-header-bar]')?.closest('header')?.getBoundingClientRect().bottom ?? 0
        window.scrollTo(0, scrollY + node.getBoundingClientRect().top - appBottom + 130)
      } else scroller.scrollTop = 130
    }, pageScroll)
    await expect.poll(() => table(page).evaluate((node, pageScroll) =>
      pageScroll ? window.scrollY : node.parentElement!.scrollTop, pageScroll)).toBeGreaterThan(0)
    await expect.poll(async () => (await snapshot(page, 1)).header.points.every(point => point.inViewport && point.ownsHit)).toBe(true)
    await assertVisible(page, info, `${mode}-纵横滚动后`, 1)
    await page.screenshot({ path: info.outputPath(`production-frozen-${mode}-纵横滚动.png`) })
    await openStatusAtFirstCharacter(page, 1, f.records[1].businessId)
    const opened = await openWorkspaceFieldFilter(page, '流程状态')
    await expect(opened.row.getByRole('button', { name: '候选值' })).toBeVisible()
    await opened.panel.getByRole('button', { name: '取消', exact: true }).click()
    expect(f.writes).toEqual([])
  })

  test(`${mode}: 自定义冻结仍保留SKU和产品图的左侧定位与层级`, async ({ page }, info) => {
    const f = await setup(page, pageScroll)
    await page.getByRole('button', { name: '字段配置', exact: true }).click()
    const panel = page.getByRole('dialog', { name: '字段配置', exact: true })
    await panel.getByRole('textbox', { name: '搜索字段' }).fill('马帮单号')
    await panel.getByRole('button', { name: '冻结马帮单号列', exact: true }).click()
    await page.getByRole('button', { name: '字段配置', exact: true }).click()
    await expect(table(page)).toHaveAttribute('data-production-custom-frozen', 'true')
    await cell(page, 'status').scrollIntoViewIfNeeded()
    await horizontalScroll(page, 450)
    for (const field of ['sku', 'image']) {
      await expect(cell(page, field)).not.toHaveCSS('left', 'auto')
      await expect(header(page, field)).not.toHaveCSS('left', 'auto')
      await expect(cell(page, field)).toHaveCSS('z-index', '2')
      await expect(header(page, field)).toHaveCSS('z-index', '5')
    }
    await assertVisible(page, info, `${mode}-自定义冻结`)
    await openStatusAtFirstCharacter(page, 0, f.records[0].businessId)
    await page.screenshot({ path: info.outputPath(`production-frozen-${mode}-自定义冻结.png`) })
    expect(f.writes).toEqual([])
  })
}
