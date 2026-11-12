import { expect, test } from '@playwright/test'

test('historical labor quoter note merges with current notes, survives refresh, and retries failed reads', async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  const note = {
    id: 'legacy-labor-quoter-note:local', authorUnionId: null, authorName: '历史资料',
    body: '工费不含厚金电镀费，等实际电镀出来再添加', commentType: 'quoter_note',
    sourceKey: 'legacy_labor_quoter_note', source: 'labor', createdAt: '', attachments: [], mentions: [],
  }
  const current = { ...note, id: 'current-note', authorUnionId: 'quoter', authorName: '当前报价员',
    body: '当前补充说明继续保留', sourceKey: null, createdAt: '2026-11-12T01:00:00Z' }
  let failed = false
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: {
    unionId: 'quoter', name: '当前报价员', roles: [{ code: 'quoter', name: '报价员' }],
  } } }))
  await page.route('**/api/labor-fee-confirmations/legacy-note', (route) => route.fulfill({ json: {
    id: 'local', feishuRecordId: 'legacy-note', productionQuoteId: 'pq', sku: 'GSN2584-14K-22-2.5U',
    legacyLaborId: 'old', laborStatus: '报价处理', laborType: '原始工费', contractStatus: '未下发',
    quantity: '30', material: 'S925', style: '吊坠', productionRequirements: '历史工费备注合并验收',
    quoter: { unionId: 'quoter', name: '当前报价员' }, productImages: [], packagingImages: [], logoImages: [], cadImages: [],
  } }))
  await page.route('**/api/labor-fee-confirmations/legacy-note/detail-rows**', (route) => route.fulfill({ json: { initialized: true, rows: [] } }))
  await page.route('**/api/labor-fee-confirmations/legacy-note/comments', (route) => route.fulfill(
    failed ? { status: 503, json: { error: 'service_unavailable' } } : { json: { comments: [note, current] } },
  ))
  await page.goto('/labor-fee/legacy-note')
  const panel = page.getByRole('complementary', { name: '评论区', exact: true })
  const card = panel.locator('article[data-comment-id="legacy-labor-quoter-note:local"]')
  await expect(card.getByText('历史工费单报价员备注', { exact: true })).toBeVisible()
  await expect(card.getByText('报价员备注', { exact: true })).toBeVisible()
  await expect(card.getByText(note.body, { exact: true })).toBeVisible()
  await expect(card.getByText('原填写时间未记录')).toBeVisible()
  await expect(panel.getByText(current.body)).toBeVisible()
  await card.click({ button: 'right' })
  await expect(page.getByRole('menu', { name: '评论操作' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: '设为仅自己可见' })).toHaveCount(0)
  const box = await card.boundingBox()
  expect(box!.width).toBeGreaterThan(200)
  expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await panel.screenshot({ path: testInfo.outputPath('historical-labor-note.png') })
  await page.reload()
  await expect(card).toHaveCount(1)
  await expect(card.getByText(note.body)).toBeVisible()
  failed = true
  await page.reload()
  await expect(panel.getByRole('button', { name: '重试加载', exact: true })).toBeVisible()
  failed = false
  await panel.getByRole('button', { name: '重试加载', exact: true }).click()
  await expect(card.getByText(note.body)).toBeVisible()
  await expect(card).toHaveCount(1)
})
