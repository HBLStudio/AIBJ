import { expect, type Page } from '@playwright/test'
import { test } from './wps-helper-fixture'
import { owner } from './test-record-scope-fixture'

test('an explicit owner test media page carries its range while the ordinary entry stays regular', async ({ page }) => {
  const state = await mobileFixture(page)
  expect(state.requests.every(url => !url.searchParams.has('scope'))).toBe(true)
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: {
    unionId: owner, name: '本人影像验收', roles: [{ code: 'order_follower', name: '跟单员' }],
  } } }))
  await page.goto('/production-orders?scope=test')
  await expect.poll(() => state.requests.at(-1)?.searchParams.get('scope')).toBe('test')
  const task = page.getByRole('link', { name: /提交大货影像/ }).first()
  await expect(task).toHaveAttribute('href', /scope=test/)
  await task.click()
  await page.getByRole('button', { name: '返回列表', exact: true }).click()
  await expect.poll(() => state.requests.at(-1)?.searchParams.get('scope')).toBe('test')
  await page.goto('/production-orders')
  await expect.poll(() => state.requests.at(-1)?.searchParams.has('scope')).toBe(false)
})

async function mobileFixture(page: Page, extraTasks = 0, admin = false, design = false) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    localStorage.setItem('e2e-user-agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile')
    localStorage.setItem('e2e-platform', 'iPhone')
    localStorage.setItem('e2e-touch-points', '5')
    Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => localStorage.getItem('e2e-user-agent') })
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'iPhone' })
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 })
  })
  const requests: URL[] = []
  const submissions: Array<{ body: unknown; mobileMarker: string | undefined }> = []
  const uploads: string[] = []
  const control = { fail: false, writes: 0, failUpload: false }
  const records = [
    { id: 'mobile-product', businessId: 'SC202610280001', sku: 'ZC02-P-1.5-5M', businessSku: 'BUSINESS-001', followerSku: 'ZC02-P-1.5-5M', mabangOrder: 'MB20261028', orderType: '大货', status: '待提交样品图', actions: ['submit_sample_photos'], productionRequirements: '925 银水波链，长五米', followerRequirements: '入库前卷好', image: null },
    { id: 'mobile-mold', businessId: 'SC202610280002', sku: 'MOLD-002', businessSku: 'MOLD-002', followerSku: null, mabangOrder: null, orderType: '大货', status: '待提交模具影像', actions: ['submit_mold_photos'], productionRequirements: '', followerRequirements: null, image: null },
  ]
  for (let index = 0; index < extraTasks; index++) records.push({ ...records[0], id: 'mobile-extra-' + index, businessId: 'SC20261028' + String(index + 1000), sku: 'MOBILE-EXTRA-' + index })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() !== 'GET') control.writes++
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'mobile-owner', name: '手机用户', grayEnabled: true, roles: admin ? [{ code: 'super_admin', name: '超级管理员' }] : design ? [{ code: 'design_dev', name: '设计开发' }] : [{ code: 'order_follower', name: '跟单员' }] } } })
    if (url.pathname === '/api/production-media-tasks') {
      requests.push(url)
      if (control.fail) return route.fulfill({ status: 503, json: { error: 'database_not_configured' } })
      const kind = url.searchParams.get('kind')
      const query = (url.searchParams.get('query') || '').toLowerCase()
      const selected = records.filter((record) => ['待提交样品图', '待提交模具影像'].includes(record.status) && (!kind || kind === 'all' || (kind === 'mold') === (record.status === '待提交模具影像')) && JSON.stringify(record).toLowerCase().includes(query))
      const currentPage = Number(url.searchParams.get('page') || '1')
      return route.fulfill({ json: { records: selected.slice((currentPage - 1) * 20, currentPage * 20).map((record) => ({ ...record, kind: record.status === '待提交模具影像' ? 'mold' : 'product' })), total: selected.length, page: currentPage, pageSize: 20 } })
    }
    if (url.pathname.endsWith('/actions')) {
      submissions.push({ body: request.postDataJSON(), mobileMarker: request.headers()['x-aibj-mobile-production'] })
      const submitted = records.find((item) => url.pathname.includes('/' + item.id + '/') || url.pathname.includes('/' + item.businessId + '/'))
      if (submitted) { submitted.status = submitted.status === '待提交模具影像' ? '待确认模具影像' : '待确认样品'; submitted.actions = [] }
      return route.fulfill({ json: { id: submitted?.id } })
    }
    if (request.method() === 'PATCH') {
      uploads.push(request.postData() || '')
      if (control.failUpload) return route.abort('internetdisconnected')
    }
    const record = records.find((item) => url.pathname.endsWith('/' + item.id) || url.pathname.endsWith('/' + item.businessId))
    if (record) return route.fulfill({ json: { ...record, feishuRecordId: null, createMethod: 'manual', createMethodLabel: '人工创建', cadResult: '可生产', sampleResult: null, remakeResult: null, shipped: null, voidStatus: null, voided: false, complete: false, handler: { unionId: 'mobile-owner', name: '手机用户' }, salesperson: { unionId: 'mobile-owner', name: '手机用户' }, payload: {}, syncStatus: 'local_only', cadImages: [], productImages: [], sampleImages: [], moldImages: [], canEditSalesFields: false, canEditFollowerFields: false, cadConfirmedAt: null, sampleConfirmedAt: null, sampleReturnedAt: null, workflowEvents: [] } })
    return route.fulfill({ json: { records: [], comments: [], notifications: [], unreadCount: 0, users: [] } })
  })
  await page.goto('/production-orders')
  await expect(page.getByRole('heading', { name: '待提交影像', exact: true })).toBeVisible({ timeout: 15000 })
  return { requests, control, submissions, uploads }
}

test('phone production opens personal media cards with search and direct capture', async ({ page }, testInfo) => {
  const state = await mobileFixture(page)
  await expect(page.getByRole('heading', { name: '待提交影像', exact: true })).toBeVisible({ timeout: 5000 })
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect.poll(() => state.requests.at(-1)?.searchParams.get('kind')).toBe('all')
  const search = page.getByRole('searchbox', { name: '搜索影像任务' })
  for (const query of ['ZC02-P-1.5-5M', 'BUSINESS-001', 'SC202610280001', 'MB20261028', '水波链']) {
    await search.fill(query)
    await expect(page.getByRole('link', { name: /提交大货影像/ })).toHaveCount(1)
    await expect(page.getByRole('link', { name: /提交版种影像/ })).toHaveCount(0)
    await expect.poll(() => state.requests.at(-1)?.searchParams.get('query')).toBe(query)
    if (query === 'ZC02-P-1.5-5M') await expect(page.getByRole('status')).toContainText('共 1 条待提交影像')
  }
  await page.getByRole('button', { name: '清空搜索' }).click()
  await expect(page.getByRole('link', { name: /提交版种影像/ })).toHaveCount(1)
  await page.getByRole('button', { name: '版种影像', exact: true }).click()
  await expect(page.getByRole('link', { name: /提交大货影像/ })).toHaveCount(0)
  await expect.poll(() => state.requests.at(-1)?.searchParams.get('kind')).toBe('mold')
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.screenshot({ path: testInfo.outputPath('mobile-media-tasks.png'), fullPage: true })
  await page.getByRole('link', { name: /提交版种影像/ }).click()
  await expect(page.getByRole('button', { name: '拍照打开相机' })).toBeVisible()
  await expect(page.getByRole('button', { name: '拍视频打开摄像机' })).toBeVisible()
  await expect(page.getByRole('img', { name: '当前生产单链接二维码' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '提交', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '返回列表' }).click()
  await expect(page.getByRole('button', { name: '版种影像', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(state.control.writes).toBe(0)
})

test('phone media search empty and failed refresh have recoverable states', async ({ page }) => {
  const state = await mobileFixture(page)
  await expect(page.getByRole('heading', { name: '待提交影像', exact: true })).toBeVisible({ timeout: 5000 })
  await page.getByRole('searchbox', { name: '搜索影像任务' }).fill('找不到的生产单')
  await expect(page.getByText('没有匹配的影像任务', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '清空搜索' }).click()
  await expect(page.getByRole('link', { name: /提交大货影像/ })).toHaveCount(1)
  state.control.fail = true
  await page.getByRole('button', { name: '刷新影像任务' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('link', { name: /提交大货影像/ })).toHaveCount(1)
  state.control.fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(state.control.writes).toBe(0)
})

test('phone media pagination retries a failed page without losing loaded tasks', async ({ page }) => {
  const state = await mobileFixture(page, 23)
  const cards = page.getByRole('list', { name: '影像任务列表' }).getByRole('listitem')
  await expect(cards).toHaveCount(20)
  state.control.fail = true
  await page.getByRole('button', { name: '加载更多' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(cards).toHaveCount(20)
  await expect(page.getByRole('button', { name: '加载更多' })).toBeDisabled()
  state.control.fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(cards).toHaveCount(25)
  await expect(page.getByRole('button', { name: '加载更多' })).toHaveCount(0)
  await expect.poll(() => state.requests.at(-1)?.searchParams.get('page')).toBe('2')
  expect(state.control.writes).toBe(0)
})

test('phone media search waits for Chinese composition and clears failed filter results', async ({ page }) => {
  const state = await mobileFixture(page)
  const search = page.getByRole('searchbox', { name: '搜索影像任务' })
  await expect(page.getByRole('link', { name: /提交大货影像/ })).toHaveCount(1)
  const before = state.requests.length
  await search.dispatchEvent('compositionstart')
  await search.fill('水波链')
  await page.waitForTimeout(350)
  expect(state.requests.length).toBe(before)
  await search.dispatchEvent('compositionend')
  await expect.poll(() => state.requests.at(-1)?.searchParams.get('query')).toBe('水波链')
  await expect(page.getByRole('link', { name: /提交大货影像/ })).toHaveCount(1)
  state.control.fail = true
  await page.getByRole('button', { name: '版种影像', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('link', { name: /提交大货影像/ })).toHaveCount(0)
  expect(state.control.writes).toBe(0)
})

test('phone media search runs when the keyboard closes during composition', async ({ page }) => {
  const state = await mobileFixture(page)
  const search = page.getByRole('searchbox', { name: '搜索影像任务' })
  const before = state.requests.length
  await search.dispatchEvent('compositionstart')
  await search.evaluate((element) => { (element as HTMLInputElement).value = 'GKN303' })
  await page.waitForTimeout(350)
  expect(state.requests.length).toBe(before)
  await search.press('Tab')
  await expect.poll(() => state.requests.at(-1)?.searchParams.get('query')).toBe('GKN303')
  await expect(page.getByText('没有匹配的影像任务', { exact: true })).toBeVisible()
  expect(state.control.writes).toBe(0)
})

test('mobile administrator header and capture controls fit a 320px phone', async ({ page }, testInfo) => {
  await mobileFixture(page, 0, true)
  await page.setViewportSize({ width: 320, height: 740 })
  for (const name of ['打开工作台导航', '身份切换', '通知', '查看完整身份', '刷新影像任务']) {
    const button = page.getByRole('button', { name, exact: true })
    await expect(button).toBeInViewport({ ratio: 1 })
    await button.click({ trial: true })
  }
  await expect(page.getByRole('link', { name: /提交大货影像/ })).toBeVisible()
  const overflow = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((element) => element.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map((element) => ({ name: element.getAttribute('aria-label') || element.tagName, right: element.getBoundingClientRect().right })))
  expect(overflow).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByRole('link', { name: /提交大货影像/ }).click()
  for (const name of ['拍照打开相机', '拍视频打开摄像机', '提交']) {
    const button = page.getByRole('button', { name, exact: true })
    await button.scrollIntoViewIfNeeded()
    await expect(button).toBeInViewport({ ratio: 1 })
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('mobile-capture-320.png'), fullPage: true })
})

for (const [kind, action] of [
  ['版种', 'submit_mold_photos'],
  ['大货', 'submit_sample_photos'],
] as const) {
  test(`phone ${kind} media capture submits with a photo when video is omitted`, async ({ page }) => {
    const state = await mobileFixture(page)
    await page.getByRole('link', { name: new RegExp(`提交${kind}影像`) }).click()
    const submit = page.getByRole('button', { name: '提交', exact: true })
    await expect(submit).toBeDisabled()
    await page.getByLabel(`拍摄${kind}照片`).setInputFiles({ name: `${kind}-photo.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from('photo') })
    await expect(submit).toBeEnabled()
    await submit.click()
    await expect.poll(() => state.submissions).toEqual([{ body: { action }, mobileMarker: '1' }])
    expect(state.uploads.join('')).toContain(`${kind}-photo.jpg`)
    expect(state.uploads.join('')).not.toContain('video')
    await page.getByRole('button', { name: '返回列表', exact: true }).click()
    await expect(page.getByRole('link', { name: new RegExp(`提交${kind}影像`) })).toHaveCount(0)
  })
}

test('phone capture distinguishes selected files from submission and retries a network failure', async ({ page }, testInfo) => {
  const state = await mobileFixture(page)
  await expect(page.getByRole('note')).toContainText('不包含全部生产单')
  await page.getByRole('link', { name: /提交版种影像/ }).click()
  await page.getByLabel('拍摄版种照片').setInputFiles({ name: 'retry-photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('photo') })
  await page.getByLabel('拍摄版种视频').setInputFiles({ name: 'retry-video.mp4', mimeType: 'video/mp4', buffer: Buffer.from('video') })
  await expect(page.getByText('已选择 · 待提交', { exact: true })).toHaveCount(2)
  await expect(page.getByText(/选择完成，尚未提交/)).toBeVisible()
  expect(state.uploads).toHaveLength(0)
  state.control.failUpload = true
  await page.getByRole('button', { name: '提交', exact: true }).click()
  await expect(page.getByText('结果待确认 · 文件已保留', { exact: true })).toHaveCount(2)
  await expect(page.getByRole('button', { name: '重试上传', exact: true })).toBeVisible()
  expect(state.submissions).toHaveLength(0)
  await page.screenshot({ path: testInfo.outputPath('mobile-upload-retry.png'), fullPage: true })
  state.control.failUpload = false
  await page.getByRole('button', { name: '重试上传', exact: true }).click()
  await expect.poll(() => state.submissions.length).toBe(1)
  expect(state.uploads).toHaveLength(2)
  expect(state.uploads[1]).toContain('retry-photo.jpg')
  expect(state.uploads[1]).toContain('retry-video.mp4')
})

for (const kind of ['大货', '版种']) {
  test(`phone ${kind} capture accepts over ten photos and a video larger than 16MB`, async ({ page }) => {
    const state = await mobileFixture(page)
    await page.getByRole('link', { name: new RegExp(`提交${kind}影像`) }).click()
    const submit = page.getByRole('button', { name: '提交', exact: true })
    await page.getByLabel(`从相册选择${kind}照片或视频`).setInputFiles(
      Array.from({ length: 11 }, (_, index) => ({ name: `unlimited-${index}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from('photo') })),
    )
    await expect(page.getByText('视频可选', { exact: true })).toBeVisible()
    await expect(submit).toBeEnabled()
    await page.getByLabel(`拍摄${kind}视频`).setInputFiles({ name: 'large-video.mov', mimeType: 'video/quicktime', buffer: Buffer.alloc(16 * 1024 * 1024 + 1, 7) })
    await expect(page.getByText('已添加 12 个文件', { exact: true })).toBeVisible()
    await expect(submit).toBeEnabled()
    await submit.click()
    await expect.poll(() => state.submissions.length).toBe(1)
    expect(state.uploads.length).toBe(1)
    expect(state.uploads[0].includes('unlimited-10.jpg')).toBe(true)
    expect(state.uploads[0].includes('large-video.mov')).toBe(true)
    expect(state.submissions[0].body).toEqual({ action: kind === '版种' ? 'submit_mold_photos' : 'submit_sample_photos' })
  })
}

test('design developer opens assigned phone mold and product capture workspaces', async ({ page }, info) => {
  await mobileFixture(page, 0, false, true)
  await page.getByRole('link', { name: /提交版种影像/ }).click()
  await expect(page.getByRole('button', { name: '拍照打开相机' })).toBeVisible()
  await expect(page.getByRole('button', { name: '拍视频打开摄像机' })).toBeVisible()
  await expect(page.getByRole('button', { name: '提交', exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('design-mold-mobile.png'), fullPage: true })
  await page.goto('/production-orders')
  await page.getByRole('link', { name: /提交大货影像/ }).click()
  await expect(page.getByRole('button', { name: '拍照打开相机' })).toBeVisible()
  await expect(page.getByRole('button', { name: '拍视频打开摄像机' })).toBeVisible()
})
