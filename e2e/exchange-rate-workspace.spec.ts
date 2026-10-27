import { expect, test, type Page } from '@playwright/test'

const category = '汇率维护'
const columns = ['月份', 'USD汇率', 'EUR汇率', 'AUD汇率', 'GBP汇率', 'JPY汇率', '重复判断', '创建人', '创建时间', '最后修改人', '最后修改时间']
const record = {
  id: '00000000-0000-4000-8000-202610000000', category, businessId: '2026-10',
  feishuRecordId: null, sourceVersion: 2, syncStatus: 'local', lastSyncError: null,
  values: { 月份: '2026-10', USD汇率: '6.6', EUR汇率: '7.5' }, images: [],
}

async function mockWorkspace(page: Page, canManage = true) {
  await page.clock.setFixedTime(new Date('2026-10-24T04:00:00Z'))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'on_exchange_manager', name: '黄彬琳', roles: [{ code: 'quoter', name: '报价员' }] } } }))
  await page.route(/\/api\/data\/tables\/[^/]+\/views(?:\/[^/]+)?(?:\?.*)?$/, (route) => route.fulfill({ json: { views: [] } }))
  await page.route('**/api/data/tables', (route) => route.fulfill({ json: { tables: [{ category, total: 34, pending: 0, idField: '月份', permissions: { canRead: true, canEdit: canManage, canManage } }] } }))
  await page.route('**/api/data/tables/*/permissions', (route) => route.fulfill({ json: { readers: [], editors: [], managers: [{ unionId: 'on_exchange_manager', name: '黄彬琳', isActive: true, avatarUrl: null }] } }))
  await page.route('**/api/data/tables/*/records?*', (route) => route.fulfill({ json: {
    category, idField: '月份', records: [record], columns,
    filterFields: columns.map((label) => ({ label, type: label.includes('汇率') ? 'number' : 'text', options: [] })),
    page: 1, pageSize: 200, total: 34, hasMore: false,
  } }))
  await page.route('**/api/data/tables/*/duplicate-marks?*', (route) => route.fulfill({ json: { ids: [] } }))
  await page.route('**/api/data/tables/*/change-logs*', (route) => route.fulfill({ json: { records: [], nextCursor: null } }))
  await page.route('**/api/exchange-rates', (route) => route.fulfill({ json: {
    canManage, canAssignManager: false, managers: [{ unionId: 'on_exchange_manager', name: '黄彬琳' }],
  } }))
  await page.goto('/data?table=' + encodeURIComponent(category))
  await expect(page.locator('[data-workspace-cell][data-column="USD汇率"]')).toHaveText('6.6')
}

async function chooseMonth(page: Page, month: string) {
  await page.getByRole('button', { name: '月份', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '月份选择', exact: true })
  const [year, number] = month.split('-').map(Number)
  const displayedYear = Number((await picker.locator('strong').textContent())?.replace('年', ''))
  for (let step = 0; step < Math.abs(year - displayedYear); step++) await picker.getByRole('button', { name: year < displayedYear ? '上一年' : '下一年', exact: true }).click()
  await picker.getByRole('gridcell', { name: `${year}年${number}月`, exact: true }).click()
}

test('uses the full data workspace toolbar and read-only monthly grid in the Other group', async ({ page }) => {
  await mockWorkspace(page)
  await expect(page.getByRole('region', { name: '其他组' }).getByRole('button', { name: /^汇率维护/ })).toContainText('34')
  for (const name of ['分组', '修改日志', '字段配置', '新增', '权限配置']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '搜索', exact: true })).toBeVisible()
  await expect(page.getByText('已固定', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^删除 / })).toHaveCount(0)
  await page.locator('[data-workspace-cell][data-column="USD汇率"]').dblclick()
  await expect(page.getByRole('textbox', { name: '编辑USD汇率' })).toHaveCount(0)
  await page.getByRole('button', { name: '权限配置', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('黄彬琳')
  await page.getByRole('button', { name: '关闭权限配置', exact: true }).click()
  await page.screenshot({ path: 'outputs/exchange-rate-workspace-' + test.info().project.name + '.png', fullPage: true })
})

test('creates multi currency monthly rates through the shared New dialog and preserves duplicate errors', async ({ page }) => {
  await mockWorkspace(page)
  const submitted: unknown[] = []
  await page.route('**/api/data/tables/*/records', async (route) => {
    submitted.push(route.request().postDataJSON())
    await route.fulfill({ status: submitted.length === 1 ? 409 : 201, json: submitted.length === 1 ? { error: 'exchange_rate_exists' } : { record } })
  })
  await page.getByRole('button', { name: '新增', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新增汇率维护记录' })
  await chooseMonth(page, '2026-10')
  await dialog.getByRole('textbox', { name: 'USD汇率', exact: true }).fill('6.6')
  await dialog.getByRole('textbox', { name: 'EUR汇率', exact: true }).fill('7.5')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('该币种本月汇率已固定')
  await expect(dialog.getByRole('textbox', { name: 'USD汇率', exact: true })).toHaveValue('6.6')
  await chooseMonth(page, '2026-11')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(submitted).toEqual([
    { fields: { 月份: '2026-10', USD汇率: '6.6', EUR汇率: '7.5' } },
    { fields: { 月份: '2026-11', USD汇率: '6.6', EUR汇率: '7.5' } },
  ])
})

test('viewers can inspect rates but cannot create or manage permissions', async ({ page }) => {
  await mockWorkspace(page, false)
  await expect(page.getByRole('button', { name: '新增', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '权限配置', exact: true })).toHaveCount(0)
  await expect(page.getByText('只读', { exact: true })).toBeVisible()
})

test('styled month picker selects years, shows selection and keeps Escape within the picker', async ({ page }) => {
  await mockWorkspace(page)
  await page.getByRole('button', { name: '新增', exact: true }).click()
  const form = page.getByRole('dialog', { name: '新增汇率维护记录', exact: true })
  const trigger = form.getByRole('button', { name: '月份', exact: true })
  await expect(trigger).toContainText('请选择月份')
  await expect(form.locator('input[type=month]')).toHaveCount(0)
  await chooseMonth(page, '2025-12')
  await expect(trigger).toContainText('2025年12月')
  await trigger.click()
  const picker = page.getByRole('dialog', { name: '月份选择', exact: true })
  await expect(picker.getByRole('gridcell', { name: '2025年12月', exact: true })).toHaveAttribute('aria-selected', 'true')
  await picker.getByRole('gridcell', { name: '2025年12月', exact: true }).press('ArrowRight')
  await expect(picker.getByRole('gridcell', { name: '2026年1月', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(trigger).toContainText('2026年1月')
  await expect(form).toBeVisible()
  await trigger.click()
  await picker.getByRole('button', { name: '本月', exact: true }).click()
  await trigger.click()
  await expect(picker.getByRole('gridcell', { name: '2026年10月', exact: true })).toHaveAttribute('aria-current', 'date')
  await page.screenshot({ path: 'outputs/exchange-month-picker-' + test.info().project.name + '.png', fullPage: true })
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(form).toBeVisible()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await picker.getByRole('button', { name: '清除', exact: true }).click()
  await expect(trigger).toContainText('请选择月份')
  await trigger.click()
  const rateInput = form.getByRole('textbox', { name: 'USD汇率', exact: true })
  const rateBounds = await rateInput.boundingBox()
  if (!rateBounds) throw new Error('USD input must be visible')
  await rateInput.click({ position: { x: rateBounds.width - 12, y: rateBounds.height / 2 } })
  await expect(picker).toHaveCount(0)
  await expect(rateInput).toBeFocused()
  await expect(form).toBeVisible()
})

test('month picker supports PageUp, PageDown, row navigation and Tab to the next form field', async ({ page }) => {
  await mockWorkspace(page)
  await page.getByRole('button', { name: '新增', exact: true }).click()
  const form = page.getByRole('dialog', { name: '新增汇率维护记录', exact: true })
  await form.getByRole('button', { name: '月份', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '月份选择', exact: true })
  await expect(picker.getByRole('gridcell', { name: '2026年10月', exact: true })).toBeFocused()
  await page.keyboard.press('PageUp')
  await expect(picker.getByRole('gridcell', { name: '2025年10月', exact: true })).toBeFocused()
  await page.keyboard.press('PageDown')
  await page.keyboard.press('ArrowUp')
  await expect(picker.getByRole('gridcell', { name: '2026年6月', exact: true })).toBeFocused()
  await page.keyboard.press('Home')
  await expect(picker.getByRole('gridcell', { name: '2026年5月', exact: true })).toBeFocused()
  await page.keyboard.press('End')
  await expect(picker.getByRole('gridcell', { name: '2026年8月', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(picker.getByRole('button', { name: '本月', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(form.getByRole('button', { name: '月份', exact: true })).toContainText('2026年10月')
  await form.getByRole('button', { name: '月份', exact: true }).click()
  await expect(picker.getByRole('gridcell', { name: '2026年10月', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(picker.getByRole('button', { name: '清除', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(form.getByRole('button', { name: '月份', exact: true })).toContainText('请选择月份')
  await form.getByRole('button', { name: '月份', exact: true }).click()
  await expect(picker.getByRole('gridcell', { name: '2026年10月', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(picker).toHaveCount(0)
  await expect(form.getByRole('textbox', { name: 'USD汇率', exact: true })).toBeFocused()
})
