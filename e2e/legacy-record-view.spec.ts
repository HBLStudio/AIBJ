import { expect, test } from '@playwright/test'

test.beforeEach(async ({ context }) => {
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: { unionId: 'union-test', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }] } } }))
})

for (const kind of ['quote', 'labor']) {
  test(`${kind} old detail opens without OAuth and preserves historical values, text and readonly behavior`, async ({ page }, testInfo) => {
    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    await page.route(`**/api/legacy-records/${kind}/recTest`, (route) => route.fulfill({ json: {
      kind, recordId: 'recTest', fields: [
        { label: 'SKU', value: '0' }, { label: '最终价格', value: '3.547' }, { label: '下单数量', value: '0' },
        { label: kind === 'labor' ? '历史工费单报价员备注' : '报价员备注', value: '第一行原文\n第二行原文' },
        { label: '生产要求', value: '正常字号阅读，保留全部生产要求。'.repeat(30) },
        { label: '历史保存资料', children: [{ label: '银价', value: '0' }, { label: '石头明细', children: [{ label: '第1项', children: [{ label: '单价', value: '360' }] }] }] },
      ], images: [],
    } }))
    await page.goto(`/legacy-record/${kind}/recTest`)
    await expect(page.getByRole('heading', { name: kind === 'labor' ? '历史工费资料' : '历史报价资料' })).toBeVisible()
    await expect(page.getByText('3.547', { exact: true })).toBeVisible()
    await expect(page.getByText('第一行原文\n第二行原文', { exact: true })).toBeVisible()
    await expect(page.getByText('360', { exact: true })).toBeVisible()
    await expect(page.locator('input,textarea,select,[contenteditable=true]')).toHaveCount(0)
    expect(requests.some((url) => /\/api\/auth\/feishu|open\.feishu/.test(url))).toBe(false)
    const auth = requests.findIndex(url => url.endsWith('/api/auth/me'))
    const record = requests.findIndex(url => url.endsWith(`/api/legacy-records/${kind}/recTest`))
    expect(auth).toBeGreaterThanOrEqual(0)
    expect(record).toBeGreaterThan(auth)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('historical-record-normal-size.png'), fullPage: true })
  })
}

test('old view failure can retry, then removes data after login or permissions are lost', async ({ page }) => {
  let mode = 'error'
  await page.route('**/api/legacy-records/labor/recTest', (route) => route.fulfill({ status: mode === 'ok' ? 200 : mode === 'denied' ? 403 : 502,
    json: mode === 'ok' ? { kind: 'labor', recordId: 'recTest', fields: [{ label: 'SKU', value: '仅本人资料' }], images: [] }
      : { error: mode === 'denied' ? '当前身份已不能查看这条旧记录。' : '旧资料暂时无法读取，请重试。' },
  }))
  await page.goto('/legacy-record/labor/recTest')
  await expect(page.getByRole('alert')).toContainText('重试')
  mode = 'ok'; await page.getByRole('button', { name: '重新读取' }).click()
  await expect(page.getByText('仅本人资料', { exact: true })).toBeVisible()
  mode = 'denied'; await page.getByRole('button', { name: '重新读取' }).click()
  await expect(page.getByRole('alert')).toContainText('不能查看')
  await expect(page.getByText('仅本人资料', { exact: true })).toHaveCount(0)
})

test('historical image is read through the same record gateway and supports original-size preview', async ({ page }) => {
  await page.route('**/api/legacy-records/labor/recTest', (route) => route.fulfill({ json: { kind: 'labor', recordId: 'recTest', fields: [], images: [{ label: '产品图', name: '旧产品.png', fileToken: 'test-image' }] } }))
  await page.route('**/api/legacy-records/labor/recTest/images/test-image?*', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') }))
  await page.goto('/legacy-record/labor/recTest')
  await page.getByRole('button', { name: '查看产品图：旧产品.png' }).click()
  await expect(page.getByRole('dialog', { name: '旧产品.png' })).toBeVisible()
  await expect.poll(() => page.getByRole('dialog').locator('img').evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBe(1)
  await page.getByRole('button', { name: '关闭图片' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('image read failure preserves the readonly record and allows a protected retry', async ({ page }) => {
  let available = false
  await page.route('**/api/legacy-records/labor/recTest', (route) => route.fulfill({ json: { kind: 'labor', recordId: 'recTest', fields: [{ label: 'SKU', value: '图片失败仍保留资料' }], images: [{ label: '产品图', name: '旧图.png', fileToken: 'test-image' }] } }))
  await page.route('**/api/legacy-records/labor/recTest/images/test-image?*', (route) => available
    ? route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') })
    : route.fulfill({ status: 403, json: { error: '图片暂不可读取' } }))
  await page.goto('/legacy-record/labor/recTest')
  await expect(page.getByRole('alert')).toContainText('图片读取失败')
  await expect(page.getByText('图片失败仍保留资料', { exact: true })).toBeVisible()
  available = true
  await page.getByRole('button', { name: '重试图片' }).click()
  await expect.poll(() => page.getByRole('img', { name: '旧图.png' }).evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBe(1)
})

test('quote link preserves dialog and new-tab preferences while using the logged-in record viewer', async ({ page, context }, testInfo) => {
  const legacyId = 'recTest'
  await context.route('**/api/quotes/events', (route) => route.fulfill({ contentType: 'text/event-stream', body: '' }))
  await context.route('**/api/quotes?*', (route) => route.fulfill({ json: {
    quotes: [{ localId: 'local-test', feishuRecordId: 'test-id', item: '测试产品', material: 'S925', style: '戒指', status: '业务确认', customer: '测试客户', description: '测试资料', legacySystemId: legacyId, legacyQuoteUrl: `/legacy-record/quote/${legacyId}` }],
    total: 1, summary: { all: 1, businessConfirmation: 1, quoteReview: 0, approved: 0, returned: 0 },
  } }))
  await context.route('**/api/legacy-records/quote/recTest', (route) => route.fulfill({ json: { kind: 'quote', recordId: legacyId, fields: [{ label: 'SKU', value: '旧资料查看成功' }], images: [] } }))
  await page.goto('/quotes')
  await page.getByRole('link', { name: legacyId, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: `旧系统报价 · ${legacyId}` })
  await expect(dialog).toBeVisible()
  await expect(dialog.frameLocator('iframe').getByText('旧资料查看成功', { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('historical-record-dialog-normal-size.png') })
  await expect(dialog.locator('iframe')).toHaveCSS('min-width', '0px')
  const [opened] = await Promise.all([context.waitForEvent('page'), dialog.getByRole('link', { name: '在新标签页打开旧系统记录' }).click()])
  await expect(opened.getByText('旧资料查看成功', { exact: true })).toBeVisible()
  await opened.close()
  await dialog.getByRole('button', { name: '关闭旧系统记录' }).click()
  await page.evaluate(() => localStorage.setItem('aibj.operation-settings.v1', JSON.stringify({ openLegacyRecordsInDialog: false })))
  await page.reload()
  const link = page.getByRole('link', { name: legacyId, exact: true })
  await expect(link).toHaveAttribute('target', '_blank')
  const [direct] = await Promise.all([context.waitForEvent('page'), link.click()])
  await expect(direct.getByText('旧资料查看成功', { exact: true })).toBeVisible()
  await direct.close()
})
