import { expectWorkspaceCondition, openWorkspaceFieldFilter, openWorkspaceFilterSortPanel } from './workspace-condition-assertions'
import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { expectMaterialStyleCell, expectWorkspaceIdentityColumnsFrozen } from './workspaceFreeze'

const adminPayload = {
  user: {
    unionId: 'e2e-admin-union',
    name: '测试管理员',
    enName: null,
    email: 'admin@example.com',
    avatarUrl: null,
    roles: [{ code: 'super_admin', name: '超级管理员' }],
  },
}

const emptyDataWorkspaceViewState = {
  search: '',
  columnFilters: [] as string[],
  sortField: '',
  sortDirection: 'asc' as const,
  groupField: '',
  syncStatus: '',
  hiddenColumns: [] as string[],
  columnOrder: [] as string[],
  duplicateKeyFields: [] as string[],
}

async function mockDataWorkspaceViews(page: Page) {
  type View = {
    id: string
    name: string
    kind: 'table' | 'kanban'
    state: typeof emptyDataWorkspaceViewState
  }
  const viewsByCategory = new Map<string, View[]>()
  await page.route(/\/api\/data\/tables\/[^/]+\/views(?:\/[^/]+)?(?:\?.*)?$/, async (route) => {
    const url = new URL(route.request().url())
    const parts = url.pathname.split('/').filter(Boolean)
    const category = decodeURIComponent(parts[3] ?? '')
    const method = route.request().method()
    const views = viewsByCategory.get(category) ?? []
    const viewId = parts[5]
    if (method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ views }) })
      return
    }
    if (method === 'POST' && viewId === 'import') {
      const body = route.request().postDataJSON() as { views?: Array<{ id?: string; name: string; kind?: 'table' | 'kanban'; state?: Partial<View['state']> }> }
      const imported = (body.views ?? []).map((item) => ({
        id: item.id ?? crypto.randomUUID(),
        name: item.name,
        kind: item.kind === 'kanban' ? 'kanban' as const : 'table' as const,
        state: { ...emptyDataWorkspaceViewState, ...item.state },
      }))
      viewsByCategory.set(category, imported)
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ views: imported }) })
      return
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON() as { name: string; kind?: 'table' | 'kanban'; state?: Partial<View['state']> }
      const view: View = {
        id: crypto.randomUUID(),
        name: body.name,
        kind: body.kind === 'kanban' ? 'kanban' : 'table',
        state: { ...emptyDataWorkspaceViewState, ...body.state },
      }
      viewsByCategory.set(category, [...views, view])
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ view }) })
      return
    }
    if (method === 'PATCH' && viewId) {
      const body = route.request().postDataJSON() as { name?: string; kind?: 'table' | 'kanban'; state?: Partial<View['state']> }
      const next = views.map((item) => item.id === viewId ? {
        ...item,
        name: body.name ?? item.name,
        kind: body.kind ?? item.kind,
        state: body.state ? { ...item.state, ...body.state } : item.state,
      } : item)
      viewsByCategory.set(category, next)
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ view: next.find((item) => item.id === viewId) ?? null }) })
      return
    }
    if (method === 'DELETE' && viewId) {
      viewsByCategory.set(category, views.filter((item) => item.id !== viewId))
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
      return
    }
    await route.fallback()
  })
}

async function expectBatchBarSitsOnTable(page: Page, label: string) {
  const bar = page.getByLabel(label)
  await expect(bar).toBeVisible()
  const wrapper = page.locator('[data-workspace-batch-bar]')
  await expect(wrapper).toHaveCSS('border-bottom-width', '0px')
  const table = page.locator('table').first()
  const tableTop = page.locator('[data-workspace-table-top-scroll]')
  await expect(table).toBeVisible()
  const barBox = await bar.boundingBox()
  const tableBox = await tableTop.boundingBox()
  expect(barBox).toBeTruthy()
  expect(tableBox).toBeTruthy()
  const gap = tableBox!.y - (barBox!.y + barBox!.height)
  expect(gap).toBeGreaterThanOrEqual(4)
  expect(gap).toBeLessThan(16)
}

test('shows 尚达 PCM brand in the list header and document title', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-sales-union',
          name: '测试业务员',
          enName: null,
          email: 'sales@example.com',
          avatarUrl: null,
          roles: [{ code: 'sales', name: '业务员' }],
        },
      }),
    })
  })
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }),
  }))

  await page.goto('/quotes')

  await expect(page).toHaveTitle('尚达 PCM | 报价管理')
  await expect(page.getByText('尚达 PCM', { exact: true })).toBeVisible()
  await expect(page.getByText('产品与成本协同', { exact: true })).toBeVisible()
})

test('shows the labor confirmation workspace for a permitted role', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-quoter-union',
          name: '测试报价员',
          enName: null,
          email: 'quoter@example.com',
          avatarUrl: null,
          roles: [{ code: 'quoter', name: '报价员' }],
        },
      }),
    })
  })
  await page.route('**/api/labor-fee-confirmations?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ records: [], summary: { total: 0, byStatus: {} } }),
  }))

  await page.goto('/labor-fee')

  await expect(page).toHaveURL(/\/labor-fee$/)
  await expect(page).toHaveTitle('尚达 PCM | 工费管理')
  await expect(page.getByRole('heading', { name: '工费审核工作台暂未开放' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /全部工费/ })).toBeVisible()
  const statusBar = page.getByRole('region', { name: '工费审核工作台分类筛选' })
  await expect(statusBar.getByText('流程状态', { exact: true })).toBeVisible()
  for (const name of ['工费核算中', '工费终审中', '工费已通过', '已退回核算', '已退回跟单']) {
    await expect(statusBar.getByRole('button', { name: new RegExp(`^${name}\\s*0$`) })).toBeVisible()
  }
  const statusHeader = page.locator('thead [data-workspace-column="laborStatus"]')
  await statusHeader.scrollIntoViewIfNeeded()
  await expect(statusHeader).toBeVisible()
  await expect(statusHeader).toContainText('状态')
  await expect(statusHeader.getByRole('button')).toHaveCount(0)
  await expect(page.getByPlaceholder('搜索记录 ID、SKU、供应商、生产要求、款式或材质；多个关键词用空格分隔')).toBeVisible()
  await expect(page.getByRole('button', { name: '重置筛选' })).toHaveCount(0)
  await expect(page.getByText('当前没有符合条件的工费记录。')).toBeVisible()
})

test('shows the production workspace for an order follower and hides create', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-follower-union',
          name: '测试跟单员',
          enName: null,
          email: 'follower@example.com',
          avatarUrl: null,
          roles: [{ code: 'order_follower', name: '跟单员' }],
        },
      }),
    })
  })
  await page.route('**/api/production-workspace**', async (route) => {
    if (route.request().url().includes('/quoters')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: [] }) })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        view: 'all',
        page: 1,
        pageSize: 10,
        total: 0,
        summary: { all: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 },
        records: [],
      }),
    })
  })

  await page.goto('/quotes')
  await expect(page).toHaveURL(/\/production-orders$/)
  await expect(page).toHaveTitle('尚达 PCM | 生产管理')
  await expect(page.getByRole('region', { name: '生产状态筛选' }).getByText('流程状态', { exact: true })).toBeVisible()
  const statusHeader = page.locator('thead [data-workspace-column="status"]')
  await expect(statusHeader).toBeVisible()
  await expect(statusHeader).toContainText('状态')
  await expect(statusHeader.getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /全部/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /跟单提交CAD图/ }).filter({ has: page.locator('strong') })).toBeVisible()
  await expect(page.getByRole('button', { name: '新建生产单' })).toHaveCount(0)
  await expect(page.getByLabel('生产单操作')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '跟单提交CAD', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '跟单确认供应商', exact: true })).toHaveCount(0)
  await expect(page.getByText('当前没有符合条件的生产单。')).toBeVisible()
})

test('shows manual local production creation to a gray-enabled salesperson', async ({ page }, testInfo) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ user: {
      unionId: 'e2e-sales-union',
      name: '测试业务员',
      enName: null,
      email: 'sales@example.com',
      avatarUrl: null,
      grayEnabled: true,
      roles: [{ code: 'sales', name: '业务员' }],
    } }),
  }))
  await page.route('**/api/production-workspace**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      view: 'all',
      page: 1,
      pageSize: 10,
      total: 0,
      permissions: { createManual: true, editSalesFields: true, editFollowerFields: false, actions: [] },
      summary: { all: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 },
      records: [],
    }),
  }))

  await page.goto('/production-orders')

  await expect(page.getByRole('button', { name: '新建生产单' })).toBeVisible()
  await page.getByRole('button', { name: '新建生产单' }).click()
  await expect(page.getByText('跳过报价直接下单。后续可由报价员在工费审核工作台关联报价。', { exact: true })).toHaveCount(0)
  await expect(page.getByText('创建后由业务员在生产数据工作台选择跟单员并提交。', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('跟单员', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '提交生产单', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '批量', exact: true })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '第1行 业务SKU', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加', exact: true })).toBeVisible()
  await expect(page.getByLabel('第1行添加产品图', { exact: true })).toBeAttached()
  await expect(page.getByLabel('第1行添加LOGO图', { exact: true })).toBeAttached()
  await expect(page.getByLabel('第1行添加DXF', { exact: true })).toBeAttached()
  await page.getByRole('textbox', { name: '第1行 业务SKU', exact: true }).fill('DRAFT-KEEP')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await expect(page.getByRole('textbox', { name: '第2行 业务SKU', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '删除第2行', exact: true }).click()
  await expect(page.getByRole('button', { name: '导入 Excel 填充表格', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '下载模板', exact: true })).toHaveCount(0)
  await expect(page.locator('input[type="file"][accept=".xlsx"]')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '第1行 业务SKU', exact: true })).toHaveValue('DRAFT-KEEP')
  await page.screenshot({ path: testInfo.outputPath('production-unified-create.png'), fullPage: true })
  await expect(page.getByRole('button', { name: '提交生产单', exact: true })).toBeVisible()
})

test('follower production detail shows a CAD upload control in the current task', async ({ page }) => {
  const record = {
    id: 'po-cad-1',
    feishuRecordId: 'recCad1',
    sku: 'GSR-CAD-1',
    image: null,
    productionRequirements: '跟单交 CAD',
    createMethod: 'quote_system',
    createMethodLabel: '报价系统',
    orderType: '样品',
    status: '待提交CAD',
    cadResult: null,
    sampleResult: null,
    shipped: null,
    voided: false,
    complete: false,
    handler: { unionId: 'e2e-follower-union', name: '测试跟单员' },
    salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
    createdAt: '2026-10-09T08:00:00.000Z',
  }
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-follower-union',
          name: '测试跟单员',
          enName: null,
          email: 'follower@example.com',
          avatarUrl: null,
          roles: [{ code: 'order_follower', name: '跟单员' }],
        },
      }),
    })
  })
  const detail = {
    ...record,
    actions: ['submit_cad'],
    canEditFollowerFields: false,
    cadConfirmedAt: null,
    sampleConfirmedAt: null,
    sampleReturnedAt: null,
    remakeResult: null,
    voidStatus: null,
    urgency: '正常交期',
    remark: null,
    quoteDetails: null,
    syncStatus: 'synced',
    payload: {},
    cadImages: [],
    sampleImages: [],
  }
  let savedCadFileName = ''
  let submittedAction: unknown = null
  await page.route(/\/api\/production-workspace/, async (route) => {
    const url = route.request().url()
    if (url.includes('/comments')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
    }
    if (url.endsWith('/actions')) {
      submittedAction = route.request().postDataJSON()
      detail.status = '待确认CAD'
      detail.actions = []
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: detail.id }) })
    }
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataBuffer()?.toString('latin1') ?? ''
      savedCadFileName = body.includes('pasted-cad.png') ? 'pasted-cad.png' : ''
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (url.includes('/po-cad-1')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        view: 'all',
        page: 1,
        pageSize: 10,
        total: 1,
        summary: { all: 1, cad_submit: 1, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 },
        records: [record],
      }),
    })
  })
  await page.goto('/production-orders/po-cad-1')
  await expect(page.getByRole('main', { name: '生产流程工作区' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '当前步骤' })).toBeVisible()
  await expect(page.getByText('暂无图片或视频', { exact: true })).toBeVisible()
  await expect(page.getByLabel('上传CAD图')).toBeVisible()
  await expect(page.getByText('点击选择或粘贴')).toBeVisible()
  await expect(page.getByLabel('当前步骤操作').getByRole('button', { name: '提交' })).toBeDisabled()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'pasted-cad.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }))
  })
  await expect(page.getByRole('button', { name: '查看待上传 pasted-cad.png' })).toBeVisible()
  await expect(page.getByLabel('当前步骤操作').getByRole('button', { name: '提交' })).toBeEnabled()
  await page.getByLabel('当前步骤操作').getByRole('button', { name: '提交' }).click()
  await expect.poll(() => savedCadFileName).toBe('pasted-cad.png')
  await expect.poll(() => submittedAction).toEqual({ action: 'submit_cad' })
  await expect(page.getByRole('heading', { name: '等待业务员处理' })).toBeVisible()
})

test('sample media step is mobile-only and submits with a photo when video is omitted', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () => localStorage.getItem('e2e-user-agent') || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    })
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      get: () => localStorage.getItem('e2e-platform') || 'MacIntel',
    })
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      get: () => Number(localStorage.getItem('e2e-touch-points') || '5'),
    })
  })
  let captureUser = { ...adminPayload.user, unionId: 'e2e-follower-union', name: '测试跟单员', roles: [{ code: 'order_follower', name: '跟单员' }] }
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ user: captureUser }),
  }))
  const detail = {
    id: 'po-sample-media-1',
    feishuRecordId: 'recSampleMedia1',
    sku: 'SAMPLE-MEDIA-1',
    image: null,
    productionRequirements: '样品图必须现场拍摄',
    createMethod: 'quote_system',
    createMethodLabel: '报价系统',
    orderType: '样品',
    status: '待提交样品图',
    cadResult: '可生产',
    sampleResult: null,
    shipped: null,
    voided: false,
    complete: false,
    handler: { unionId: 'e2e-follower-union', name: '测试跟单员' },
    salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
    createdAt: '2026-10-09T08:00:00.000Z',
    actions: ['submit_sample_photos'],
    canEditSalesFields: false,
    canEditFollowerFields: true,
    cadConfirmedAt: null,
    sampleConfirmedAt: null,
    sampleReturnedAt: '2026-10-13T08:00:00.000Z',
    remakeResult: null,
    voidStatus: null,
    urgency: null,
    remark: null,
    quoteDetails: null,
    syncStatus: 'synced',
    payload: {},
    cadImages: [],
    sampleImages: [],
  }
  let submitted: { body: unknown; mobileMarker: string | undefined } | null = null
  await page.route(/\/api\/production-workspace/, async (route) => {
    const url = route.request().url()
    const pathname = new URL(url).pathname
    if (url.includes('/comments')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
    if (url.endsWith('/actions')) {
      submitted = {
        body: route.request().postDataJSON(),
        mobileMarker: route.request().headers()['x-aibj-mobile-production'],
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (pathname.endsWith('/po-sample-media-1') && route.request().method() === 'PATCH') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (pathname.endsWith('/po-sample-media-1')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ view: 'all', page: 1, pageSize: 10, total: 0, summary: { all: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 }, records: [] }) })
  })
  await page.goto('/production-orders/po-sample-media-1')
  await expect(page.getByRole('heading', { name: '当前步骤' })).toBeVisible({ timeout: 15000 })
  await expect(page.getByRole('button', { name: '提交', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '拍照打开相机' })).toBeVisible()
  await expect(page.getByRole('button', { name: '拍视频打开摄像机' })).toBeVisible()
  await expect(page.getByRole('button', { name: '从相册选择照片或视频' })).toBeVisible()
  await expect(page.getByRole('button', { name: /显示生产资料|收起生产资料/ })).toHaveCount(0)
  await expect(page.getByRole('main', { name: '生产流程工作区' }).getByRole('heading', { name: '产品信息' })).toBeHidden()
  await page.getByText('查看生产资料', { exact: true }).click()
  await expect(page.getByRole('main', { name: '生产流程工作区' }).getByRole('heading', { name: '产品信息' })).toBeVisible()
  await page.getByText('查看生产资料', { exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const width of [390, 375, 430]) {
    await page.setViewportSize({ width, height: 667 })
    for (const name of ['拍照打开相机', '拍视频打开摄像机', '从相册选择照片或视频', '提交']) {
      const control = page.getByRole('button', { name })
      await control.scrollIntoViewIfNeeded()
      await expect(control).toBeInViewport({ ratio: 1 })
      expect(await control.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        return hit === element || element.contains(hit)
      })).toBe(true)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `outputs/audit-sample-${width}.png`, fullPage: true })
  }
  await expect(page.getByLabel('拍摄样品照片')).toHaveAttribute('capture', 'environment')
  await expect(page.getByLabel('拍摄样品视频')).toHaveAttribute('capture', 'environment')
  captureUser = adminPayload.user
  await page.reload()
  await expect(page.getByRole('button', { name: '身份切换', exact: true })).toBeVisible()
  for (const width of [375, 390, 430]) {
    await page.setViewportSize({ width, height: 667 })
    for (const name of ['拍照打开相机', '拍视频打开摄像机', '从相册选择照片或视频', '提交']) {
      const control = page.getByRole('button', { name })
      await control.scrollIntoViewIfNeeded()
      await expect(control).toBeInViewport({ ratio: 1 })
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `outputs/audit-sample-admin-${width}.png`, fullPage: true })
  }
  await page.getByRole('button', { name: '身份切换', exact: true }).click()
  await expect(page.locator('[data-floating-window]')).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  for (const name of ['拍照打开相机', '拍视频打开摄像机', '从相册选择照片或视频']) {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name }).click()
    await (await chooser).setFiles([])
  }
  await page.getByLabel('拍摄样品照片').setInputFiles({ name: 'sample.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('photo') })
  await expect(page.getByRole('button', { name: '提交', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '提交', exact: true }).click()
  await expect.poll(() => submitted).toEqual({ body: { action: 'submit_sample_photos' }, mobileMarker: '1' })
})

test('follower confirm supplier requires choosing whether labor confirmation is needed', async ({ page }) => {
  const record = {
    id: 'po-supplier-1',
    feishuRecordId: 'recSupplier1',
    sku: 'GSR-SUP-1',
    image: null,
    productionRequirements: '确认供应商',
    createMethod: 'quote_system',
    createMethodLabel: '报价系统',
    orderType: '大货',
    status: '待确认供应商',
    cadResult: '可生产',
    sampleResult: null,
    shipped: null,
    voided: false,
    complete: false,
    handler: { unionId: 'e2e-follower-union', name: '测试跟单员' },
    salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
    createdAt: '2026-10-12T08:00:00.000Z',
  }
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-follower-union',
          name: '测试跟单员',
          enName: null,
          email: 'follower@example.com',
          avatarUrl: null,
          roles: [{ code: 'order_follower', name: '跟单员' }],
        },
      }),
    })
  })
  const detail = {
    ...record,
    actions: ['confirm_supplier'],
    cadConfirmedAt: '2026-10-12T09:00:00.000Z',
    sampleConfirmedAt: null,
    sampleReturnedAt: null,
    remakeResult: null,
    voidStatus: null,
    urgency: '正常交期',
    remark: null,
    quoteDetails: null,
    syncStatus: 'synced',
    payload: { followerSku: 'FOLLOWER-SUP-1', followerRequirements: '跟单确认供应商' },
    finalConfirmationImages: [{ fileToken: 'supplier-final', name: '最终确认.png', contentType: 'image/png', url: '/supplier-final.png' }],
    cadImages: [],
    sampleImages: [],
  }
  let posted: Record<string, unknown> | null = null
  await page.route(/\/api\/production-workspace/, async (route) => {
    const url = route.request().url()
    if (url.includes('/quoters')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ users: [{ unionId: 'on_quoter', name: '测试报价员', avatarUrl: null }] }),
      })
    }
    if (url.includes('/suppliers')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          suppliers: [
            { name: '其他供应商', purchaserUnionId: 'on_other_purchaser', purchaserName: '其他采购员', purchaserAvatarUrl: null },
            { name: '测试供应商', purchaserUnionId: 'on_purchaser', purchaserName: '测试采购员', purchaserAvatarUrl: null },
          ],
        }),
      })
    }
    if (url.includes('/comments')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
    }
    if (url.includes('/po-supplier-1/actions') && route.request().method() === 'POST') {
      posted = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (url.includes('/po-supplier-1')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        view: 'all',
        page: 1,
        pageSize: 10,
        total: 1,
        summary: { all: 1, cad_submit: 0, cad: 0, supplier: 1, sample: 0, follow: 0, done: 0, void: 0 },
        records: [record],
      }),
    })
  })
  await page.goto('/production-orders/po-supplier-1')
  const form = page.getByRole('region', { name: '确认供应商', exact: true })
  const laborFlow = form.getByRole('radiogroup', { name: '需要工费审核' })
  const reviewCard = laborFlow.getByRole('radio', { name: '是', exact: true })
  const directCard = laborFlow.getByRole('radio', { name: '否', exact: true })
  await expect(laborFlow.getByRole('radio')).toHaveCount(2)
  await expect(laborFlow).toBeVisible()
  await expect(reviewCard).not.toBeChecked()
  await expect(directCard).not.toBeChecked()
  await expect(form.getByText('请选择后续处理方式', { exact: true })).toHaveCount(0)
  await expect(form.getByText('工费审核通过后进入合同下单', { exact: true })).toBeVisible()
  await expect(form.getByText('跳过本次工费审核，直接进入合同下单', { exact: true })).toBeVisible()
  await expect(form.getByText('仅 K 金或供应商名称包含「易发配件」时，可跳过工费审核。', { exact: true })).toHaveCount(0)
  await expect(laborFlow).not.toHaveAttribute('aria-describedby')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const supplierSearch = form.getByRole('combobox', { name: '供应商' })
  await supplierSearch.fill('测试')
  await expect(form.getByRole('option', { name: '测试供应商', exact: true })).toBeVisible()
  await form.getByRole('option', { name: '测试供应商', exact: true }).click()
  await expect(supplierSearch).toHaveValue('测试供应商')
  await form.getByRole('button', { name: '报价员' }).click()
  await page.getByRole('option', { name: '测试报价员' }).click()
  const confirmAction = page.getByLabel('当前步骤操作').getByRole('button', { name: '确认并继续', exact: true })
  await expect(confirmAction).toBeVisible()
  await expect(confirmAction).toBeDisabled()
  await expect(form.getByRole('button', { name: '确认并继续', exact: true })).toHaveCount(0)
  await form.getByText('工费审核通过后进入合同下单', { exact: true }).click()
  await expect(reviewCard).toBeChecked()
  await expect(directCard).not.toBeChecked()
  await expect(confirmAction).toBeEnabled()
  await expect(form.getByText('下一步：工费审核 → 合同下单', { exact: true })).toHaveCount(0)
  await form.getByText('跳过本次工费审核，直接进入合同下单', { exact: true }).click()
  await expect(directCard).toBeChecked()
  await expect(reviewCard).not.toBeChecked()
  await directCard.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(reviewCard).toBeChecked()
  await page.keyboard.press('ArrowRight')
  await expect(directCard).toBeChecked()
  await expect(form.getByText('下一步：合同下单（跳过工费审核）', { exact: true })).toHaveCount(0)
  await form.screenshot({ path: test.info().outputPath('supplier-labor-cards.png') })
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  const reviewBox = await reviewCard.locator('..').boundingBox()
  const directBox = await directCard.locator('..').boundingBox()
  expect(reviewBox).toBeTruthy()
  expect(directBox).toBeTruthy()
  expect(directBox!.y).toBeGreaterThanOrEqual(reviewBox!.y + reviewBox!.height)
  expect(await form.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await form.screenshot({ path: test.info().outputPath('supplier-labor-cards-mobile.png') })
  await page.setViewportSize(viewport)
  await confirmAction.click()
  await expect.poll(() => posted).toEqual({
    action: 'confirm_supplier',
    supplier: '测试供应商',
    quoterUnionId: 'on_quoter',
    needLaborConfirmation: false,
  })
})

test('sample confirmation offers bulk and remake in a menu and asks quantity and mold confirmation in a dialog', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {
    configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile',
  }))
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-sales-union',
        name: '测试业务员',
        enName: null,
        email: 'sales@example.com',
        avatarUrl: null,
        roles: [{ code: 'sales', name: '业务员' }],
      },
    }),
  }))
  const detail = {
    id: 'po-sample-confirm-1',
    feishuRecordId: 'recSampleConfirm1',
    sku: 'SAMPLE-CONFIRM-1',
    image: null,
    productionRequirements: '确认样品',
    createMethod: 'quote_system',
    createMethodLabel: '报价系统',
    orderType: '样品',
    status: '待确认样品',
    cadResult: '可生产',
    sampleResult: null,
    shipped: null,
    voided: false,
    complete: false,
    handler: { unionId: 'e2e-follower-union', name: '测试跟单员' },
    salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
    createdAt: '2026-10-12T08:00:00.000Z',
    actions: ['confirm_sample'],
    canEditSalesFields: false,
    canEditFollowerFields: false,
    cadConfirmedAt: '2026-10-12T09:00:00.000Z',
    sampleConfirmedAt: null,
    sampleReturnedAt: null,
    remakeResult: null,
    voidStatus: null,
    urgency: '正常交期',
    remark: null,
    quoteDetails: null,
    syncStatus: 'synced',
    payload: {},
    cadImages: [],
    sampleImages: [{ url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', name: '样品照片.gif', fileToken: 'sample-confirm-1' }],
    workflowEvents: [],
  }
  let posted: unknown = null
  await page.route(/\/api\/production-workspace\//, async (route) => {
    const url = route.request().url()
    if (url.includes('/comments')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
    if (url.endsWith('/actions')) {
      posted = route.request().postDataJSON()
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    }
    if (url.endsWith('/po-sample-confirm-1')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ view: 'all', page: 1, pageSize: 10, total: 0, summary: { all: 0, cad_submit: 0, cad: 0, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 }, records: [] }) })
  })

  await page.goto('/production-orders/po-sample-confirm-1')
  const actions = page.getByRole('group', { name: '样品确认操作' })
  await expect(actions).toBeVisible()
  await expect(actions.getByRole('button', { name: '入库发货', exact: true })).toBeVisible()
  await expect(actions.getByRole('button', { name: '确认做大货', exact: true })).toHaveCount(0)
  await actions.getByRole('button', { name: '样品确认其他操作' }).click()
  const menu = page.getByRole('menu', { name: '样品确认其他操作' })
  await expect(menu.getByRole('menuitem', { name: '确认做大货' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '重新做' })).toBeVisible()
  await menu.getByRole('menuitem', { name: '确认做大货' }).click()
  const dialog = page.getByRole('dialog', { name: '确认做大货' })
  const quantity = dialog.getByLabel('转大货数量')
  const confirm = dialog.getByRole('button', { name: '确认做大货', exact: true })
  await expect(confirm).toBeDisabled()
  await quantity.fill('2.5')
  await expect(confirm).toBeDisabled()
  await quantity.fill('20')
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('radio', { name: '不需要', exact: true }).click()
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect.poll(() => posted).toEqual({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: 20, needsMold: false })
})

test('opens a production order detail page with inline production details visible', async ({ page }, testInfo) => {
  const sourceListParams = new URLSearchParams({ page: '2', pageSize: '50', query: 'DRAWER', status: 'all', category: 'sample_order', sortField: 'createdAt', sortDirection: 'desc' })
  const record = {
    id: 'po-drawer-1',
    feishuRecordId: 'recDrawer1',
    sku: 'GSR-DRAWER-1',
    image: null,
    productionRequirements: '抽屉生产要求',
    createMethod: 'quote_system',
    createMethodLabel: '报价系统',
    orderType: '样品',
    status: '待确认CAD',
    cadResult: null,
    sampleResult: null,
    shipped: null,
    voided: false,
    complete: false,
    handler: { unionId: 'e2e-follower-union', name: '测试跟单员' },
    salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
    createdAt: '2026-10-09T08:00:00.000Z',
  }
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-admin-union',
          name: '测试管理员',
          enName: null,
          email: 'admin@example.com',
          avatarUrl: null,
          roles: [{ code: 'super_admin', name: '超级管理员' }],
        },
      }),
    })
  })
  await page.route('**/api/production-workspace/quoters', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ users: [] }),
  }))
  await page.route('**/api/users/e2e-sales-union/avatar', async (route) => route.fulfill({
    status: 200,
    contentType: 'image/gif',
    body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
  }))
  const detail = {
    ...record,
    actions: ['confirm_cad', 'void', 'submit_cad', 'confirm_supplier'],
    canSeeSupplier: true,
    canEditSalesFields: true,
    cadConfirmedAt: null,
    sampleConfirmedAt: null,
    sampleReturnedAt: null,
    remakeResult: null,
    voidStatus: null,
    urgency: '正常交期',
    remark: '生产单创建备注',
    quoteDetails: '银价：16',
    syncStatus: 'synced',
    payload: { supplier: '军盛纯银', followerSku: 'GSR-DRAWER-FOLLOWER-1', followerRequirements: '跟单补充要求' },
    productImages: [{ url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', name: '产品参考.gif', fileToken: 'product-1' }],
    cadImages: [{ url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', name: 'CAD参考.gif', fileToken: 'cad-1' }],
    sampleImages: [
      { url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', name: '样品照片.gif', fileToken: 'sample-1' },
      { url: '/e2e/sample-video.mp4', name: '样品视频.mp4', fileToken: 'sample-2', contentType: 'video/mp4' },
    ],
    workflowEvents: [
      { action: 'production_order.submit_cad', actorUnionId: 'e2e-follower', actorName: '测试跟单员', actorAvatarUrl: null, createdAt: '2026-10-09T09:30:00.000Z' },
      { action: 'production_order.confirm_cad', actorUnionId: 'e2e-sales', actorName: '测试业务员', actorAvatarUrl: null, createdAt: '2026-10-10T09:45:00.000Z' },
    ],
  }
  let saved: unknown = null
  await page.route(/\/api\/production-workspace/, async (route) => {
    const url = route.request().url()
    if (url.includes('/po-drawer-1/comments')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
    }
    if (url.includes('/po-drawer-1')) {
      if (route.request().method() === 'PATCH') {
        saved = true
        detail.sku = 'GSR-DRAWER-1A'
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        view: 'all',
        page: 1,
        pageSize: 10,
        total: 25,
        summary: { all: 1, cad_submit: 0, cad: 1, supplier: 0, sample: 0, follow: 0, done: 0, void: 0 },
        records: [record],
      }),
    })
  })

  await page.goto(`/production-orders?${sourceListParams}`)
  await expect(page.getByText('GSR-DRAWER-1')).toBeVisible()
  await page.getByText('GSR-DRAWER-1').click()
  await expect(page).toHaveURL(/\/production-orders\/po-drawer-1$/)
  await expect(page).toHaveTitle('尚达 PCM | 生产详情')
  await expect(page.getByRole('navigation', { name: '页面导航' })).toContainText('生产数据')
  await expect(page.getByRole('navigation', { name: '页面导航' })).toContainText('详情')
  await expect(page.getByRole('button', { name: /全部/ })).toHaveCount(0)
  const workspace = page.getByRole('main', { name: '生产流程工作区' })
  await expect(workspace).toBeVisible()
  await expect(workspace.getByRole('heading', { name: 'GSR-DRAWER-1' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '当前步骤' })).toBeVisible()
  const progress = page.getByRole('region', { name: '生产流程进度' })
  await expect(progress.locator('time:visible').filter({ hasText: '2026-10-10 17:45:00' })).toBeVisible()
  if (testInfo.project.name === 'desktop') {
    await expect(progress.locator('span.truncate[title="测试业务员"]:visible')).toBeVisible()
    const steps = progress.getByRole('list', { name: '生产流程时间线' }).getByRole('listitem')
    await expect(steps.first().locator('svg.lucide-check')).toHaveCount(1)
    await expect(steps.first().locator('.border-solid')).toHaveCSS('border-left-style', 'solid')
    await expect(steps.first().locator('.border-solid')).toHaveCSS('border-left-color', 'rgb(18, 122, 95)')
    await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step')
    await expect(steps.nth(2).locator('.border-dashed')).toHaveCSS('border-left-style', 'dashed')
    await expect(steps.nth(3).locator('svg.lucide-check')).toHaveCount(0)
  }
  await expect(page.getByText('关键节点', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('评论区')).toBeVisible()
  const stepHeading = page.getByRole('heading', { name: '当前步骤' })
  const stepHeader = stepHeading.locator('xpath=../..')
  const stepActions = page.getByLabel('当前步骤操作')
  const details = page.getByRole('main', { name: '生产流程工作区' }).locator('#production-product-info')
  const businessRequirements = details.getByText('生产要求（业务填写）', { exact: true })
  const followerRequirements = details.getByText('生产要求（跟单填写）', { exact: true })
  const businessSku = details.getByRole('textbox', { name: '业务 SKU' })
  const followerSku = details.getByRole('textbox', { name: '跟单 SKU' })
  await expect(businessRequirements).toBeVisible()
  await expect(followerRequirements).toBeVisible()
  const [businessRequirementsBox, followerRequirementsBox, businessSkuBox, followerSkuBox] = await Promise.all([
    businessRequirements.boundingBox(), followerRequirements.boundingBox(), businessSku.boundingBox(), followerSku.boundingBox(),
  ])
  expect(businessRequirementsBox!.x).toBeLessThan(followerRequirementsBox!.x)
  expect(businessRequirementsBox!.y).toBeCloseTo(followerRequirementsBox!.y, 0)
  expect(businessSkuBox!.x).toBeLessThan(followerSkuBox!.x)
  expect(businessSkuBox!.y).toBeCloseTo(followerSkuBox!.y, 0)
  await expect(businessSku).toHaveValue('GSR-DRAWER-1')
  await expect(followerSku).toHaveValue('GSR-DRAWER-FOLLOWER-1')
  await expect(details.getByRole('textbox', { name: '生产要求（业务填写）', exact: true })).toHaveValue('抽屉生产要求')
  await expect(details.getByRole('textbox', { name: '生产要求（跟单填写）', exact: true })).toHaveValue('跟单补充要求')
  await expect(details.getByText('备注', { exact: true })).toHaveCount(0)
  await expect(details.getByText('生产单创建备注', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('评论区').getByRole('region', { name: '生产单备注', exact: true })).toContainText('生产单创建备注')
  await expect(page.getByLabel('评论区').getByText('暂无评论', { exact: true })).toHaveCount(0)
  await details.getByRole('region', { name: '生产资料对比', exact: true }).scrollIntoViewIfNeeded()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: testInfo.outputPath('production-comparison.png'), fullPage: true })
  await workspace.evaluate((element) => { element.scrollTop = 0 })
  await expect(stepHeading).toBeVisible()
  await expect(stepActions.getByRole('button', { name: '可生产' })).toBeVisible()
  await expect(stepActions.getByRole('button', { name: '保存资料' })).toHaveCount(0)
  await expect(page.locator('[aria-label="当前步骤操作"].production-sticky-actions')).toBeVisible()
  await expect(details.locator('.rounded-panel.border')).toHaveCount(0)
  await expect(details).toBeVisible()
  await expect(page.getByRole('button', { name: /显示生产资料|收起生产资料/ })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('production-details-always-visible.png'), fullPage: true })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(details.getByRole('heading', { name: '产品信息' })).toBeVisible()
  const mediaStrip = details.getByRole('list', { name: '生产附件缩略图列表' })
  await expect(mediaStrip.getByRole('listitem')).toHaveCount(4)
  await expect(details.getByRole('tablist')).toHaveCount(0)
  const thumbnailTops = await mediaStrip.getByRole('listitem').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top))
  expect(new Set(thumbnailTops).size).toBe(1)
  const mediaBottom = await mediaStrip.evaluate((element) => element.getBoundingClientRect().bottom)
  const requirementsTop = await details.getByText('生产要求（业务填写）', { exact: true }).evaluate((element) => element.getBoundingClientRect().top)
  expect(requirementsTop).toBeGreaterThanOrEqual(mediaBottom)
  await details.getByRole('button', { name: '放大查看 CAD参考.gif', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await details.getByRole('button', { name: '播放 样品视频.mp4', exact: true }).click()
  const videoPreview = page.getByRole('dialog', { name: '视频预览 样品视频.mp4' })
  await expect(videoPreview).toBeVisible()
  await expect(videoPreview.locator('video')).toHaveAttribute('src', '/e2e/sample-video.mp4')
  await page.keyboard.press('Escape')
  await expect(videoPreview).toHaveCount(0)
  await expect(details.getByText('订单类型', { exact: true })).toHaveCount(0)
  await expect(details.getByText('创建方式', { exact: true })).toHaveCount(0)
  const productTags = details.getByRole('group', { name: '生产单信息标签', exact: true })
  await expect(productTags.getByLabel('订单类型', { exact: true })).toHaveText('样品')
  await expect(productTags.getByLabel('创建方式', { exact: true })).toHaveText(record.createMethodLabel)
  for (const removedField of ['状态', 'CAD 结果', '样品结果', '样品寄回', '发货']) {
    await expect(details.getByText(removedField, { exact: true })).toHaveCount(0)
  }
  if (testInfo.project.name === 'desktop') {
    const eventActor = progress.locator('span.truncate[title="测试业务员"]:visible').first()
    const eventRow = eventActor.locator('xpath=..')
    await expect(eventRow.locator('time')).toBeVisible()
    const eventAvatar = eventRow.locator('span.grid[title="测试业务员"]')
    await expect(eventAvatar).toBeVisible()
    const [avatarCenter, actorCenter, timeCenter] = await Promise.all([
      eventAvatar.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        return rect.top + rect.height / 2
      }),
      eventActor.evaluate((element) => {
        const rect = element.getBoundingClientRect()
        return rect.top + rect.height / 2
      }),
      eventRow.locator('time').evaluate((element) => {
        const rect = element.getBoundingClientRect()
        return rect.top + rect.height / 2
      }),
    ])
    expect(Math.abs(avatarCenter - actorCenter)).toBeLessThanOrEqual(2)
    expect(Math.abs(actorCenter - timeCenter)).toBeLessThanOrEqual(2)
    const before = await page.evaluate(() => {
      const workspace = document.querySelector<HTMLElement>('[aria-label="生产流程工作区"]')!
      const comments = document.querySelector<HTMLElement>('[aria-label="评论区"]')!
      const progress = document.querySelector<HTMLElement>('[aria-label="生产流程进度"]')!
      return {
        pageOverflows: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1,
        workspaceHeight: workspace.clientHeight,
        workspaceScrollHeight: workspace.scrollHeight,
        progressLeft: progress.getBoundingClientRect().left,
        progressTop: progress.getBoundingClientRect().top,
        progressHeight: progress.clientHeight,
        workspaceLeft: workspace.getBoundingClientRect().left,
        workspaceTop: workspace.getBoundingClientRect().top,
        commentsLeft: comments.getBoundingClientRect().left,
        commentsTop: comments.getBoundingClientRect().top,
        commentsHeight: comments.clientHeight,
      }
    })
    expect(before.pageOverflows).toBe(false)
    expect(before.workspaceScrollHeight).toBeGreaterThan(before.workspaceHeight)
    expect(before.progressLeft).toBeLessThan(before.workspaceLeft)
    expect(before.workspaceLeft).toBeLessThan(before.commentsLeft)
    expect(before.progressHeight).toBe(before.workspaceHeight)
    await page.getByRole('main', { name: '生产流程工作区' }).evaluate((element) => { element.scrollTop = element.scrollHeight })
    await expect(page.locator('#production-current-step')).toHaveText('当前步骤')
    await expect(page.getByLabel('当前步骤操作').getByRole('button', { name: '可生产' })).toBeVisible()
    const commentsTopAfterScroll = await page.getByLabel('评论区').evaluate((element) => element.getBoundingClientRect().top)
    const progressTopAfterScroll = await progress.evaluate((element) => element.getBoundingClientRect().top)
    expect(commentsTopAfterScroll).toBeCloseTo(before.commentsTop, 0)
    expect(progressTopAfterScroll).toBeCloseTo(before.progressTop, 0)
    expect(await page.getByLabel('评论区').evaluate((element) => element.clientHeight)).toBe(before.commentsHeight)
    await page.getByRole('main', { name: '生产流程工作区' }).evaluate((element) => { element.scrollTop = 0 })
    await expect(page.locator('#production-current-step')).toHaveText('当前步骤')
  }
  await expect(details.getByText('军盛纯银')).toBeVisible()
  await expect(details.getByText('创建时间')).toHaveCount(0)
  const detailsBox = await details.boundingBox()
  const stepBox = await workspace.locator('section').first().boundingBox()
  expect(detailsBox).not.toBeNull()
  expect(stepBox).not.toBeNull()
  expect(stepBox!.y).toBeLessThan(detailsBox!.y)
  expect(stepBox!.height).toBeGreaterThan(300)
  await stepHeading.scrollIntoViewIfNeeded()
  if (testInfo.project.name === 'desktop') {
    await expect(page.getByLabel('当前步骤操作')).toBeInViewport()
    await expect(stepHeader).not.toHaveClass(/sticky/)
  }
  await page.screenshot({ path: testInfo.outputPath('production-details-expanded.png'), fullPage: true })
  await expect(details.getByText('报价格明细')).toBeVisible()
  await expect(details.getByText('业务员', { exact: true })).toHaveCount(0)
  await expect(details.getByText('跟单员', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '返回列表' }).click()
  await expect(page).toHaveURL(/\/production-orders\?/)
  await expect(page).toHaveURL(/page=2/)
  await expect(page).toHaveURL(/pageSize=50/)
  await expect(page).toHaveURL(/query=DRAWER/)
  await expect(page).toHaveURL(/category=sample_order/)
  await expect(page.getByText('GSR-DRAWER-1')).toBeVisible()
  await page.getByText('GSR-DRAWER-1').click()
  await expect(details).toBeVisible()
  await details.getByRole('textbox', { name: '跟单 SKU' }).fill('GSR-DRAWER-1A')
  await expect(page.getByLabel('当前步骤操作').getByRole('button', { name: '保存资料' })).toBeVisible()
  await expect(page.getByLabel('当前步骤操作').getByRole('button', { name: '可生产' })).toBeVisible()
  await page.getByLabel('当前步骤操作').getByRole('button', { name: '保存资料' }).click()
  await expect.poll(() => saved).toBe(true)
  detail.status = '待确认样品'
  detail.actions = []
  await page.reload()
  const waitingState = page.getByLabel('生产流程摘要')
  await expect(waitingState).toBeVisible()
  await expect(waitingState.getByRole('heading', { name: '等待业务员处理' })).toBeVisible()
  await expect(waitingState.getByLabel('等待业务员')).toHaveCount(0)
  await expect(waitingState.getByText('当前负责人')).toHaveCount(0)
  await expect(waitingState.getByText('测试业务员')).toHaveCount(0)
  await expect(waitingState.locator('span.grid[title="测试业务员"]')).toHaveCount(0)
  await expect(waitingState.locator('svg')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('production-waiting-empty-state.png'), fullPage: true })
  await expect(details.getByText('业务员', { exact: true })).toHaveCount(0)
  await expect(details.getByText('测试业务员')).toHaveCount(0)
  const assignedPeople = { syncStatus: detail.syncStatus, salesperson: detail.salesperson, handler: detail.handler }
  detail.syncStatus = 'local_only'
  detail.salesperson = null
  detail.handler = null
  await page.reload()
  await expect(details.getByText('业务员', { exact: true })).toHaveCount(0)
  await expect(details.getByText('跟单员', { exact: true })).toHaveCount(0)
  await expect(details.getByText('未分配', { exact: true })).toHaveCount(0)
  await expect(workspace.getByText('仅本地流程', { exact: true })).toHaveCount(0)
  detail.remark = '   '
  await page.reload()
  await expect(page.getByLabel('评论区').getByRole('region', { name: '生产单备注', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('评论区').getByText('暂无评论', { exact: true })).toBeVisible()
  Object.assign(detail, assignedPeople)
  for (const action of ['production_order.create', 'production_order.create_manual']) {
    detail.status = '待指派跟单员'
    detail.workflowEvents = [{
      action, actorUnionId: null, actorName: '仅创建生产单的人员', actorAvatarUrl: null, createdAt: '2026-10-24T08:02:00.000Z',
    }]
    await page.reload()
    await expect(progress).toContainText('业务指派跟单')
    await expect(progress.locator('time')).toHaveCount(0)
    await expect(progress.getByText('仅创建生产单的人员', { exact: true })).toHaveCount(0)
  }
  await page.screenshot({ path: testInfo.outputPath('production-workflow-created-without-cad.png'), fullPage: true })
  if (testInfo.project.name === 'desktop') {
    detail.status = '已完成'
    detail.workflowEvents = [
      ['submit_cad', '2026-10-20T05:53:00.000Z'],
      ['confirm_cad', '2026-10-20T05:54:00.000Z'],
      ['confirm_supplier', '2026-10-20T05:54:30.000Z'],
      ['labor.approve', '2026-10-20T05:54:45.000Z'],
      ['contract.export', '2026-10-20T05:55:00.000Z'],
      ['mark_sample_returned', '2026-10-20T05:55:15.000Z'],
      ['submit_sample_photos', '2026-10-20T05:55:30.000Z'],
      ['confirm_sample', '2026-10-20T05:55:45.000Z'],
    ].map(([action, createdAt]) => ({
      action: `production_order.${action}`,
      actorUnionId: null,
      actorName: '黄彬琳',
      actorAvatarUrl: null,
      createdAt,
    }))
    await page.setViewportSize({ width: 1280, height: 956 })
    await page.reload()
    await expect(progress.getByText('跟单寄回样品', { exact: true })).toHaveCount(0)
    await expect(progress.locator('header')).toContainText('9 / 9')
    await expect(progress.locator('ol > li[aria-current="step"]')).toHaveCount(0)
    await expect(progress.locator('ol > li .bg-brand.text-white')).toHaveCount(9)
    await expect(progress.locator('ol > li svg.lucide-check')).toHaveCount(9)
    await expect(progress.locator('ol > li .border-solid')).toHaveCount(8)
    await expect(progress.locator('ol > li .border-dashed')).toHaveCount(0)
    await expect(progress.getByText('进行中', { exact: true })).toHaveCount(0)
    await expect(progress.getByText('生产准备', { exact: true })).toHaveCount(0)
    await expect(progress.getByText('样品确认', { exact: true })).toHaveCount(0)
    await expect(progress.locator('[role="progressbar"]:visible')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('production-workflow-complete-reference.png'), fullPage: true })
    await expect(page.locator('#production-product-info').getByRole('heading', { name: '产品信息' })).toBeVisible()
    await expect(page.locator('#production-current-step')).toHaveCount(0)
    await expect(page.getByLabel('当前步骤操作')).toHaveCount(0)
    detail.status = '待提交CAD'
    detail.workflowEvents = []
    await page.reload()
    await expect(progress.locator('header')).toContainText('1 / 9')
    const initialSteps = progress.getByRole('list', { name: '生产流程时间线' }).getByRole('listitem')
    await expect(initialSteps.first().locator('svg.lucide-check')).toHaveCount(1)
    await expect(initialSteps.nth(1)).toHaveAttribute('aria-current', 'step')
    await expect(initialSteps.locator('.border-solid')).toHaveCount(1)
    await expect(initialSteps.locator('.border-dashed')).toHaveCount(7)
    await expect(progress.locator('time:visible')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('production-workflow-initial-reference.png'), fullPage: true })
    detail.status = '已作废'
    detail.workflowEvents = ['confirm_order', 'submit_cad', 'confirm_cad'].map((action) => ({
      action: `production_order.${action}`,
      actorUnionId: null,
      actorName: '黄彬琳',
      actorAvatarUrl: null,
      createdAt: '2026-10-20T05:53:00.000Z',
    }))
    await page.reload()
    await expect(progress.locator('header')).toContainText('4 / 4')
    const voidedSteps = progress.getByRole('list', { name: '生产流程时间线' }).getByRole('listitem')
    await expect(voidedSteps).toHaveCount(4)
    await expect(voidedSteps.locator('svg.lucide-check')).toHaveCount(3)
    await expect(voidedSteps.locator('.bg-brand.text-white')).toHaveCount(3)
    await expect(voidedSteps.last()).toContainText('已作废')
    await expect(voidedSteps.last().locator('.bg-danger.text-white svg.lucide-x')).toHaveCount(1)
    await expect(voidedSteps.last().getByText('已作废', { exact: true })).toHaveClass(/text-danger/)
    await page.screenshot({ path: testInfo.outputPath('production-workflow-voided-reference.png'), fullPage: true })
    detail.createMethod = 'sample_to_bulk'
    detail.createMethodLabel = '系统创建'
    detail.orderType = '大货'
    detail.status = '待确认供应商'
    detail.actions = []
    detail.workflowEvents = []
    await page.reload()
    await expect(progress.locator('header')).toContainText('8 / 14')
    const sampleToBulkSteps = progress.getByRole('list', { name: '生产流程时间线' }).getByRole('listitem')
    await expect(sampleToBulkSteps).toHaveCount(14)
    await expect(sampleToBulkSteps.nth(0).locator('svg.lucide-check')).toHaveCount(1)
    await expect(sampleToBulkSteps.nth(7).locator('svg.lucide-check')).toHaveCount(1)
    await expect(sampleToBulkSteps.nth(8)).toHaveAttribute('aria-current', 'step')
    await expect(sampleToBulkSteps.nth(8)).toContainText('跟单确认供应商')
    await expect(sampleToBulkSteps.nth(9).locator('svg.lucide-check')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('production-workflow-sample-to-bulk-reference.png'), fullPage: true })
  }
})

test('shows the data workspace for a quoter and lets them edit a record in the table', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-quoter-union',
          name: '测试报价员',
          enName: null,
          email: 'quoter@example.com',
          avatarUrl: null,
          roles: [{ code: 'quoter', name: '报价员' }],
        },
      }),
    })
  })
  await mockDataWorkspaceViews(page)
  await page.route('**/api/data/tables', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      tables: [
        { category: '珍珠费表', total: 2, pending: 0, idField: '珍珠费ID', permissions: { canRead: true, canEdit: true, canManage: false } },
        { category: '链条表', total: 0, pending: 0, idField: '链条ID', permissions: { canRead: true, canEdit: true, canManage: false } },
      ],
    }),
  }))
  const pearlGif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  const pearlImage = { id: 'token:pearl', label: '图片', name: 'pearl.png', url: pearlGif }
  const newPearlImage = { id: 'asset:new', label: '图片', name: 'new-pearl.png', url: pearlGif }
  const pastedPearlImage = { id: 'asset:pasted', label: '图片', name: 'pasted.png', url: pearlGif }
  let pearlValues: Record<string, string> = { 珍珠费ID: 'P-1', 整条单价: '10', 商品名: '测试珍珠' }
  let pearlImages = [pearlImage]
  const pearlRecord = (sourceVersion: number) => ({
    id: '11111111-1111-4111-8111-111111111111',
    category: '珍珠费表',
    businessId: 'P-1',
    feishuRecordId: 'recPearl1',
    sourceVersion,
    syncStatus: 'pending',
    lastSyncError: null,
    values: pearlValues,
    images: pearlImages,
  })
  const secondPearlId = '33333333-3333-4333-8333-333333333333'
  let secondPearlValues: Record<string, string> = { 珍珠费ID: 'P-2', 整条单价: '8', 商品名: '淡水珠' }
  let secondPearlImages: Array<typeof pearlImage> = []
  const secondPearlRecord = (sourceVersion: number) => ({
    id: secondPearlId,
    category: '珍珠费表',
    businessId: 'P-2',
    feishuRecordId: 'recPearl2',
    sourceVersion,
    syncStatus: 'pending',
    lastSyncError: null,
    values: secondPearlValues,
    images: secondPearlImages,
  })
  await page.route('**/api/data/tables/*/records/*/images', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.fallback()
      return
    }
    const postData = route.request().postDataBuffer()?.toString('utf8') ?? ''
    const hasFile = /filename=/i.test(postData)
    if (route.request().url().includes(secondPearlId)) {
      secondPearlImages = hasFile ? [pastedPearlImage] : []
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ record: secondPearlRecord(6) }),
      })
      return
    }
    const keepPearl = postData.includes('token:pearl')
    pearlImages = [...(keepPearl ? [pearlImage] : []), ...(hasFile ? [newPearlImage] : [])]
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ record: pearlRecord(4) }),
    })
  })
  await page.route('**/api/data/tables/*/records/*', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.fallback()
      return
    }
    const body = route.request().postDataJSON() as { fields?: Record<string, string> }
    pearlValues = {
      珍珠费ID: 'P-1',
      整条单价: body.fields?.整条单价 ?? body.fields?.单价 ?? pearlValues.整条单价,
      商品名: body.fields?.商品名 ?? pearlValues.商品名,
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ record: pearlRecord(3) }),
    })
  })
  await page.route('**/api/data/tables/*/records/batch', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.fallback()
      return
    }
    const body = route.request().postDataJSON() as { column?: string; value?: string; items?: Array<{ id: string }> }
    const records = (body.items ?? []).map((item) => {
      const isFirst = item.id === '11111111-1111-4111-8111-111111111111'
      const values = isFirst ? pearlValues : secondPearlValues
      const next = { ...values, [body.column ?? '整条单价']: String(body.value ?? values.整条单价) }
      if (isFirst) pearlValues = next
      else secondPearlValues = next
      return {
        id: item.id,
        category: '珍珠费表',
        businessId: values.珍珠费ID,
        feishuRecordId: isFirst ? 'recPearl1' : 'recPearl2',
        sourceVersion: 5,
        syncStatus: 'pending',
        lastSyncError: null,
        values: next,
        images: isFirst ? pearlImages : [],
      }
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records, failed: [] }),
    })
  })
  await page.route('**/api/data/tables/*/records/paste', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.fallback()
      return
    }
    const body = route.request().postDataJSON() as { items?: Array<{ id: string; fields?: Record<string, string> }> }
    const records = (body.items ?? []).map((item) => {
      const isFirst = item.id === '11111111-1111-4111-8111-111111111111'
      const values = { ...(isFirst ? pearlValues : secondPearlValues), ...(item.fields ?? {}) }
      if (isFirst) pearlValues = values
      else secondPearlValues = values
      return {
        id: item.id,
        category: '珍珠费表',
        businessId: values.珍珠费ID,
        feishuRecordId: isFirst ? 'recPearl1' : 'recPearl2',
        sourceVersion: 7,
        syncStatus: 'pending',
        lastSyncError: null,
        values,
        images: isFirst ? pearlImages : secondPearlImages,
      }
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records, failed: [] }),
    })
  })
  await page.route('**/api/data/tables/*/records', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    const body = route.request().postDataJSON() as { fields?: Record<string, string> }
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        record: {
          id: '22222222-2222-4222-8222-222222222222',
          category: '珍珠费表',
          businessId: 'P-NEW',
          feishuRecordId: null,
          sourceVersion: 1,
          syncStatus: 'pending',
          lastSyncError: null,
          values: { 珍珠费ID: 'P-NEW', ...(body.fields ?? {}) },
          images: [],
        },
      }),
    })
  })
  const recordListUrls: string[] = []
  await page.route('**/api/data/tables/*/records?*', async (route) => {
    const url = new URL(route.request().url())
    recordListUrls.push(url.toString())
    const category = decodeURIComponent(url.pathname.split('/')[4] ?? '')
    if (category === '珍珠费表') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          category: '珍珠费表',
          idField: '珍珠费ID',
          records: [{
            id: '11111111-1111-4111-8111-111111111111',
            category: '珍珠费表',
            businessId: 'P-1',
            feishuRecordId: 'recPearl1',
            sourceVersion: 2,
            syncStatus: 'synced',
            lastSyncError: null,
            values: { 珍珠费ID: 'P-1', 整条单价: '10', 商品名: '测试珍珠', SourceID: 'src-import-id', 序号: '9' },
            images: [pearlImage],
          }, {
            id: secondPearlId,
            category: '珍珠费表',
            businessId: 'P-2',
            feishuRecordId: 'recPearl2',
            sourceVersion: 2,
            syncStatus: 'synced',
            lastSyncError: null,
            values: { 珍珠费ID: 'P-2', 整条单价: '8', 商品名: '淡水珠' },
            images: [],
          }],
          columns: ['珍珠费ID', '商品名', '整条单价', '图片', 'SourceID', '序号'],
          filterFields: [
            { label: '珍珠费ID', type: 'text', options: [] },
            { label: '商品名', type: 'select', options: ['测试珍珠'] },
            { label: '整条单价', type: 'number', options: [] },
          ],
          page: 1,
          pageSize: 200,
          total: 2,
          hasMore: false,
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        category,
        idField: '链条ID',
        records: [],
        columns: ['链条ID', '金属材质', '链条名称', '单位', '图片', '实物图片'],
        filterFields: [
          { label: '链条ID', type: 'text', options: [] },
          { label: '金属材质', type: 'select', options: ['S925'] },
          { label: '单位', type: 'select', options: ['m'] },
        ],
        page: 1,
        pageSize: 200,
        total: 0,
        hasMore: false,
      }),
    })
  })

  await page.goto('/data')

  await expect(page).toHaveURL(/\/data$/)
  await expect(page).toHaveTitle('尚达 PCM | 基础数据')
  await expect(page.getByRole('navigation', { name: '参考表' }).getByRole('button', { name: /^珍珠费表/ })).toBeVisible()
  await expect(page.getByPlaceholder('筛选表名')).toBeVisible()
  await expect(page.getByPlaceholder(/珍珠费ID/)).toBeVisible()
  await expect(page.getByRole('button', { name: '筛选珍珠费ID' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: '表格' })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加视图' })).toBeVisible()
  await page.getByRole('button', { name: '添加视图' }).click()
  await expect(page.getByRole('tab', { name: '表格 2' })).toBeVisible()
  await expect(page.getByRole('tab', { name: '表格 2' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: '表格 2操作' }).click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  await expect(page.getByRole('tab', { name: '表格 2' })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: '表格' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: '字段配置' })).toBeVisible()
  await page.getByRole('button', { name: '字段配置' }).click()
  await expect(page.getByRole('dialog', { name: '字段配置' })).toBeVisible()
  await expect(page.getByRole('button', { name: '恢复默认' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '字段配置' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '选择视图' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '显示字段' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '珍珠费表' })).toHaveCount(0)
  await expect(page.getByText('列头可筛选排序')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '收起参考表列表' })).toBeVisible()
  await expect(page.getByRole('button', { name: '重置筛选' })).toBeVisible()
  await expect(page.getByRole('button', { name: '待同步' })).toBeVisible()
  await expect(page.getByText('已加载 2 / 2 条')).toBeVisible()
  await expect(page.getByText('淡水珠', { exact: true })).toBeVisible()
  await expect(page.getByLabel('每页条数')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '查看pearl.png' })).toBeVisible()
  await expect(page.getByText('测试珍珠')).toBeVisible()
  await expect(page.getByRole('button', { name: '分组', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '分组', exact: true }).click()
  const groupDialog = page.getByRole('dialog', { name: '选择分组字段' })
  await expect(groupDialog).toBeVisible()
  await expect(groupDialog.getByRole('button', { name: '图片', exact: true })).toHaveCount(0)
  await groupDialog.getByRole('button', { name: '商品名', exact: true }).click()
  await expect(page.getByRole('button', { name: '分组 · 商品名' })).toBeVisible()
  const applied = page.getByLabel('已应用筛选和排序')
  await expectWorkspaceCondition(page, '分组：商品名')
  await expect(applied).not.toContainText('已应用筛选：')
  await expect(page.getByRole('button', { name: '折叠分组测试珍珠' })).toBeVisible()
  await expect(page.getByRole('button', { name: '折叠分组淡水珠' })).toBeVisible()
  await expect.poll(() => recordListUrls.some((item) => new URL(item).searchParams.get('groupField') === '商品名')).toBe(true)
  await page.getByRole('button', { name: '折叠分组淡水珠' }).click()
  await expect(page.getByRole('button', { name: '展开分组淡水珠' })).toBeVisible()
  await expect(page.getByRole('button', { name: '编辑商品名' })).toHaveCount(1)
  await page.getByRole('button', { name: '展开分组淡水珠' }).click()
  await expect(page.getByRole('button', { name: '编辑商品名' })).toHaveCount(2)
  const nameFilter = await openWorkspaceFieldFilter(page, '商品名')
  await nameFilter.row.getByRole('checkbox', { name: '测试珍珠', exact: true }).check()
  await nameFilter.row.getByRole('button', { name: '应用' }).click()
  await nameFilter.panel.getByRole('button', { name: '应用', exact: true }).last().click()
  const priceSort = await openWorkspaceFilterSortPanel(page)
  await priceSort.getByLabel('排序字段').selectOption({ label: '整条单价' })
  await priceSort.getByRole('button', { name: '降序' }).click()
  await priceSort.getByRole('button', { name: '应用', exact: true }).last().click()
  await expectWorkspaceCondition(page, '商品名：测试珍珠')
  await expectWorkspaceCondition(page, '整条单价：降序')
  await expectWorkspaceCondition(page, '分组：商品名')
  await expect(applied).not.toContainText('已应用筛选：')
  await page.getByRole('button', { name: '分组 · 商品名' }).click()
  await page.getByRole('button', { name: '取消分组' }).click()
  await expect(page.getByRole('button', { name: '分组', exact: true })).toBeVisible()
  await expectWorkspaceCondition(page, '商品名：测试珍珠')
  await expectWorkspaceCondition(page, '整条单价：降序')
  await applied.getByRole('button', { name: /^查看全部\d+项条件$/ }).click()
  await expect(page.getByRole('dialog', { name: '筛选和排序条件', exact: true })).not.toContainText('分组：商品名')
  await page.getByRole('dialog', { name: '筛选和排序条件', exact: true }).getByRole('button', { name: '清除全部', exact: true }).click()
  await expect(page.getByLabel('已应用筛选和排序')).toContainText('暂无筛选或排序')
  await expect(page.getByRole('button', { name: '折叠分组测试珍珠' })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: 'SourceID' })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '序号' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
  await page.getByText('测试珍珠', { exact: true }).click()
  await expect(page.getByRole('dialog', { name: '编辑 P-1' })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '编辑商品名' })).toHaveValue('')
  await expect(page.getByRole('listbox', { name: '商品名候选项' })).toBeVisible()
  await expect(page.getByRole('option', { name: '测试珍珠' })).toBeVisible()
  await expect(page.locator('[data-select-option="测试珍珠"]')).toHaveCount(2)
  await expect(page.getByText('SourceID')).toHaveCount(0)
  await expect(page.getByText('序号', { exact: true })).toHaveCount(0)
  await page.getByRole('textbox', { name: '编辑商品名' }).fill('新珍珠')
  await expect(page.getByRole('option', { name: '添加「新珍珠」' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: '编辑商品名' })).toHaveCount(0)
  await expect(page.getByText('新珍珠', { exact: true })).toBeVisible()
  await expect(page.locator('[data-select-option="新珍珠"]')).toBeVisible()
  await page.getByText('新珍珠', { exact: true }).click()
  await page.getByRole('textbox', { name: '编辑商品名' }).fill('海水珠')
  await expect(page.getByRole('option', { name: '添加「海水珠」' })).toBeVisible()
  await page.getByRole('option', { name: '添加「海水珠」' }).click()
  await expect(page.getByRole('textbox', { name: '编辑商品名' })).toHaveCount(0)
  await expect(page.getByText('海水珠', { exact: true })).toBeVisible()
  const headerWidth = async (name: string) => {
    const box = await page.getByRole('columnheader', { name }).boundingBox()
    if (!box) throw new Error(`missing header ${name}`)
    return { width: box.width, x: box.x }
  }
  const beforeEdit = {
    商品名: await headerWidth('商品名'),
    整条单价: await headerWidth('整条单价'),
    图片: await headerWidth('图片'),
  }
  await expect(page.getByRole('button', { name: '编辑整条单价' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '向下填充整条单价' })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '整条单价' })).toBeVisible()
  await expect(page.locator('[data-workspace-cell]').filter({ hasText: /^10$/ }).first()).toBeVisible()
  const whileEditing = {
    商品名: await headerWidth('商品名'),
    整条单价: await headerWidth('整条单价'),
    图片: await headerWidth('图片'),
  }
  for (const name of ['商品名', '整条单价', '图片'] as const) {
    expect(Math.abs(whileEditing[name].width - beforeEdit[name].width), `${name} width changed while editing`).toBeLessThanOrEqual(1)
    expect(Math.abs(whileEditing[name].x - beforeEdit[name].x), `${name} shifted while editing`).toBeLessThanOrEqual(1)
  }
  const nameCell = page.getByRole('button', { name: '编辑商品名' }).first()
  const priceCell = page.locator('[data-workspace-cell]').filter({ hasText: /^10$/ }).first()
  const nameBox = await nameCell.boundingBox()
  const priceBox = await priceCell.boundingBox()
  if (!nameBox || !priceBox) throw new Error('selection cells are missing')
  await page.mouse.move(nameBox.x + 12, nameBox.y + nameBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(priceBox.x + priceBox.width / 2, priceBox.y + priceBox.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect(page.getByRole('textbox', { name: '编辑商品名' })).toHaveCount(0)
  await expect(page.locator('[data-workspace-cell][aria-selected="true"]')).toHaveCount(2)
  await expect(page.getByText('已选 2 个单元格')).toBeVisible()
  const copied = await page.evaluate(() => new Promise<string>((resolve) => {
    const grid = document.querySelector('[data-workspace-grid]')
    window.addEventListener('copy', (event) => {
      resolve(event.clipboardData?.getData('text/plain') ?? '')
    }, { once: true })
    grid?.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }))
  }))
  expect(copied).toBe('海水珠\t10')
  const secondPrice = page.locator('[data-workspace-cell]').filter({ hasText: /^8$/ }).first()
  const secondBox = await secondPrice.boundingBox()
  if (!secondBox) throw new Error('second price cell is missing')
  await page.mouse.move(priceBox.x + 12, priceBox.y + priceBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(secondBox.x + secondBox.width / 2, secondBox.y + secondBox.height / 2, { steps: 10 })
  await page.mouse.up()
  const vertical = await page.evaluate(() => new Promise<string>((resolve) => {
    const grid = document.querySelector('[data-workspace-grid]')
    window.addEventListener('copy', (event) => {
      resolve(event.clipboardData?.getData('text/plain') ?? '')
    }, { once: true })
    grid?.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }))
  }))
  expect(vertical).toBe('10\n8')
  await page.evaluate(() => {
    const grid = document.querySelector('[data-workspace-grid]')
    const data = new DataTransfer()
    data.setData('text/plain', '21\n22')
    grid?.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(page.getByText('这些单元格不能粘贴。')).toBeVisible()
  await expect(page.locator('[data-workspace-cell]').filter({ hasText: /^10$/ }).first()).toBeVisible()
  await expect(page.locator('[data-workspace-cell]').filter({ hasText: /^8$/ }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '查看pearl.png' }).click()
  const preview = page.getByRole('dialog', { name: '图片预览' })
  await expect(preview).toBeVisible()
  await expect(preview.getByRole('img', { name: 'pearl.png' })).toBeVisible()
  await preview.getByRole('button', { name: '关闭图片预览' }).click()
  await expect(preview).toHaveCount(0)
  await expect(page.getByRole('button', { name: '删除pearl.png' })).toBeVisible()
  await expect(page.getByRole('button', { name: '替换pearl.png' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '添加图片' }).first()).toBeVisible()
  await page.getByRole('button', { name: '删除pearl.png' }).click()
  await expect(page.getByRole('button', { name: '查看pearl.png' })).toHaveCount(0)
  await page.getByLabel('添加图片文件').first().setInputFiles({
    name: 'new-pearl.png',
    mimeType: 'image/png',
    buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  })
  await expect(page.getByRole('button', { name: '查看new-pearl.png' })).toBeVisible()
  await page.getByRole('group', { name: '图片单元格' }).nth(1).hover()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'pasted.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }))
  })
  await expect(page.getByRole('button', { name: '查看pasted.png' })).toBeVisible()
  await page.getByRole('button', { name: '编辑商品名' }).nth(1).click()
  await expect(page.getByRole('textbox', { name: '编辑商品名' })).toBeVisible()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'ignored.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }))
  })
  await expect(page.getByRole('button', { name: '查看ignored.png' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '新增' }).click()
  const createDialog = page.getByRole('dialog', { name: '新增珍珠费表记录' })
  await expect(createDialog).toBeVisible()
  await expect(createDialog.getByText('保存后自动生成')).toBeVisible()
  await expect(createDialog.getByRole('group', { name: '图片上传区' })).toBeVisible()
  await expect(createDialog.getByRole('button', { name: '选择或粘贴图片' })).toBeVisible()
  await expect(createDialog.getByText('点击选择文件，或按 Ctrl+V')).toBeVisible()
  await expect(createDialog.getByRole('textbox', { name: '整条单价' })).toHaveCount(0)
  await expect(createDialog.getByRole('button', { name: '商品名' })).toBeVisible()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'create-paste.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }))
  })
  await expect(createDialog.getByRole('button', { name: '查看create-paste.png' })).toBeVisible()
  await createDialog.getByRole('group', { name: '图片上传区' }).hover()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'hovered-create.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }))
  })
  await expect(createDialog.getByRole('button', { name: '查看hovered-create.png' })).toBeVisible()
  await createDialog.getByRole('button', { name: '删除create-paste.png' }).click()
  await createDialog.getByRole('button', { name: '删除hovered-create.png' }).click()
  await expect(createDialog.getByRole('button', { name: '选择或粘贴图片' })).toBeVisible()
  await expect(createDialog.getByRole('button', { name: '商品名' })).toBeVisible()
  await createDialog.getByRole('button', { name: '商品名' }).click()
  const selectOptions = page.getByRole('listbox', { name: '商品名候选项' })
  await expect(selectOptions).toBeVisible()
  const selectBox = await selectOptions.boundingBox()
  const viewport = page.viewportSize()
  expect(selectBox).toBeTruthy()
  expect(viewport).toBeTruthy()
  expect(selectBox!.y).toBeGreaterThanOrEqual(0)
  expect(selectBox!.y + selectBox!.height).toBeLessThanOrEqual(viewport!.height + 1)
  await page.keyboard.press('Escape')
  await expect(selectOptions).toHaveCount(0)
  await createDialog.getByRole('button', { name: '保存' }).click()
  await expect(createDialog.getByRole('alert')).toHaveText('请至少填写一项后再保存。')
  await createDialog.getByRole('button', { name: '商品名' }).click()
  await page.getByRole('textbox', { name: '搜索商品名' }).fill('新品珍珠')
  await page.getByRole('option', { name: '添加「新品珍珠」' }).click()
  await createDialog.getByRole('button', { name: '保存' }).click()
  await expect(createDialog).toHaveCount(0)
  await expect(page.getByText('P-NEW')).toBeVisible()
  await expect(page.getByText('保存后自动生成')).toHaveCount(0)
  await page.getByRole('button', { name: '收起参考表列表' }).click()
  await expect(page.getByPlaceholder('筛选表名')).toHaveCount(0)
  await page.getByRole('button', { name: '展开参考表列表' }).click()
  await page.getByRole('navigation', { name: '参考表' }).getByRole('button', { name: /^链条表/ }).click()
  await expect(page.getByPlaceholder(/链条ID/)).toBeVisible()
  await expect(page.getByText('当前没有符合条件的参考记录。')).toBeVisible()
  await expect(page.getByText('测试珍珠')).toHaveCount(0)
  await page.getByRole('button', { name: '新增' }).click()
  const chainDialog = page.getByRole('dialog', { name: '新增链条表记录' })
  await expect(chainDialog).toBeVisible()
  await expect(chainDialog.getByText('图片', { exact: true })).toHaveCount(0)
  await expect(chainDialog.getByText('实物图片', { exact: true })).toBeVisible()
  await expect(chainDialog.getByRole('group', { name: '实物图片上传区' })).toBeVisible()
  await expect(chainDialog.getByRole('button', { name: '选择或粘贴实物图片' })).toBeVisible()
  await expect(chainDialog.getByText('选择或粘贴图片')).toBeVisible()
  await expect(chainDialog.getByRole('button', { name: '金属材质' })).toBeVisible()
  await expect(chainDialog.getByRole('textbox', { name: '链条名称' })).toBeVisible()
})

test('switches the data workspace to a kanban view after picking a group field', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-quoter-union',
          name: '测试报价员',
          enName: null,
          email: 'quoter@example.com',
          avatarUrl: null,
          roles: [{ code: 'quoter', name: '报价员' }],
        },
      }),
    })
  })
  await mockDataWorkspaceViews(page)
  await page.route('**/api/data/tables', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      tables: [{ category: '珍珠费表', total: 2, pending: 0, idField: '珍珠费ID', permissions: { canRead: true, canEdit: true, canManage: false } }],
    }),
  }))
  await page.route('**/api/data/tables/*/records?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        category: '珍珠费表',
        idField: '珍珠费ID',
        records: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '珍珠费表',
          businessId: 'P-1',
          feishuRecordId: 'recPearl1',
          sourceVersion: 2,
          syncStatus: 'synced',
          lastSyncError: null,
          values: { 珍珠费ID: 'P-1', 整条单价: '10', 商品名: '测试珍珠' },
          images: [],
        }, {
          id: '33333333-3333-4333-8333-333333333333',
          category: '珍珠费表',
          businessId: 'P-2',
          feishuRecordId: 'recPearl2',
          sourceVersion: 2,
          syncStatus: 'synced',
          lastSyncError: null,
          values: { 珍珠费ID: 'P-2', 整条单价: '8', 商品名: '淡水珠' },
          images: [],
        }],
        columns: ['珍珠费ID', '商品名', '整条单价'],
        filterFields: [
          { label: '珍珠费ID', type: 'text', options: [] },
          { label: '商品名', type: 'select', options: ['测试珍珠', '淡水珠'] },
          { label: '整条单价', type: 'number', options: [] },
        ],
        page: 1,
        pageSize: 200,
        total: 2,
        hasMore: false,
      }),
    })
  })

  await page.goto('/data')
  await expect(page.getByRole('tab', { name: '表格' })).toBeVisible()
  await page.getByRole('button', { name: '表格操作' }).click()
  await page.getByRole('menuitem', { name: '改为看板' }).click()
  await expect(page.getByText('看板需要先选择分组字段')).toBeVisible()
  await expect(page.getByText('编辑仍在表格视图里完成。')).toHaveCount(0)
  await page.getByRole('button', { name: '分组' }).click()
  await page.getByRole('dialog', { name: '选择分组字段' }).getByRole('button', { name: '商品名' }).click()
  await expect(page.getByRole('heading', { name: '测试珍珠' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '淡水珠' })).toBeVisible()
  await expect(page.getByText('P-1')).toBeVisible()
  await expect(page.getByText('P-2')).toBeVisible()
})

test('hides stone quote-matching alias fields in the data workspace', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-quoter-union',
          name: '测试报价员',
          enName: null,
          email: 'quoter@example.com',
          avatarUrl: null,
          roles: [{ code: 'quoter', name: '报价员' }],
        },
      }),
    })
  })
  await mockDataWorkspaceViews(page)
  await page.route('**/api/data/tables', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      tables: [{ category: '石头表', total: 1, pending: 0, idField: '石头ID', permissions: { canRead: true, canEdit: true, canManage: false } }],
    }),
  }))
  await page.route('**/api/data/tables/*/records?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        category: '石头表',
        idField: '石头ID',
        records: [{
          id: '44444444-4444-4444-8444-444444444444',
          category: '石头表',
          businessId: 'ST-00001',
          feishuRecordId: 'recStone1',
          sourceVersion: 1,
          syncStatus: 'synced',
          lastSyncError: null,
          values: {
            石头ID: 'ST-00001',
            石头材质: '锆石',
            石头形状: '圆形',
            石头规格: '4*6',
            规格: '4*6',
            石头等级: '3A',
            等级: '3A',
            石头颜色: '',
            颜色: '白色',
            '单价(CNY)': '0.05',
            单价: '',
          },
          images: [],
        }],
        columns: [
          '石头ID', '石头材质', '石头形状',
          '石头规格', '规格', '石头等级', '等级', '石头颜色', '颜色',
          '单价(CNY)', '单价', '图片',
        ],
        filterFields: [
          { label: '石头材质', type: 'select', options: ['锆石'] },
          { label: '石头形状', type: 'select', options: ['圆形'] },
          { label: '石头等级', type: 'select', options: ['3A'] },
          { label: '等级', type: 'text', options: [] },
        ],
        page: 1,
        pageSize: 200,
        total: 1,
        hasMore: false,
      }),
    })
  })

  await page.goto('/data')
  await expect(page.getByRole('button', { name: '筛选和排序', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '筛选石头规格' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '筛选石头等级' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '筛选石头颜色' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '筛选单价(CNY)' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '筛选规格', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '筛选等级' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '筛选颜色', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '筛选单价', exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: '新增' }).click()
  const createDialog = page.getByRole('dialog', { name: '新增石头表记录' })
  await expect(createDialog).toBeVisible()
  await expect(createDialog.getByText('石头规格', { exact: true })).toBeVisible()
  await expect(createDialog.getByText('石头等级', { exact: true })).toBeVisible()
  await expect(createDialog.getByText('石头颜色', { exact: true })).toBeVisible()
  await expect(createDialog.getByText('单价(CNY)', { exact: true })).toBeVisible()
  await expect(createDialog.getByRole('group', { name: '图片上传区' })).toBeVisible()
  await expect(createDialog.getByRole('button', { name: '选择或粘贴图片' })).toBeVisible()
  await expect(createDialog.getByText('规格', { exact: true })).toHaveCount(0)
  await expect(createDialog.getByText('等级', { exact: true })).toHaveCount(0)
  await expect(createDialog.getByText('颜色', { exact: true })).toHaveCount(0)
  await expect(createDialog.getByText('单价', { exact: true })).toHaveCount(0)
})

test('filters data workspace creators and modifiers as people, not text', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-quoter-union',
          name: '测试报价员',
          enName: null,
          email: 'quoter@example.com',
          avatarUrl: null,
          roles: [{ code: 'quoter', name: '报价员' }],
        },
      }),
    })
  })
  await mockDataWorkspaceViews(page)
  await page.route('**/api/data/tables', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      tables: [{ category: '石头表', total: 1, pending: 0, idField: '石头ID', permissions: { canRead: true, canEdit: true, canManage: false } }],
    }),
  }))
  await page.route('**/api/data/tables/*/records?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        category: '石头表',
        idField: '石头ID',
        records: [{
          id: '55555555-5555-4555-8555-555555555555',
          category: '石头表',
          businessId: 'ST-00001',
          feishuRecordId: 'recStone1',
          sourceVersion: 1,
          syncStatus: 'synced',
          lastSyncError: null,
          values: {
            石头ID: 'ST-00001',
            石头材质: '锆石',
            创建人: '测试报价员',
            创建时间: '2026-09-15 10:58:28',
            最后修改人: '黄彬琳',
            最后修改时间: '2026-09-15 11:41:41',
          },
          images: [],
        }],
        columns: ['石头ID', '石头材质', '创建人', '创建时间', '最后修改人', '最后修改时间'],
        filterFields: [
          { label: '石头材质', type: 'select', options: ['锆石'] },
          { label: '创建人', type: 'select', options: ['测试报价员'] },
          { label: '创建时间', type: 'date', options: [] },
          { label: '最后修改人', type: 'select', options: ['黄彬琳'] },
          { label: '最后修改时间', type: 'date', options: [] },
        ],
        page: 1,
        pageSize: 200,
        total: 1,
        hasMore: false,
      }),
    })
  })

  await page.goto('/data')
  const personFilter = await openWorkspaceFieldFilter(page, '最后修改人')
  await expect(personFilter.row.getByRole('button', { name: '候选值' })).toBeVisible()
  await expect(personFilter.row.getByRole('checkbox', { name: '黄彬琳' })).toBeVisible()
  await expect(personFilter.row.getByText('包含文本')).toHaveCount(0)
  await personFilter.panel.getByRole('button', { name: '取消', exact: true }).click()

  const dateFilter = await openWorkspaceFieldFilter(page, '创建时间')
  await expect(dateFilter.row.getByRole('button', { name: '日期范围' })).toBeVisible()
  await expect(dateFilter.row.getByLabel('选择开始日期')).toBeVisible()
  await expect(dateFilter.row.getByText('包含文本')).toHaveCount(0)
})

test('shows data workspace change logs for the table and a single record', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-quoter-union',
          name: '测试报价员',
          enName: null,
          email: 'quoter@example.com',
          avatarUrl: null,
          roles: [{ code: 'quoter', name: '报价员' }],
        },
      }),
    })
  })
  await mockDataWorkspaceViews(page)
  await page.route('**/api/data/tables', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      tables: [{ category: '配件表', total: 1, pending: 0, idField: '配件ID', permissions: { canRead: true, canEdit: true, canManage: false } }],
    }),
  }))
  await page.route('**/api/data/tables/*/records?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        category: '配件表',
        idField: '配件ID',
        records: [{
          id: '11111111-1111-4111-8111-111111111111',
          category: '配件表',
          businessId: 'PJ-14K-1188',
          feishuRecordId: 'recPart1',
          sourceVersion: 2,
          syncStatus: 'synced',
          lastSyncError: null,
          values: { 配件ID: 'PJ-14K-1188', 单价: '0.09' },
          images: [],
        }],
        columns: ['配件ID', '单价'],
        filterFields: [{ label: '单价', type: 'number', options: [] }],
        page: 1,
        pageSize: 200,
        total: 1,
        hasMore: false,
      }),
    })
  })
  await page.route('**/api/data/tables/*/change-logs*', async (route) => {
    const url = new URL(route.request().url())
    const recordId = url.searchParams.get('recordId')
    const records = [{
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      action: 'reference.update',
      label: '修改',
      actorName: '黄彬琳',
      actorUnionId: 'on_admin',
      actingAsRole: 'quoter',
      actingAsRoleLabel: '模拟报价员',
      businessId: 'PJ-14K-1188',
      recordId: '11111111-1111-4111-8111-111111111111',
      recordDeleted: false,
      changes: [{ field: '单价', before: '0.07', after: '0.09' }],
      createdAt: '2026-09-24T07:12:03.627Z',
      createdAtCursor: '2026-09-24T07:12:03.627000Z',
    }]
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        records: recordId && recordId !== records[0]?.recordId ? [] : records,
        nextCursor: null,
      }),
    })
  })

  await page.goto('/data')
  await expect(page.getByRole('button', { name: '修改日志', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '展开修改日志' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: '配件表修改日志' })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: /修改日志/ })).toHaveCount(0)
  await page.getByRole('button', { name: '修改日志', exact: true }).click()
  const panel = page.getByRole('complementary', { name: '配件表修改日志', exact: true })
  await expect(panel).toBeVisible()
  await expect(page.getByRole('dialog', { name: /修改日志/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '查看 PJ-14K-1188 的修改日志' })).toBeVisible()
  await expect(panel.getByText('只记录本系统里的新增、修改和删除')).toHaveCount(0)
  await expect(panel.getByText('从飞书同步进来的原始数据没有逐次日志')).toHaveCount(0)
  await expect(panel.getByRole('textbox', { name: '按配件ID查找修改日志' })).toBeVisible()
  await expect(panel.getByText('PJ-14K-1188')).toBeVisible()
  await expect(panel.getByText('单价')).toBeVisible()
  await expect(panel.getByText('0.07')).toBeVisible()
  await expect(panel.getByText('0.09')).toBeVisible()
  await expect(panel.getByText('黄彬琳')).toBeVisible()
  await expect(panel.getByText('模拟报价员')).toHaveCount(0)
  await panel.getByRole('button', { name: '收起修改日志' }).click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('button', { name: '展开修改日志' })).toBeVisible()
  await expect(page.getByRole('button', { name: '查看 PJ-14K-1188 的修改日志' })).toBeVisible()

  await page.getByRole('button', { name: '查看 PJ-14K-1188 的修改日志' }).click()
  const recordPanel = page.getByRole('complementary', { name: '配件表修改日志 · PJ-14K-1188' })
  await expect(recordPanel).toBeVisible()
  await expect(page.getByRole('button', { name: '查看 PJ-14K-1188 的修改日志' })).toBeVisible()
  await expect(recordPanel.getByText('仅看 PJ-14K-1188')).toBeVisible()
  await expect(recordPanel.getByRole('textbox', { name: '按配件ID查找修改日志' })).toHaveCount(0)
  await expect(recordPanel.getByText('0.07')).toBeVisible()
  await recordPanel.getByRole('button', { name: '查看整表' }).click()
  await expect(page.getByRole('complementary', { name: '配件表修改日志', exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '按配件ID查找修改日志' })).toBeVisible()
})

test('redirects a role without workspace access to its first permitted workspace', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-sales-union',
          name: '测试业务员',
          enName: null,
          email: 'sales@example.com',
          avatarUrl: null,
          roles: [{ code: 'sales', name: '业务员' }],
        },
      }),
    })
  })
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }),
  }))

  await page.goto('/labor-fee')

  await expect(page).toHaveURL(/\/quotes$/)
  await expect(page.getByRole('heading', { name: '报价记录' })).toHaveCount(0)
})

const contractRecord = {
  id: 'contract-1',
  feishuRecordId: 'recvContract1',
  sku: 'GZR-CONTRACT-1',
  quantity: '8',
  productionRequirements: '合同下单生产要求',
  image: null,
  material: 'S925',
  style: '戒指',
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '审核通过',
  contractStatus: '未下发',
  quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
  purchaser: { unionId: 'e2e-purchaser-union', name: '测试采购员' },
  finalPrice: 88,
  finalPlateFee: 12,
  ownerConfirmedAt: '2026-09-08T06:54:00.000Z',
  exportedAt: '2026-09-10T02:16:24.000Z',
  syncStatus: 'synced',
  updatedAt: '2026-09-08T06:54:00.000Z',
}

test('contract list sends page, pageSize, sort and columnFilters to the server', async ({ page }) => {
  const listUrls: string[] = []
  const exportBodies: unknown[] = []
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-admin-union',
        name: '测试管理员',
        enName: null,
        email: 'admin@example.com',
        avatarUrl: null,
        roles: [{ code: 'super_admin', name: '超级管理员' }],
      },
    }),
  }))
  await page.route('**/api/supplier-contracts/export-file', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    exportBodies.push(route.request().postDataJSON())
    return route.fulfill({
      status: 200,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      headers: {
        'content-disposition': "attachment; filename*=UTF-8''%E4%BE%9B%E5%BA%94%E5%95%86%E5%90%88%E5%90%8C.xlsx",
      },
      body: Buffer.from('xlsx'),
    })
  })
  await page.route('**/api/supplier-contracts**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    listUrls.push(route.request().url())
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        canIssueContracts: true,
        records: [{ ...contractRecord, contractStatus: '未下发' }],
        summary: { total: 1, byStatus: { 未下发: 1 } },
        total: 1,
        page: 1,
        pageSize: 10,
      }),
    })
  })
  await page.goto('/supplier-contracts')
  await expect(page).toHaveTitle('尚达 PCM | 合同管理')
  await expect(page.getByText('GZR-CONTRACT-1')).toBeVisible()
  await expect(page.getByText('2026-09-10 10:16:24')).toBeVisible()
  await expectMaterialStyleCell(page)
  await expect(page.getByText('合同下单生产要求')).toBeVisible()
  await expect(page.getByText('¥88.00')).toBeVisible()
  await expect(page.getByText('¥12.00')).toBeVisible()
  await expect.poll(() => listUrls.length).toBeGreaterThan(0)
  const first = new URL(listUrls[0]!)
  expect(first.searchParams.get('page')).toBe('1')
  expect(first.searchParams.get('pageSize')).toBe('10')
  await page.locator('[data-workspace-sort-trigger]').click()
  const sortPanel = page.getByRole('dialog', { name: '设置排序条件', exact: true })
  await sortPanel.getByRole('button', { name: '添加排序', exact: true }).click()
  await sortPanel.getByRole('button', { name: '第1级排序字段', exact: true }).click()
  await page.getByRole('listbox', { name: '第1级排序字段' }).getByRole('option', { name: '下发时间', exact: true }).click()
  await sortPanel.getByRole('button', { name: '升序', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect.poll(() => listUrls.some((url) => {
    const params = new URL(url).searchParams
    return params.get('sortField') === 'ownerConfirmedAt' && params.get('sortDirection') === 'asc'
  })).toBe(true)
  await page.locator('[data-workspace-filter-trigger]').click()
  const filterPanel = page.getByRole('dialog', { name: '设置筛选条件', exact: true })
  await filterPanel.getByRole('button', { name: '添加条件', exact: true }).click()
  await filterPanel.getByRole('button', { name: '第1条筛选字段', exact: true }).click()
  await page.getByRole('listbox', { name: '第1条筛选字段' }).getByRole('option', { name: '工费类型', exact: true }).click()
  await filterPanel.getByRole('button', { name: '候选值', exact: true }).click()
  await page.getByRole('listbox', { name: '候选值', exact: true }).getByRole('option', { name: '原始工费', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(filterPanel.getByRole('button', { name: '候选值', exact: true })).toHaveText('原始工费')
  await page.keyboard.press('Escape')
  await expect.poll(() => listUrls.some((url) => {
    const filters = new URL(url).searchParams.get('columnFilters')
    return Boolean(filters && filters.includes('laborType') && filters.includes('原始工费'))
  })).toBe(true)
  await expect(page.locator('[data-workspace-filter-count]')).toHaveText('1')
  await expect(page.locator('[data-workspace-sort-count]')).toHaveText('1')
  await expect(page.locator('[data-workspace-filter-sort-summary], [data-condition-summary]')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '搜索', exact: true })).toBeVisible()
  const contractHeaders = [
    ['materialStyle', '材质·款式'],
    ['finalPrice', '工费'],
    ['finalPlateFee', '给供应商的版费'],
    ['contractStatus', '流程状态'],
    ['ownerConfirmedAt', '下发时间'],
    ['exportedAt', '导出时间'],
  ] as const
  for (const [fieldId, name] of contractHeaders) {
    const header = page.locator(`th[data-workspace-column="${fieldId}"]`)
    await header.scrollIntoViewIfNeeded()
    await expect(header.getByText(name, { exact: true })).toBeVisible()
    await expect(header.locator('button[aria-label^="筛选"]')).toHaveCount(0)
    expect(await header.evaluate((el) => {
      const inner = el.firstElementChild as HTMLElement | null
      if (!inner) return false
      return inner.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1
    })).toBe(true)
  }
  await expect(page.getByRole('columnheader', { name: '最终价格' })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '版费 筛选版费', exact: true })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '最终版费 筛选最终版费', exact: true })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '采购成本 筛选采购成本', exact: true })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: '更新时间' })).toHaveCount(0)
  const batch = page.getByRole('button', { name: '导出合同（不变更状态）' })
  await expect(batch).toBeDisabled()
  await expect(batch).toHaveClass(/border-border-strong/)
  await expect(page.getByRole('button', { name: '批量下单' })).toHaveCount(0)
  const tableTop = page.locator('[data-workspace-table-top-scroll]')
  const batchBox = await batch.boundingBox()
  const tableBox = await tableTop.boundingBox()
  expect(batchBox).toBeTruthy()
  expect(tableBox).toBeTruthy()
  expect(tableBox!.y - (batchBox!.y + batchBox!.height)).toBeLessThan(20)

  await page.locator('[data-workspace-filter-trigger]').click()
  await filterPanel.getByRole('button', { name: '添加条件', exact: true }).click()
  await filterPanel.getByRole('button', { name: '第2条筛选字段', exact: true }).click()
  await page.getByRole('listbox', { name: '第2条筛选字段' }).getByRole('option', { name: '工费', exact: true }).click()
  await expect(filterPanel.getByRole('spinbutton', { name: '输入数值', exact: true })).toBeVisible()
  await filterPanel.getByRole('button', { name: '删除第2条筛选条件', exact: true }).click()
  await page.keyboard.press('Escape')

  await page.getByRole('checkbox', { name: '选择合同记录 recvContract1' }).check()
  await expect(batch).toBeEnabled()
  const downloadPromise = page.waitForEvent('download')
  await batch.click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('供应商合同.xlsx')
  await expect.poll(() => exportBodies.length).toBe(1)
  expect(exportBodies[0]).toEqual({ recordIds: ['contract-1'] })
  await expect(page.getByRole('status').filter({ hasText: '导出合同' })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'GZR-CONTRACT-1' }).getByRole('cell', { name: '未下发供应商', exact: true })).toBeVisible()
})

test('keeps contract checkbox, product image and material-style columns frozen while scrolling', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-admin-union',
        name: '测试管理员',
        enName: null,
        email: 'admin@example.com',
        avatarUrl: null,
        roles: [{ code: 'super_admin', name: '超级管理员' }],
      },
    }),
  }))
  await page.route('**/api/supplier-contracts**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: [contractRecord], summary: { total: 1, byStatus: { 未下发: 1 } }, total: 1, page: 1, pageSize: 10 }),
    })
  })
  await page.goto('/supplier-contracts')
  await expectMaterialStyleCell(page)
  await expectWorkspaceIdentityColumnsFrozen(page, { checkboxName: '选择当前合同记录', imageHeader: '产品图' })
})

test('contract list treats empty status as 未下发 and empty labor type as 原始工费', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-admin-union',
        name: '测试管理员',
        enName: null,
        email: 'admin@example.com',
        avatarUrl: null,
        roles: [{ code: 'super_admin', name: '超级管理员' }],
      },
    }),
  }))
  await page.route('**/api/supplier-contracts**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        records: [{
          ...contractRecord,
          sku: '测试SKU',
          laborType: null,
          contractStatus: null,
          quantity: '30',
          finalPrice: null,
          finalPlateFee: null,
        }],
        summary: { total: 1, byStatus: { 未下发: 1 } },
        total: 1,
        page: 1,
        pageSize: 10,
      }),
    })
  })
  await page.goto('/supplier-contracts')
  await expect(page.getByText('测试SKU')).toBeVisible()
  await expect(page.getByRole('button', { name: /未下发/ })).toContainText('1')
  await expect(page.getByRole('button', { name: /^全部 1$/ })).toBeVisible()
  await expect(page.getByText('原始工费')).toBeVisible()
  await expect(page.getByText('未标记')).toHaveCount(0)
  await expect(page.locator('table').getByText('30', { exact: true })).toBeVisible()
  await expect(page.getByText('未填写').first()).toBeVisible()
  await expect(page.locator('table').getByText('未下发')).toBeVisible()
})

test('contract list shows 待提交变更 status card and withdrawn row mark', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-admin-union',
        name: '测试管理员',
        enName: null,
        email: 'admin@example.com',
        avatarUrl: null,
        roles: [{ code: 'super_admin', name: '超级管理员' }],
      },
    }),
  }))
  await page.route('**/api/supplier-contracts**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        records: [{ ...contractRecord, sku: 'SKU-WITHDRAWN-CONTRACT', contractStatus: '已撤回', exportedAt: null }],
        summary: { total: 1, byStatus: { 已撤回: 1 } },
        total: 1,
        page: 1,
        pageSize: 10,
      }),
    })
  })
  await page.goto('/supplier-contracts')
  await expect(page.getByText('SKU-WITHDRAWN-CONTRACT')).toBeVisible()
  await expect(page.getByRole('button', { name: /待提交变更/ })).toContainText('1')
  await expect(page.locator('table').getByText('待提交变更')).toBeVisible()
  await expect(page.locator('tbody tr').filter({ hasText: 'SKU-WITHDRAWN-CONTRACT' })).toHaveAttribute('data-withdrawn', 'true')
})

test('keeps quote, labor and contract batch bars on the table without an extra divider', async ({ page }) => {
  await page.addInitScript(() => {
    class MockEventSource extends EventTarget {
      readonly url: string
      constructor(url: string) {
        super()
        this.url = url
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() {}
    }
    window.EventSource = MockEventSource as unknown as typeof EventSource
  })
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(adminPayload),
  }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      quotes: [{
        feishuRecordId: 'e2e-quote-001',
        localId: 'e2e-local-001',
        item: 'E2E 测试戒指',
        style: '戒指',
        customer: '测试客户',
        material: 'S925',
        amount: '¥1,280.00',
        status: '业务确认',
        image: null,
        submittedAt: '2026-09-01T09:00:00.000Z',
        description: '报价列表分隔线测试',
        salesperson: '测试业务员',
        salespersonUnionId: 'e2e-sales-union',
        recognitionStatus: '识别成功',
      }],
      total: 1,
      summary: { all: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 },
    }),
  }))
  await page.route('**/api/labor-fee-confirmations**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records: [{
        id: 'labor-1',
        feishuRecordId: 'recvLabor1',
        sku: 'SKU-LABOR',
        quantity: '1',
        supplierName: '测试供应商',
        laborType: '原始工费',
        laborStatus: '报价处理',
        productionRequirements: '工费列表分隔线测试',
        quoter: { unionId: 'e2e-quoter-union', name: '测试报价员' },
        finalAmount: 0,
        syncStatus: 'synced',
        updatedAt: '2026-09-08T06:54:00.000Z',
      }],
      summary: { total: 1, byStatus: { 报价处理: 1 } },
      total: 1,
      page: 1,
      pageSize: 10,
    }),
  }))
  await page.route('**/api/supplier-contracts**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        records: [contractRecord],
        summary: { total: 1, byStatus: { 未下发: 1 } },
        total: 1,
        page: 1,
        pageSize: 10,
      }),
    })
  })

  await page.goto('/quotes')
  await expect(page.getByText('报价列表分隔线测试')).toBeVisible()
  await expectBatchBarSitsOnTable(page, '批量报价操作')

  await page.goto('/labor-fee')
  await expect(page.getByText('工费列表分隔线测试')).toBeVisible()
  await expectBatchBarSitsOnTable(page, '批量工费操作')

  await page.goto('/supplier-contracts')
  await expect(page.getByText('GZR-CONTRACT-1')).toBeVisible()
  await expectBatchBarSitsOnTable(page, '批量供应商合同操作')
})

test('shows a friendly access request page when the user has no web workspace', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      user: {
        unionId: 'e2e-no-role-union',
        name: '无权限用户',
        enName: null,
        email: null,
        avatarUrl: null,
        roles: [],
      },
    }),
  }))
  await page.route('**/api/notifications**', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ notifications: [], unreadCount: 0 }),
  }))
  const pendingRequest = {
    id: 'e2e-access-request',
    roleCode: 'sales',
    roleName: '业务员',
    status: 'pending',
    grantStatus: null,
    createdAt: '2026-09-11T02:00:00.000Z',
    reviewedAt: null,
  }
  let latest: typeof pendingRequest | null = null
  await page.route('**/api/access-requests/meta', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      contacts: [{ name: '黄彬琳' }, { name: '王沈翔' }],
      roles: [
        { code: 'sales', name: '业务员', description: '珠宝报价工作台，提交并跟进自己的报价' },
        { code: 'quoter', name: '报价员', description: '珠宝报价和工费确认，审核报价并确认工费' },
      ],
      canApply: latest === null,
      latest,
    }),
  }))
  let submitted: unknown = null
  await page.route('**/api/access-requests', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    submitted = route.request().postDataJSON()
    latest = pendingRequest
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ request: pendingRequest }),
    })
  })

  await page.goto('/quotes')

  await expect(page.getByRole('heading', { name: '还没有工作台权限' })).toBeVisible()
  await expect(page.getByText('黄彬琳')).toBeVisible()
  await expect(page.getByText('王沈翔')).toBeVisible()
  await expect(page.getByRole('heading', { name: '跟单工作在飞书多维表格完成' })).toHaveCount(0)
  await page.getByRole('button', { name: '申请权限' }).click()
  await expect(page.getByRole('radio', { name: /业务员/ })).toBeVisible()
  await page.getByRole('button', { name: '提交申请' }).click()
  await expect.poll(() => submitted).toEqual({ roleCode: 'sales' })
  await expect(page.getByText(/已提交「业务员」申请，正在等待处理/)).toBeVisible()
  await expect(page.getByRole('button', { name: '申请权限' })).toHaveCount(0)
})

test('keeps the duplicate menu inside the viewport and groups by the selected columns', async ({ page }) => {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          unionId: 'e2e-quoter-union',
          name: '测试报价员',
          enName: null,
          email: 'quoter@example.com',
          avatarUrl: null,
          roles: [{ code: 'quoter', name: '报价员' }],
        },
      }),
    })
  })
  await mockDataWorkspaceViews(page)
  await page.route('**/api/data/tables', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      tables: [{ category: '珍珠费表', total: 3, pending: 0, idField: '珍珠费ID', permissions: { canRead: true, canEdit: true, canManage: false } }],
    }),
  }))
  const extraColumns = Array.from({ length: 24 }, (_, index) => `备用列${index + 1}`)
  const columns = ['珍珠费ID', '商品名', '颜色', '整条单价', '图片', ...extraColumns]
  await page.route('**/api/data/tables/*/records?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        category: '珍珠费表',
        idField: '珍珠费ID',
        records: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            category: '珍珠费表',
            businessId: 'P-1',
            feishuRecordId: null,
            sourceVersion: 1,
            syncStatus: 'synced',
            lastSyncError: null,
            values: { 珍珠费ID: 'P-1', 商品名: '测试珍珠', 颜色: '白', 整条单价: '10' },
            images: [],
          },
          {
            id: '22222222-2222-4222-8222-222222222222',
            category: '珍珠费表',
            businessId: 'P-2',
            feishuRecordId: null,
            sourceVersion: 1,
            syncStatus: 'synced',
            lastSyncError: null,
            values: { 珍珠费ID: 'P-2', 商品名: '测试珍珠', 颜色: '白', 整条单价: '8' },
            images: [],
          },
          {
            id: '33333333-3333-4333-8333-333333333333',
            category: '珍珠费表',
            businessId: 'P-3',
            feishuRecordId: null,
            sourceVersion: 1,
            syncStatus: 'synced',
            lastSyncError: null,
            values: { 珍珠费ID: 'P-3', 商品名: '测试珍珠', 颜色: '黑', 整条单价: '9' },
            images: [],
          },
        ],
        columns,
        filterFields: [
          { label: '商品名', type: 'select', options: ['测试珍珠'] },
          { label: '颜色', type: 'select', options: ['白', '黑'] },
        ],
        page: 1,
        pageSize: 200,
        total: 3,
        hasMore: false,
      }),
    })
  })

  await page.goto('/data')
  await expect(page.getByRole('button', { name: '重复判断', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重复判断', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '选择重复判断列' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('并按这些列自动分成一组')).toHaveCount(0)
  await expect(dialog.getByText(/^当前：/)).toHaveCount(0)
  const box = await dialog.boundingBox()
  const viewport = page.viewportSize()
  expect(box).not.toBeNull()
  expect(viewport).not.toBeNull()
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1)
  expect(box!.height).toBeLessThanOrEqual(340)

  const menuBox = box!
  for (const name of ['分组', '修改日志', '字段配置', '新增']) {
    const target = page.getByRole('button', { name, exact: true })
    const targetBox = await target.boundingBox()
    const trigger = await page.getByRole('button', { name: '重复判断', exact: true }).boundingBox()
    if (!targetBox || !trigger || Math.abs(targetBox.y - trigger.y) > 8) continue
    const overlaps = menuBox.x < targetBox.x + targetBox.width
      && menuBox.x + menuBox.width > targetBox.x
      && menuBox.y < targetBox.y + targetBox.height
      && menuBox.y + menuBox.height > targetBox.y
    expect(overlaps, name).toBe(false)
  }

  await dialog.getByRole('button', { name: '商品名', exact: true }).click()
  await dialog.getByRole('button', { name: '颜色', exact: true }).click()
  await expect(page.getByRole('button', { name: '重复判断 · 2列' })).toBeVisible()
  await expect(dialog.getByText('当前：商品名、颜色')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '分组 · 2列' })).toBeVisible()
  await expect(page.getByLabel('已应用筛选和排序')).toContainText('暂无筛选或排序')
  const whiteGroup = page.getByRole('button', { name: '折叠分组测试珍珠 / 白' })
  const blackGroup = page.getByRole('button', { name: '折叠分组测试珍珠 / 黑' })
  await expect(whiteGroup).toBeVisible()
  await expect(blackGroup).toBeVisible()
  await expect(whiteGroup).toContainText('2')
  await expect(blackGroup).toContainText('1')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await whiteGroup.click()
  await expect(page.getByRole('button', { name: '展开分组测试珍珠 / 白' })).toBeVisible()
  await expect(page.getByText('P-1', { exact: true })).toHaveCount(0)
  await expect(page.getByText('P-3', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '分组 · 2列' }).click()
  const groupDialog = page.getByRole('dialog', { name: '选择分组字段' })
  await expect(groupDialog).toBeVisible()
  await expect(groupDialog.getByText('当前按「重复判断」已选的列自动分组')).toBeVisible()
  await expect(groupDialog.getByRole('button', { name: '取消分组' })).toHaveCount(0)
  await expect(groupDialog.getByRole('button', { name: '商品名', exact: true })).toHaveCount(0)
})
