import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'

const adminUser = {
  unionId: 'on_admin',
  name: '管理员',
  grayEnabled: false,
  roles: [{ code: 'super_admin', name: '超级管理员' }],
  workspaceScopes: { read: [], edit: [] },
  permissions: ['quotation', 'production', 'labor', 'contract', 'data'].map((workspace) => ({
    workspace,
    actionKey: 'workspace.access',
    effect: 'allow',
  })),
}

async function mockCommonApi(page: Page, capturedUrls: string[]) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    capturedUrls.push(`${url.pathname}${url.search}`)
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: adminUser } })
    if (url.pathname === '/api/auth/config') return route.fulfill({ json: { configured: true } })
    if (url.pathname === '/api/notifications') return route.fulfill({ json: { items: [], unreadCount: 0 } })
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/quotes') {
      return route.fulfill({
        json: {
          quotes: [{
            localId: 'q-1',
            feishuRecordId: 'recQ1',
            businessId: 'BJ202611300123',
            sku: 'SKU-123-A',
            legacySystemId: 'OLD-123',
            material: 'S925',
            style: '戒指',
            customer: '客户123号',
            description: `${'非常长的产品描述前置说明文本内容，'.repeat(4)}重点工艺123号电镀`,
            status: '报价审核',
            orderStatus: '未下生产单',
            salesperson: '张三',
            quoter: '李四',
            submittedAt: '2026-11-30T01:00:00Z',
          }],
          total: 1,
          page: 1,
          pageSize: 10,
          summary: { all: 1, businessConfirmation: 0, quoteReview: 1, approved: 0, returned: 0 },
          columnFilterFields: [],
        },
      })
    }
    if (url.pathname === '/api/production-workspace') {
      return route.fulfill({
        json: {
          records: [{
            id: 'po-1',
            feishuRecordId: 'recPO1',
            businessId: 'SC202611300123',
            mabangOrder: 'MB-123-88',
            sku: 'PSKU-123',
            businessSku: 'BSKU-123',
            followerSku: 'PSKU-123',
            productionRequirements: `${'加厚电镀包装前置长段说明文字，'.repeat(4)}需要123号工艺核对`,
            followerRequirements: '跟单确认123细节',
            orderType: '大货',
            status: '待提交CAD',
            orderStatus: '未下发',
            supplier: '金饰123厂',
            handler: { unionId: 'u1', name: '跟单甲' },
            salesperson: { unionId: 'u2', name: '业务乙' },
            createdAt: '2026-11-30T01:00:00Z',
            updatedAt: '2026-11-30T01:00:00Z',
            payload: { remark: '备注123' },
          }],
          total: 1,
          page: 1,
          pageSize: 10,
          summary: { all: 1, todo: 0, assign: 0, cad_submit: 1, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, inbound: 0, returned: 0, void: 0 },
          categories: { bulk: 1, sample_order: 0, bead: 0, manual: 0, system: 1 },
          permissions: { canSeeSupplier: true, canUseSameOwnerFields: false, createManual: true, actions: [], editSalesFields: false, editFollowerFields: false },
          columnFilterFields: [],
        },
      })
    }
    if (url.pathname === '/api/production-orders/handlers') return route.fulfill({ json: { users: [] } })
    if (url.pathname === '/api/production-workspace/quoters') return route.fulfill({ json: { users: [] } })
    if (url.pathname === '/api/production-workspace/suppliers') return route.fulfill({ json: { suppliers: [] } })
    if (url.pathname === '/api/production-workspace/personal-views') return route.fulfill({ json: { views: [], maxViews: 20 } })
    if (url.pathname === '/api/production-workspace/public-columns') return route.fulfill({ json: { preference: null } })
    if (url.pathname === '/api/labor-fee-confirmations') {
      return route.fulfill({
        json: {
          records: [{
            id: 'l-1',
            feishuRecordId: 'recL1',
            businessId: 'GF202611300123',
            sku: 'LSKU-123',
            material: '14K',
            style: '项链',
            relatedQuoteId: 'recQ1',
            relatedQuoteBusinessId: 'BJ202611300123',
            legacyLaborId: 'LGF-123',
            supplierName: '供应商123',
            supplierNotes: '备注包含123说明',
            productionRequirements: '工费生产要求123',
            orderType: '大货',
            laborType: '原始工费',
            laborStatus: '报价处理',
            contractStatus: '未下发',
            salesperson: { unionId: 'u2', name: '业务乙' },
            quoter: { unionId: 'u3', name: '报价丙' },
            finalAmount: 12.5,
            purchaseCost: 20,
            plateFee: 100,
            finalPlateFee: 80,
            createdAt: '2026-11-30T01:00:00Z',
            updatedAt: '2026-11-30T01:00:00Z',
          }],
          total: 1,
          page: 1,
          pageSize: 10,
          summary: { total: 1, byStatus: { 报价处理: 1 }, byCategory: { bulk: 1, sample: 0, legacy: 0 } },
          columnFilterFields: [],
        },
      })
    }
    if (url.pathname === '/api/supplier-contracts') {
      return route.fulfill({
        json: {
          records: [{
            id: 'c-1',
            feishuRecordId: 'recC1',
            businessId: 'HT202611300123',
            sku: 'CSKU-123',
            material: '18K',
            style: '耳环',
            supplierName: '合同工厂123',
            productionRequirements: '合同生产要求123',
            laborType: '原始工费',
            quantity: '10',
            finalPrice: 15,
            finalPlateFee: 90,
            contractStatus: '未下发',
            quoter: { unionId: 'u3', name: '报价丙' },
            purchaser: { unionId: 'u4', name: '采购丁' },
            ownerConfirmedAt: '2026-11-30T01:00:00Z',
            updatedAt: '2026-11-30T01:00:00Z',
          }],
          canIssueContracts: true,
          canViewUnassignedPurchaser: true,
          total: 1,
          page: 1,
          pageSize: 10,
          summary: { total: 1, byStatus: { 未下发: 1 }, byCategory: { changed: 0, unassignedPurchaser: 0, voided: 0 } },
          columnFilterFields: [],
        },
      })
    }
    if (url.pathname === '/api/data/tables') {
      return route.fulfill({
        json: {
          tables: [
            { category: '珍珠费表', total: 1, pending: 0, idField: '珍珠费ID', permissions: { canRead: true, canEdit: true, canManage: true } },
            { category: '链条表', total: 12, pending: 0, idField: '链条ID', permissions: { canRead: true, canEdit: true, canManage: true } },
          ],
        },
      })
    }
    if (url.pathname.endsWith('/views')) return route.fulfill({ json: { views: [] } })
    if (url.pathname.endsWith('/records')) {
      return route.fulfill({
        json: {
          category: '珍珠费表',
          idField: '珍珠费ID',
          columns: ['珍珠费ID', '商品名', '单价'],
          filterFields: [
            { label: '珍珠费ID', type: 'text', options: [] },
            { label: '商品名', type: 'text', options: [] },
            { label: '单价', type: 'number', options: [] },
          ],
          records: [{
            id: 'ref-1',
            businessId: 'ZZF-0123',
            syncStatus: 'synced',
            images: [],
            values: { 珍珠费ID: 'ZZF-0123', 商品名: '淡水珍珠123号', 单价: '123' },
          }],
          page: 1,
          pageSize: 200,
          total: 1,
          hasMore: false,
        },
      })
    }
    return route.fulfill({ json: {} })
  })
}

async function assertToolbarLayout(page: Page) {
  const toolbar = page.locator('[data-workspace-condition-toolbar]').first()
  await expect(toolbar).toBeVisible()
  const scopeSelect = toolbar.getByLabel('搜索范围')
  const searchInput = toolbar.getByLabel('搜索', { exact: true })
  await expect(scopeSelect).toBeVisible()
  await expect(searchInput).toBeVisible()
  const [selectBox, inputBox, toolbarBox] = await Promise.all([
    scopeSelect.boundingBox(),
    searchInput.boundingBox(),
    toolbar.boundingBox(),
  ])
  expect(selectBox).not.toBeNull()
  expect(inputBox).not.toBeNull()
  expect(toolbarBox).not.toBeNull()
  expect(selectBox!.x + selectBox!.width).toBeLessThanOrEqual(inputBox!.x + 1)
  expect(inputBox!.width).toBeGreaterThanOrEqual(80)
  expect(toolbarBox!.height).toBeLessThanOrEqual(60)
  await scopeSelect.press('ArrowDown')
  const menu = page.getByRole('listbox', { name: '搜索范围' })
  await expect(menu.getByRole('option', { selected: true })).toHaveText('全部')
  await expect.poll(async () => {
    const menuBox = await menu.boundingBox()
    const triggerBox = await scopeSelect.boundingBox()
    if (!menuBox || !triggerBox) return false
    const anchored = menuBox.y >= triggerBox.y + triggerBox.height || menuBox.y + menuBox.height <= triggerBox.y
    return anchored && menuBox.y >= 0 && menuBox.y + menuBox.height <= page.viewportSize()!.height
  }).toBe(true)
  await scopeSelect.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(scopeSelect).toBeFocused()
}

async function chooseSearchScope(page: Page, label: string) {
  const scope = page.getByRole('combobox', { name: '搜索范围' })
  await scope.click()
  await page.getByRole('listbox', { name: '搜索范围' }).getByRole('option', { name: label, exact: true }).click()
  await expect(scope).toHaveText(label)
  await expect(page.getByLabel('搜索', { exact: true })).toBeFocused()
}

test('mobile search scope stays on screen and applies to the list at 320 pixels', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 680 })
  const capturedUrls: string[] = []
  await mockCommonApi(page, capturedUrls)
  for (const workspace of [
    { path: '/quotes', input: '搜索报价工作台', endpoint: '/api/quotes?' },
    { path: '/labor-fee', input: '搜索工费审核', endpoint: '/api/labor-fee-confirmations?' },
    { path: '/supplier-contracts', input: '搜索合同下单', endpoint: '/api/supplier-contracts?' },
  ]) {
    await page.goto(workspace.path)
    const search = page.getByRole('searchbox', { name: workspace.input })
    await search.fill('123')
    await search.press('Enter')
    const trigger = page.getByRole('combobox', { name: '搜索范围' })
    await trigger.click()
    const menu = page.getByRole('listbox', { name: '搜索范围' })
    await expect(menu).toBeInViewport({ ratio: 1 })
    if (workspace.path === '/quotes') await page.screenshot({ path: testInfo.outputPath('search-scope-320.png'), animations: 'disabled' })
    await menu.getByRole('option', { name: 'SKU', exact: true }).click()
    await expect(trigger).toHaveText('SKU')
    await expect.poll(() => capturedUrls.some((url) => url.includes(workspace.endpoint) && url.includes('searchScope=sku') && url.includes('123'))).toBe(true)
  }
})

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 900, height: 900 },
  { width: 900, height: 560 },
]) {
  test(`all 5 workbenches highlight original fields, support searchScope, and keep toolbar layout at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const capturedUrls: string[] = []
    await mockCommonApi(page, capturedUrls)

    // 1. 珠宝报价
    await page.goto('/quotes')
    await expect(page.getByText('SKU-123-A')).toBeVisible({ timeout: 15_000 })
    await assertToolbarLayout(page)
    await page.getByLabel('搜索', { exact: true }).fill('123')
    await page.getByLabel('搜索', { exact: true }).press('Enter')
    const quoteMarks = page.locator('mark[data-search-highlight]')
    await expect(quoteMarks.first()).toBeVisible()
    // Long description snippet should bring 123 into view with ellipsis prefix
    await expect(page.locator('td').filter({ hasText: '…' }).locator('mark[data-search-highlight]')).toHaveText('123')
    const allCount = await quoteMarks.count()
    expect(allCount).toBeGreaterThanOrEqual(3)
    const quoteScope = page.getByRole('combobox', { name: '搜索范围' })
    await quoteScope.press('ArrowDown')
    await quoteScope.press('ArrowDown')
    await quoteScope.press('Enter')
    await expect(quoteScope).toHaveText('SKU')
    await expect.poll(() => capturedUrls.some((u) => u.includes('/api/quotes?') && u.includes('searchScope=sku'))).toBe(true)
    await expect(quoteMarks).toHaveCount(1)
    if (viewport.width === 1440) {
      await chooseSearchScope(page, '全部')
      await page.screenshot({ path: path.resolve('.tmp/search-quotes-1440.png') })
    }

    // 2. 生产数据
    await page.goto('/production-orders')
    await expect(page.getByText('MB-123-88')).toBeVisible()
    await assertToolbarLayout(page)
    await page.getByLabel('搜索', { exact: true }).fill('123')
    await page.getByLabel('搜索', { exact: true }).press('Enter')
    await expect(page.locator('mark[data-search-highlight]').first()).toBeVisible()
    await chooseSearchScope(page, '单号/编号')
    await expect.poll(() => capturedUrls.some((u) => u.includes('/api/production-workspace?') && u.includes('searchScope=id'))).toBe(true)

    // 3. 工费审核
    await page.goto('/labor-fee')
    await expect(page.getByText('LSKU-123')).toBeVisible()
    await assertToolbarLayout(page)
    await page.getByLabel('搜索', { exact: true }).fill('123')
    await page.getByLabel('搜索', { exact: true }).press('Enter')
    await expect(page.locator('mark[data-search-highlight]').first()).toBeVisible()
    await chooseSearchScope(page, 'SKU')
    await expect.poll(() => capturedUrls.some((url) => url.includes('/api/labor-fee-confirmations?') && url.includes('searchScope=sku'))).toBe(true)

    // 4. 合同下单
    await page.goto('/supplier-contracts')
    await expect(page.getByText('CSKU-123')).toBeVisible()
    await assertToolbarLayout(page)
    await page.getByLabel('搜索', { exact: true }).fill('123')
    await page.getByLabel('搜索', { exact: true }).press('Enter')
    await expect(page.locator('mark[data-search-highlight]').first()).toBeVisible()
    await chooseSearchScope(page, 'SKU')
    await expect.poll(() => capturedUrls.some((url) => url.includes('/api/supplier-contracts?') && url.includes('searchScope=sku'))).toBe(true)

    // 5. 数据管理 + palette parity check
    await page.goto('/data')
    await expect(page.getByText('淡水珍珠123号')).toBeVisible()
    await assertToolbarLayout(page)
    const palette = await page.evaluate(() => {
      const root = document.querySelector('.app-shell-root') ?? document.documentElement
      const style = getComputedStyle(root)
      return {
        brand: style.getPropertyValue('--color-brand').trim(),
        brandSurface: style.getPropertyValue('--color-brand-surface').trim(),
        border: style.getPropertyValue('--color-border').trim(),
      }
    })
    expect(palette).toEqual({
      brand: '#1d6b58',
      brandSurface: '#eef4f0',
      border: '#e0e1d9',
    })
    await page.getByLabel('搜索', { exact: true }).fill('123')
    await expect(page.locator('mark[data-search-highlight]').first()).toBeVisible()
    await chooseSearchScope(page, '商品名')
    await expect.poll(() => capturedUrls.some((u) => u.includes('/records?') && u.includes('searchScope=%E5%95%86%E5%93%81%E5%90%8D'))).toBe(true)
    await expect(page.locator('mark[data-search-highlight]')).toHaveCount(1)
    if (viewport.width === 1440) {
      await chooseSearchScope(page, '全部')
      await page.screenshot({ path: path.resolve('.tmp/search-data-1440.png') })
    }
    if (viewport.width === 900 && viewport.height === 560) {
      await page.screenshot({ path: path.resolve('.tmp/search-data-900x560.png') })
    }
  })
}
