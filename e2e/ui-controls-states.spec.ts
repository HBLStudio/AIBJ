import { resolve } from 'node:path'
import { realpathSync } from 'node:fs'
import { expect, test, type Page, type Route } from '@playwright/test'
import { makePng } from '../shared/test-image-bytes'

const fixturePath = realpathSync(resolve('e2e/ui-controls-fixture.tsx')).replaceAll('\\', '/')
const problems = new WeakMap<Page, string[]>()
async function openFixture(page: Page, query: string) {
  await page.route('**/__ui-controls.html*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>
      <script type="module">import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;</script>
      <script type="module" src="/@fs/${fixturePath}"></script></html>`,
  }))
  await page.goto(`/__ui-controls.html?${query}`)
}

test.beforeEach(async ({ page }) => {
  const failures: string[] = []
  problems.set(page, failures)
  page.on('pageerror', (error) => failures.push(error.message))
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') failures.push(`Unexpected write: ${request.method()} ${new URL(request.url()).pathname}`)
  })
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, json: { error: 'unexpected_mock_request' } }))
  await page.route('**/api/production-orders/handlers', (route) => route.fulfill({ json: { users: [] } }))
})

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  expect(problems.get(page)).toEqual([])
})

test('silver history waits for GET before displaying a successful empty state', async ({ page }) => {
  let pending: Route | undefined
  await page.route('**/api/silver-prices', (route) => { pending = route })
  await openFixture(page, 'view=silver')
  await page.getByRole('button', { name: '管理银价', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '银价管理' })
  await expect.poll(() => Boolean(pending)).toBe(true)
  await expect(dialog.getByRole('status')).toContainText('正在读取银价历史')
  await expect(dialog.getByText('暂无银价记录')).toHaveCount(0)
  await pending!.fulfill({ json: { periods: [], active: { price: '13' } } })
  await expect(dialog.getByText('暂无银价记录')).toBeVisible()
  await expect(dialog.getByRole('status')).toHaveCount(0)
})

for (const scope of ['plain', 'detail']) {
  test(`silver history failure retries only GET and preserves input (${scope})`, async ({ page }, testInfo) => {
    const methods: string[] = []
    let retry: Route | undefined
    let recovering = false
    await page.route('**/api/silver-prices', (route) => {
      methods.push(route.request().method())
      if (recovering) { retry = route; return }
      return route.fulfill({ status: 503, json: { error: '银价历史暂时不可用', requestId: 'silver-history-test' } })
    })
    await openFixture(page, `view=silver&scope=${scope}`)
    await page.getByRole('button', { name: '管理银价', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '银价管理' })
    const retryButton = dialog.getByRole('button', { name: '重试读取银价历史', exact: true })
    await expect(retryButton).toBeVisible()
    await expect(dialog.getByText('暂无银价记录')).toHaveCount(0)
    if (scope === 'detail') {
      await expect(page.locator('[data-operation-toast]').getByRole('alert')).toHaveCount(1)
      await expect(page.locator('[data-operation-toast]')).toContainText('silver-history-test')
      await expect(dialog.getByRole('alert')).toHaveCount(0)
      await expect(dialog).not.toContainText('silver-history-test')
    } else await expect(dialog.getByRole('alert')).toContainText('silver-history-test')
    await dialog.getByPlaceholder('请输入银价').fill('17')
    await page.screenshot({ path: testInfo.outputPath(`silver-${scope}-failure.png`), animations: 'disabled' })
    const failedReads = methods.length
    recovering = true
    await retryButton.click()
    await expect.poll(() => Boolean(retry)).toBe(true)
    await expect(dialog.getByRole('status')).toContainText('正在读取银价历史')
    await retry!.fulfill({ json: { active: { price: '13' }, periods: [{ id: 'period-1', price: '13', effective_at: '2026-11-06T01:00:00Z', ended_at: null, created_by_name: '示例用户' }] } })
    await expect(dialog.getByRole('cell', { name: '示例用户' })).toBeVisible()
    await expect(dialog.getByPlaceholder('请输入银价')).toHaveValue('17')
    await expect(page.getByRole('spinbutton', { name: '银价', exact: true })).toHaveValue('13')
    expect(methods).toHaveLength(failedReads + 1)
    expect([...new Set(methods)]).toEqual(['GET'])
  })
}

for (const view of ['quote', 'production', 'labor']) {
  test(`${view} exit shows pending rows and attachments; continue retains input`, async ({ page }, testInfo) => {
    await openFixture(page, `view=${view}`)
    await page.getByRole('button', { name: '打开表格' }).click()
    const dialog = page.getByRole('dialog', { name: view === 'quote' ? '新建报价' : view === 'labor' ? '新建工费单' : '新建生产单', exact: true })
    const sku = dialog.getByRole('textbox', { name: view === 'production' ? '第1行 业务SKU' : '第1行 SKU', exact: true })
    await sku.fill('KEEP-INPUT')
    await dialog.getByRole('button', { name: '添加', exact: true }).click()
    const image = { name: 'pending.png', mimeType: 'image/png', buffer: makePng(64, 64) }
    if (view === 'quote') await dialog.locator('input[type=file]').setInputFiles(image)
    else await dialog.getByLabel('第1行添加产品图', { exact: true }).setInputFiles(image)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: '退出新建', exact: true })
    await expect(confirm).toContainText('1 行')
    await expect(confirm).toContainText('1 个附件')
    await expect(confirm).toContainText(view === 'production' ? '24 小时' : '不会保留')
    await page.screenshot({ path: testInfo.outputPath(`${view}-exit.png`), animations: 'disabled' })
    await confirm.getByRole('button', { name: '继续编辑', exact: true }).press('Enter')
    await expect(confirm).toHaveCount(0)
    await expect(sku).toHaveValue('KEEP-INPUT')
    await page.keyboard.press('Escape')
    await expect(confirm).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(sku).toHaveValue('KEEP-INPUT')
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await confirm.getByRole('button', { name: view === 'production' ? '退出' : '放弃并退出', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: '打开表格' }).click()
    await expect(sku).toHaveValue(view === 'production' ? 'KEEP-INPUT' : '')
    if (view === 'production') await expect(dialog.getByText(/附件需重新选择/)).toBeVisible()
  })
}

test('copy preparation keeps shared loading/error states, retry and modal focus', async ({ page }, testInfo) => {
  const requests: Route[] = []
  await page.route('**/api/production-workspace/controls-copy', (route) => { requests.push(route) })
  await openFixture(page, 'view=copy')
  const trigger = page.getByRole('button', { name: '打开表格' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '复制生产单', exact: true })
  await expect(dialog.getByRole('status')).toContainText('正在复制生产单及附件')
  await expect(dialog.locator('svg.animate-spin')).toBeVisible()
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  const overlay = await dialog.evaluate((element) => getComputedStyle(element.parentElement!).backgroundColor)
  expect(overlay).toBe('rgba(31, 48, 56, 0.45)')
  await page.screenshot({ path: testInfo.outputPath('copy-loading.png'), animations: 'disabled' })
  await expect.poll(() => requests.length).toBe(1)
  await requests[0].fulfill({ status: 403, json: { error: 'copy_unavailable' } })
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('copy-error.png'), animations: 'disabled' })
  await dialog.getByRole('button', { name: '重试', exact: true }).click()
  await expect.poll(() => requests.length).toBe(2)
  await expect(dialog.getByRole('status')).toBeVisible()
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  await requests[1].fulfill({ json: { id: 'controls-copy', sku: 'COPY-SKU', orderType: '样品', salesperson: { unionId: 'controls-user' }, payload: {}, productImages: [], cadImages: [], customerLogos: [], dxfFiles: [] } })
  const grid = page.getByRole('dialog', { name: '新建生产单', exact: true })
  await expect(grid).toBeVisible()
  await expect.poll(() => grid.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  expect(await grid.evaluate((element) => getComputedStyle(element.parentElement!).backgroundColor)).toBe(overlay)
  await page.screenshot({ path: testInfo.outputPath('copy-ready.png'), animations: 'disabled' })
  await grid.getByRole('button', { name: '关闭', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '退出新建', exact: true })
  await expect(confirm).not.toContainText('24 小时')
  await confirm.getByRole('button', { name: '放弃并退出', exact: true }).click()
  await expect(trigger).toBeFocused()
})

test('state gallery compares existing controls and modal focus without API writes', async ({ page }, testInfo) => {
  const methods: string[] = []
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) methods.push(request.method()) })
  await openFixture(page, 'view=states')
  await expect(page.getByRole('button', { name: '主要操作（禁用）', exact: true })).toHaveCSS('cursor', 'not-allowed')
  await expect(page.getByRole('button', { name: '拖动控件', exact: true })).toHaveCSS('cursor', 'grab')
  const input = page.getByRole('textbox', { name: '焦点输入示例', exact: true })
  await input.focus()
  await expect(input).toHaveCSS('border-color', 'rgb(18, 122, 95)')
  await expect(input).not.toHaveCSS('box-shadow', 'none')
  await page.screenshot({ path: testInfo.outputPath('states-gallery.png'), fullPage: true, animations: 'disabled' })
  await page.getByRole('button', { name: '重试示例', exact: true }).click()
  await expect(page.getByText('示例重试完成，暂无记录。')).toBeVisible()
  const trigger = page.getByRole('button', { name: '打开示例弹窗' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '控件状态弹窗' })
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused()
  await page.screenshot({ path: testInfo.outputPath('states-modal.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(methods).toEqual([])
})

test('state gallery remains readable at mobile width', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openFixture(page, 'view=states')
  await expect(page.getByRole('heading', { name: 'UI 状态对照' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.screenshot({ path: testInfo.outputPath('states-mobile.png'), fullPage: true, animations: 'disabled' })
})

for (const view of ['quote', 'production', 'labor']) {
  test(`${view} grid controls expose focus and a consistent close target`, async ({ page }, testInfo) => {
    await openFixture(page, `view=${view}`)
    const trigger = page.getByRole('button', { name: '打开表格' })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: view === 'quote' ? '新建报价' : view === 'labor' ? '新建工费单' : '新建生产单', exact: true })
    const close = dialog.getByRole('button', { name: '关闭', exact: true })
    await expect(close).toHaveCSS('width', '36px')
    await expect(close).toHaveCSS('height', '36px')
    for (const name of ['添加行数', '自定义行高']) {
      const input = dialog.getByRole('spinbutton', { name, exact: true })
      await input.focus()
      await expect(input).toHaveCSS('border-color', 'rgb(18, 122, 95)')
      await expect(input).not.toHaveCSS('box-shadow', 'none')
    }
    if (view === 'quote') {
      await expect(dialog.locator('details')).toHaveJSProperty('open', false)
      await expect(dialog.getByText('每行一款产品，可粘贴 Excel 区域或添加图片。')).toBeVisible()
      await dialog.locator('summary').focus()
      await page.keyboard.press('Enter')
      await expect(dialog.locator('details')).toHaveJSProperty('open', true)
      await page.keyboard.press('Enter')
    }
    await page.screenshot({ path: testInfo.outputPath(`${view}-controls.png`), animations: 'disabled' })
    await close.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: '退出新建' })).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })
}

for (const [action, result, field, color] of [
  ['confirm_cad', '重画', 'cadResult', 'rgb(130, 94, 45)'],
  ['confirm_remake', '确认退货', 'remakeResult', 'rgb(169, 74, 54)'],
  ['confirm_sample', '重新做', 'sampleResult', 'rgb(130, 94, 45)'],
] as const) {
  test(`${result} selection and submission have the same explicit tone and keep the action payload`, async ({ page }, testInfo) => {
    await openFixture(page, `view=actions&action=${action}`)
    const label = result === '确认退货' ? '退货并终止' : result === '重新做' ? '退回重做' : result
    const choice = action === 'confirm_sample' ? page.getByRole('combobox', { name: '处理结果' }) : page.getByRole('button', { name: label, exact: true })
    if (action === 'confirm_sample') await choice.selectOption(result)
    else await choice.click()
    await expect(choice).toHaveCSS('color', color)
    const reason = page.getByRole('textbox', { name: '原因', exact: true })
    if (action !== 'confirm_sample') await reason.fill('示例原因')
    const submit = page.getByRole('button', { name: `提交：${label}`, exact: true })
    await expect(submit).toHaveCSS('color', color)
    await page.screenshot({ path: testInfo.outputPath(`${action}-tone.png`), animations: 'disabled' })
    await submit.click()
    await expect(page.getByTestId('submitted')).toHaveText(JSON.stringify({ action, [field]: result, reason: action === 'confirm_sample' ? '' : '示例原因' }))
  })
}
