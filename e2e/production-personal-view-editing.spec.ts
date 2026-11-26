import { expect, test, type Page } from '@playwright/test'
import { edit, fixture } from './production-table-fixture'

const views = (page: Page) => page.getByRole('group', { name: '个人视图' })
const notice = (page: Page) => page.getByRole('group', { name: '未保存的视图调整' })
async function createSelectedView(page: Page, name = '常用视图') {
  await page.getByRole('button', { name: '创建个人视图' }).click()
  const dialog = page.getByRole('dialog', { name: '创建个人视图' })
  await dialog.getByRole('textbox', { name: '名称' }).fill(name)
  await dialog.getByRole('button', { name: '创建视图' }).click()
  await views(page).getByRole('button', { name, exact: true }).click()
}
async function renameView(page: Page, name = '常用视图') {
  await views(page).getByRole('button', { name: '更多视图操作：' + name }).click()
  await page.getByRole('dialog', { name: '管理个人视图：' + name }).getByRole('button', { name: '重命名', exact: true }).click()
  return views(page).getByRole('textbox', { name: '重命名视图' })
}

test('rename edits the view tab directly and Enter commits only its name', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  const patches: Record<string, unknown>[] = []
  page.on('request', (request) => { if (request.method() === 'PATCH' && request.url().includes('/personal-views/')) patches.push(request.postDataJSON()) })
  const input = await renameView(page)
  await expect(page.getByRole('dialog', { name: '编辑个人视图' })).toHaveCount(0)
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('常用视图')
  expect(await input.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd])).toEqual([0, 4])
  await page.screenshot({ path: test.info().outputPath('inline-view-rename.png') })
  await input.fill('新的名称')
  await input.press('Enter')
  await expect(views(page).getByRole('button', { name: '新的名称', exact: true })).toBeVisible()
  expect(patches).toEqual([{ name: '新的名称' }])
  expect(f.writes).toHaveLength(0)
})

test('view adjustments show a persistent save notice until saved or cleared', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  await expect(notice(page)).toHaveCount(0)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  await expect(notice(page)).toBeVisible()
  await expect(notice(page)).toContainText('视图有未保存调整')
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await page.getByRole('button', { name: '字段配置', exact: true }).click()
  await expect(notice(page)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('persistent-view-save.png') })
  const box = await notice(page).boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await notice(page).getByRole('button', { name: '保存个人视图', exact: true }).click()
  await expect(notice(page)).toHaveCount(0)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-saved-views.v1.sales')!)[0])
  expect(saved.state.widths.sku).toBeGreaterThan(160)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  await expect(notice(page)).toBeVisible()
  await notice(page).getByRole('button', { name: '清除', exact: true }).click()
  await expect(notice(page)).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('rename supports Escape, blur, unchanged names and Chinese composition without duplicate requests', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  const patches: Record<string, unknown>[] = []
  page.on('request', (request) => { if (request.method() === 'PATCH' && request.url().includes('/personal-views/')) patches.push(request.postDataJSON()) })
  let input = await renameView(page)
  await input.fill('取消的名称')
  await input.press('Escape')
  await expect(views(page).getByRole('button', { name: '常用视图', exact: true })).toBeFocused()
  expect(patches).toHaveLength(0)
  input = await renameView(page)
  await input.press('Enter')
  await expect(input).toHaveCount(0)
  expect(patches).toHaveLength(0)
  input = await renameView(page)
  await input.fill('输入法名称')
  await input.dispatchEvent('compositionstart')
  await input.press('Enter')
  await expect(input).toBeVisible()
  expect(patches).toHaveLength(0)
  await input.dispatchEvent('compositionend')
  await page.getByPlaceholder('搜索 SKU、记录编号、业务生产要求或跟单生产要求；多个关键词用空格分隔').click()
  await expect(views(page).getByRole('button', { name: '输入法名称', exact: true })).toBeVisible()
  expect(patches).toEqual([{ name: '输入法名称' }])
  expect(f.writes).toHaveLength(0)
})

test('invalid or failed rename preserves the inline draft and allows retry without changing view settings', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  await createSelectedView(page, '已有名称')
  const input = await renameView(page, '常用视图')
  await input.fill('   ')
  await input.press('Enter')
  await expect(page.getByRole('alert')).toContainText('请输入视图名称')
  await expect(input).toBeVisible()
  await input.fill('已有名称')
  await input.press('Enter')
  await expect(page.getByRole('alert')).toContainText('视图名称已存在')
  let failures = 1
  await page.route('**/api/production-workspace/personal-views/*', async (route) => {
    if (route.request().method() === 'PATCH' && failures-- > 0) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    return route.fallback()
  })
  await input.fill('重试成功')
  await input.press('Enter')
  await expect(page.getByRole('alert')).toContainText('个人视图同步失败')
  await expect(input).toHaveValue('重试成功')
  await expect(views(page).getByRole('button', { name: '已有名称', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await input.press('Enter')
  await expect(views(page).getByRole('button', { name: '重试成功', exact: true })).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  expect(f.writes).toHaveLength(0)
})

test('failed view save retains the notice and current configuration until a successful retry', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  const search = page.getByPlaceholder('搜索 SKU、记录编号、业务生产要求或跟单生产要求；多个关键词用空格分隔')
  await search.fill('待保存筛选')
  await search.press('Tab')
  let failures = 1
  await page.route('**/api/production-workspace/personal-views/*', async (route) => {
    if (route.request().method() === 'PATCH' && failures-- > 0) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
    return route.fallback()
  })
  await notice(page).getByRole('button', { name: '保存个人视图', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('个人视图同步失败')
  await expect(notice(page)).toBeVisible()
  await expect(search).toHaveValue('待保存筛选')
  await notice(page).getByRole('button', { name: '保存个人视图', exact: true }).click()
  await expect(notice(page)).toHaveCount(0)
  await search.fill('临时筛选')
  await search.press('Tab')
  await notice(page).getByRole('button', { name: '清除', exact: true }).click()
  await expect(search).toHaveValue('待保存筛选')
  expect(f.writes).toHaveLength(0)
})

test('public view changes offer save as and cannot overwrite the previously selected personal view', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  await page.getByRole('button', { name: /^入库发货/ }).click()
  await expect(views(page).getByRole('button', { name: '常用视图', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(notice(page)).toHaveCount(0)
  const search = page.getByPlaceholder('搜索 SKU、记录编号、业务生产要求或跟单生产要求；多个关键词用空格分隔')
  await search.fill('额外筛选'); await search.press('Tab')
  await expect(notice(page).getByRole('button', { name: '另存为视图' })).toBeVisible()
  await notice(page).getByRole('button', { name: '另存为视图' }).click()
  const dialog = page.getByRole('dialog', { name: '创建个人视图' })
  await dialog.getByRole('textbox', { name: '名称' }).fill('已完成视图')
  await dialog.getByRole('button', { name: '创建视图' }).click()
  await expect(notice(page)).toHaveCount(0)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aibj.production-saved-views.v1.sales')!) as Array<{ name: string; state: { status: string } }>)
  expect(saved.find((item) => item.name === '常用视图')!.state.status).toBe('all')
  expect(saved.find((item) => item.name === '已完成视图')!.state.status).toBe('inbound')
  expect(f.writes).toHaveLength(0)
})

test('business drafts remain separate and block clearing or saving view preferences', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  await page.locator('[data-column-resize="sku"]').press('ArrowRight')
  const input = await edit(page, 'businessSku')
  await input.fill('业务草稿')
  await input.press('Control+Enter')
  await expect(notice(page).getByRole('button', { name: '保存个人视图', exact: true })).toBeDisabled()
  await expect(notice(page).getByRole('button', { name: '清除', exact: true })).toBeDisabled()
  await expect(notice(page)).toContainText('请先保存或取消业务数据修改')
  await expect(page.locator('[data-production-field="businessSku"]').first()).toContainText('业务草稿')
  expect(f.writes).toHaveLength(0)
})

test('restoring the original column width removes the save notice without persisting', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  const patches: string[] = []
  page.on('request', (request) => { if (request.method() === 'PATCH') patches.push(request.url()) })
  const resize = page.locator('[data-column-resize="sku"]')
  await resize.press('ArrowRight')
  await expect(notice(page)).toBeVisible()
  await resize.press('ArrowLeft')
  await expect(notice(page)).toHaveCount(0)
  expect(patches).toHaveLength(0)
  expect(f.writes).toHaveLength(0)
})

test('new adjustments made during saving remain visible after the earlier save succeeds', async ({ page }) => {
  const f = await fixture(page)
  await createSelectedView(page)
  let release: (() => void) | undefined
  let started: (() => void) | undefined
  const requestStarted = new Promise<void>((resolve) => { started = resolve })
  const held = new Promise<void>((resolve) => { release = resolve })
  let requests = 0
  await page.route('**/api/production-workspace/personal-views/*', async (route) => {
    if (route.request().method() === 'PATCH' && ++requests === 1) { started!(); await held }
    return route.fallback()
  })
  const resize = page.locator('[data-column-resize="sku"]')
  await resize.press('ArrowRight')
  await notice(page).getByRole('button', { name: '保存个人视图', exact: true }).click()
  await requestStarted
  await resize.press('ArrowRight')
  release!()
  await expect(notice(page).getByRole('button', { name: '保存个人视图', exact: true })).toBeEnabled()
  await notice(page).getByRole('button', { name: '保存个人视图', exact: true }).click()
  await expect(notice(page)).toHaveCount(0)
  expect(requests).toBe(2)
  expect(f.writes).toHaveLength(0)
})

test('save notice follows the active view before another tab or the create button', async ({ page }) => {
  test.setTimeout(60_000)
  const f = await fixture(page)
  const initialHeaderHeight = await page.getByRole('region', { name: '生产状态筛选' }).evaluate(element => element.getBoundingClientRect().height)
  for (const name of ['视图一', '视图二', '视图三']) await createSelectedView(page, name)
  for (const [index, name] of ['视图一', '视图二', '视图三'].entries()) {
    const tab = views(page).getByRole('button', { name, exact: true })
    await tab.click()
    await page.locator('[data-column-resize="sku"]').press('ArrowRight')
    const activeItem = views(page).locator('[data-personal-view-item]').filter({ has: page.getByRole('button', { name, exact: true }) })
    await expect(activeItem).toHaveCount(1)
    await expect(activeItem.getByRole('group', { name: '未保存的视图调整' })).toHaveCount(1)
    const noticeMeasurements = await notice(page).evaluate(element => {
      const result = []
      for (let current: Element | null = element; current && result.length < 5; current = current.parentElement) {
        const rect = current.getBoundingClientRect(), style = getComputedStyle(current)
        result.push({ role: current.getAttribute('aria-label'), x: rect.x, y: rect.y, width: rect.width, height: rect.height, scrollLeft: current.scrollLeft, clientWidth: current.clientWidth, scrollWidth: current.scrollWidth, overflow: style.overflow, shrink: style.flexShrink })
      }
      return result
    })
    await test.info().attach(`view-notice-${index}.json`, { contentType: 'application/json', body: JSON.stringify(noticeMeasurements) })
    await expect(notice(page)).toBeInViewport({ ratio: 1 })
    expect(await page.getByRole('region', { name: '生产状态筛选' }).evaluate(element => element.getBoundingClientRect().height)).toBe(initialHeaderHeight)
    const [actionsBox, noticeBox, nextBox] = await Promise.all([
      views(page).getByRole('button', { name: '更多视图操作：' + name }).boundingBox(),
      notice(page).boundingBox(),
      (index < 2 ? views(page).getByRole('button', { name: ['视图二', '视图三'][index], exact: true }) : page.getByRole('button', { name: '创建个人视图' })).boundingBox(),
    ])
    expect(actionsBox && noticeBox && nextBox).toBeTruthy()
    expect(noticeBox!.x - (actionsBox!.x + actionsBox!.width)).toBeGreaterThanOrEqual(0)
    expect(noticeBox!.x - (actionsBox!.x + actionsBox!.width)).toBeLessThanOrEqual(12)
    expect(Math.abs(noticeBox!.y + noticeBox!.height / 2 - (actionsBox!.y + actionsBox!.height / 2))).toBeLessThan(3)
    expect(nextBox!.x).toBeGreaterThanOrEqual(noticeBox!.x + noticeBox!.width)
    expect(noticeBox!.x).toBeGreaterThanOrEqual(0)
    expect(noticeBox!.x + noticeBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    if (index === 0) await page.screenshot({ path: test.info().outputPath('save-next-to-active-view.png') })
    await notice(page).getByRole('button', { name: '清除', exact: true }).click()
    await expect(notice(page)).toHaveCount(0)
  }
  expect(f.writes).toHaveLength(0)
})
