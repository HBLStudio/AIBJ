import { expect, test } from '@playwright/test'
import { mockQuoteListStream } from './quoteListStreamFixture'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

const quote = {
  recordScope: 'regular', feishuRecordId: 'rec-background', localId: 'local-background',
  item: '后台更新测试戒指', customer: '原客户', sku: 'BACKGROUND-1', style: '戒指', material: 'S925',
  status: '业务确认', amount: '¥100.00', image: null, recognitionStatus: '识别成功',
  submittedAt: '2026-11-16T01:00:00.000Z', orderStatus: '未下生产单', hasProductionOrder: false,
  salesperson: '测试业务员', salespersonUnionId: 'stream-sales-union', quoterUnionId: 'quoter-union',
  description: '后台更新时保持当前列表',
}

function payload(customer = '原客户') {
  return {
    quotes: [{ ...quote, customer }], total: 21,
    summary: { all: 21, businessConfirmation: 21, quoteReview: 0, approved: 0, returned: 0 },
  }
}

test('ordinary background updates retain rows, counts, selection and table position while rechecking', async ({ page }, info) => {
  let requests = 0
  let hold = false
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await mockQuoteListStream(page, async route => {
    requests += 1
    if (hold) await held
    await route.fulfill({ json: payload(hold ? '更新后的客户' : '原客户') })
  })
  try {
    await page.goto('/quotes')
    await expect(page.getByText('原客户', { exact: true })).toBeVisible()
    await page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true }).check()
    const tableTop = (await page.getByRole('table').boundingBox())!.y
    const baseline = requests
    hold = true
    await page.evaluate(updated => window.__quoteStream.emit({
      recordId: updated.feishuRecordId, localId: updated.localId, action: 'updated', quote: updated,
    }), { ...quote, customer: '事件中的客户' })
    await expect.poll(() => requests).toBe(baseline + 1)
    await expect(page.getByText('原客户', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '全部 21', exact: true })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true })).toBeChecked()
    await expect(page.getByText('正在加载报价列表...', { exact: true })).toHaveCount(0)
    expect((await page.getByRole('table').boundingBox())!.y).toBe(tableTop)
    await page.screenshot({ path: info.outputPath('后台更新期间保留列表.png') })
    release()
    await expect(page.getByText('更新后的客户', { exact: true })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true })).toBeChecked()
    expect(requests).toBe(baseline + 1)
  } finally { release() }
})

test('ordinary updates retain valid selections accumulated across pages', async ({ page }) => {
  let hold = false
  let requests = 0
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const second = { ...quote, feishuRecordId: 'rec-second', localId: 'local-second', customer: '第二页客户' }
  await mockQuoteListStream(page, async route => {
    requests += 1
    const secondPage = new URL(route.request().url()).searchParams.get('page') === '2'
    if (hold) await held
    await route.fulfill({ json: { ...payload(), quotes: [secondPage ? second : quote] } })
  })
  try {
    await page.goto('/quotes')
    await expect(page.getByText('原客户', { exact: true })).toBeVisible()
    await page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true }).check()
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await expect(page.getByText('第二页客户', { exact: true })).toBeVisible()
    await page.getByRole('checkbox', { name: '选择报价 rec-second', exact: true }).check()
    await page.getByRole('button', { name: '上一页', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true })).toBeChecked()
    const baseline = requests
    hold = true
    await page.evaluate(row => window.__quoteStream.emit({ action: 'updated', quote: row }), second)
    await expect.poll(() => requests).toBe(baseline + 1)
    await expect(page.getByText('已选择 2 条', { exact: true })).toBeVisible()
    release()
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: '选择报价 rec-second', exact: true })).toBeChecked()
    await expect(page.getByText('已选择 2 条', { exact: true })).toBeVisible()
  } finally { release() }
})

test('continuous background messages finish one pending read and coalesce one follow-up', async ({ page }) => {
  let requests = 0
  let baseline: number | null = null
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await mockQuoteListStream(page, async route => {
    const number = ++requests
    if (baseline !== null && number === baseline + 1) await held
    await route.fulfill({ json: payload(baseline === null ? '原客户' : number === baseline + 1 ? '当前读取完成' : '最新客户') }).catch(() => undefined)
  })
  try {
    await page.goto('/quotes')
    await expect(page.getByText('原客户', { exact: true })).toBeVisible()
    await page.clock.install()
    baseline = requests
    await page.evaluate(() => window.__quoteStream.emit({ recordId: 'new-record', action: 'created' }))
    await page.clock.runFor(100)
    await expect.poll(() => requests).toBe(baseline + 1)
    await page.evaluate(() => {
      for (let i = 0; i < 20; i += 1) window.__quoteStream.emit({ recordId: `other-${i}`, action: 'updated' })
    })
    await page.clock.runFor(200)
    expect(requests).toBe(baseline + 1)
    await expect(page.getByText('原客户', { exact: true })).toBeVisible()
    release()
    await expect(page.getByText('当前读取完成', { exact: true })).toBeVisible()
    await page.clock.runFor(100)
    await expect(page.getByText('最新客户', { exact: true })).toBeVisible()
    expect(requests).toBe(baseline + 2)
  } finally { release() }
})

test('background failure retains verified rows and selection until retry succeeds', async ({ page }) => {
  let fail = false
  let retried = false
  await mockQuoteListStream(page, async route => {
    await route.fulfill(fail ? { status: 503, json: { error: 'quote_list_unavailable' } } : { json: payload(retried ? '重试后的客户' : '原客户') })
  })
  await page.goto('/quotes')
  await expect(page.getByText('原客户', { exact: true })).toBeVisible()
  await page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true }).check()
  fail = true
  await page.evaluate(updated => window.__quoteStream.emit({ recordId: updated.feishuRecordId, action: 'updated', quote: updated }), quote)
  await expect(page.getByRole('alert')).toContainText('已保留上次成功加载的数据')
  await expect(page.getByText('原客户', { exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true })).toBeChecked()
  fail = false
  retried = true
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('重试后的客户', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true })).toBeChecked()
})

for (const status of [401, 403]) {
  test(`background authorization failure ${status} removes previously shown rows and selections`, async ({ page }) => {
    let refused = false
    await mockQuoteListStream(page, async route => {
      await route.fulfill(refused
        ? { status, json: { error: status === 401 ? 'unauthenticated' : 'test_record_scope_forbidden', requestId: 'background-denied' } }
        : { json: payload() })
    })
    await page.goto('/quotes')
    await expect(page.getByText('原客户', { exact: true })).toBeVisible()
    await page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true }).check()
    refused = true
    await page.evaluate(() => window.__quoteStream.emit({ recordId: 'new-record', action: 'created' }))
    await expect(page.getByText('原客户', { exact: true })).toHaveCount(0)
    await expect(page.getByText(/已选择 \d+ 条/)).toHaveCount(0)
    if (status === 401) {
      await expect(page.getByRole('dialog', { name: '登录已失效', exact: true })).toContainText('background-denied')
      await expect(page.getByRole('menuitem', { name: '导出所选报价 Excel', exact: true, includeHidden: true })).toBeDisabled()
      await expect(page.getByRole('menuitem', { name: '自定义导出', exact: true, includeHidden: true })).toBeDisabled()
      return
    }
    const menu = await openWorkspaceOperationMenu(page, '导出')
    await expect(menu.getByRole('menuitem', { name: '导出所选报价 Excel', exact: true })).toBeDisabled()
    await expect(menu.getByRole('menuitem', { name: '自定义导出', exact: true })).toBeDisabled()
  })
}

test('scope invalidation immediately hides old data and rejects a late background response', async ({ page }) => {
  let requests = 0
  let baseline: number | null = null
  let releaseOld!: () => void
  let releaseCurrent!: () => void
  const oldHeld = new Promise<void>(resolve => { releaseOld = resolve })
  const currentHeld = new Promise<void>(resolve => { releaseCurrent = resolve })
  await mockQuoteListStream(page, async route => {
    const number = ++requests
    if (baseline !== null && number === baseline + 1) await oldHeld
    if (baseline !== null && number >= baseline + 2) await currentHeld
    await route.fulfill({ json: baseline !== null && number >= baseline + 2
      ? { ...payload(), quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }
      : payload() }).catch(() => undefined)
  })
  try {
    await page.goto('/quotes')
    await expect(page.getByText('原客户', { exact: true })).toBeVisible()
    await page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true }).check()
    baseline = requests
    await page.evaluate(updated => window.__quoteStream.emit({ recordId: updated.feishuRecordId, action: 'updated', quote: updated }), quote)
    await expect.poll(() => requests).toBe(baseline + 1)
    await page.evaluate(() => window.__quoteStream.scopeChanged())
    await expect(page.getByText('原客户', { exact: true })).toHaveCount(0)
    await expect(page.getByText(/已选择 \d+ 条/)).toHaveCount(0)
    await expect.poll(() => requests).toBe(baseline + 2)
    releaseOld()
    await expect(page.getByText('正在加载报价列表...', { exact: true })).toBeVisible()
    await expect(page.getByText('原客户', { exact: true })).toHaveCount(0)
    releaseCurrent()
    await expect(page.getByText('当前没有符合条件的报价记录。', { exact: true })).toBeVisible()
  } finally { releaseOld(); releaseCurrent() }
})

for (const action of ['deleted', 'reassigned', 'submitted'] as const) {
  test(`${action} invalidates only the affected row and selection while verifying the list`, async ({ page }) => {
    let hold = false
    let requests = 0
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const other = { ...quote, feishuRecordId: 'rec-safe', localId: 'local-safe', customer: '保留客户', sku: 'BACKGROUND-2' }
    await mockQuoteListStream(page, async route => {
      requests += 1
      if (hold) await held
      await route.fulfill({ json: { ...payload(), quotes: hold ? [other] : [quote, other], total: hold ? 1 : 2 } })
    })
    try {
      await page.goto('/quotes')
      await expect(page.getByText('原客户', { exact: true })).toBeVisible()
      if (action === 'submitted') {
        await page.getByRole('button', { name: '业务确认 21', exact: true }).click()
        await expect(page.getByText('原客户', { exact: true })).toBeVisible()
      }
      await page.getByRole('checkbox', { name: '选择报价 rec-background', exact: true }).check()
      await page.getByRole('checkbox', { name: '选择报价 rec-safe', exact: true }).check()
      const baseline = requests
      hold = true
      await page.evaluate(({ row, action }) => window.__quoteStream.emit({
        recordId: row.feishuRecordId, localId: row.localId, action,
        ...(action === 'deleted' ? {} : { quote: action === 'submitted'
          ? { ...row, status: '报价审核' } : { ...row, quoterUnionId: 'reassigned-quoter' } }),
      }), { row: quote, action })
      await expect.poll(() => requests).toBe(baseline + 1)
      await expect(page.getByText('原客户', { exact: true })).toHaveCount(0)
      await expect(page.getByText('保留客户', { exact: true })).toBeVisible()
      await expect(page.getByRole('checkbox', { name: '选择报价 rec-safe', exact: true })).toBeChecked()
      await expect(page.getByText(/^已选择 1 条(?:（(?:当前页|全部|含其他页)）)?$/)).toBeVisible()
      release()
      await expect(page.getByText('保留客户', { exact: true })).toBeVisible()
    } finally { release() }
  })
}

test('stream readiness rechecks a list read started before the visibility snapshot', async ({ page }) => {
  let requests = 0
  let ready = false
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await mockQuoteListStream(page, async route => {
    requests += 1
    const beforeReady = !ready
    if (beforeReady) await held
    await route.fulfill({ json: payload(beforeReady ? '过期客户' : '握手后的客户') }).catch(() => undefined)
  })
  try {
    await page.goto('/quotes')
    await expect.poll(() => requests).toBeGreaterThan(0)
    await expect.poll(() => page.evaluate(() => window.__quoteStream.active)).toBe(1)
    const baseline = requests
    ready = true
    await page.evaluate(() => window.__quoteStream.ready())
    await expect(page.getByText('握手后的客户', { exact: true })).toBeVisible()
    release()
    await expect(page.getByText('过期客户', { exact: true })).toHaveCount(0)
    expect(requests).toBe(baseline + 1)
  } finally { release() }
})
