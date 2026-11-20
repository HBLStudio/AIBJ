import { expect, test, type Page } from '@playwright/test'
import { calculateQuoteCost } from '../shared/quote-calculation'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

async function mockSave(page: Page, scope: 'quotes' | 'labor-fee-confirmations') {
  const state = { customer: '原客户', quantity: '80', fail: true, writes: 0, hold: null as Promise<void> | null }
  const calculation = calculateQuoteCost('S925', { 材质: 'S925', 款式: '石位链-项链' }, [])
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'ui-quoter', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } })
    if (path.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (path === `/api/${scope}/ui-save-record`) {
      if (request.method() === 'PATCH' || request.method() === 'PUT') {
        state.writes++
        if (state.hold) await state.hold
        if (state.fail) return route.fulfill({ status: 400, json: { error: 'quote_field_invalid', details: '本次保存未完成，请重试。' } })
        const input = request.postDataJSON()
        state.customer = input.customer ?? input.fields?.客户名称 ?? state.customer
        state.quantity = input.fields?.下单数量 ?? state.quantity
      }
      return route.fulfill({ json: scope === 'quotes' ? {
        localId: 'ui-save-record', feishuRecordId: 'ui-save-record', item: '回归项链',
        sku: 'UI-SAVE-1', material: 'S925', style: '石位链-项链', customer: state.customer,
        description: '项链描述', status: '报价审核', canEdit: true, image: null, images: [], calculation,
        recognitionResult: JSON.stringify({ 规格: '链长16cm', 品质要求: '普通品质', 倒模重量: '3' }),
      } : {
        id: 'ui-save-record', feishuRecordId: 'ui-save-record', sku: 'UI-SAVE-1', customerName: state.customer,
        material: 'S925', style: '石位链-项链', laborType: '原始工费', laborStatus: '报价处理',
        contractStatus: '未下发', syncStatus: 'synced', quoter: { unionId: 'ui-quoter', name: '测试报价员' },
        quantity: state.quantity, quoteQuantity: state.quantity,
        productImages: [], packagingImages: [], logoImages: [], cadImages: [],
      } })
    }
    if (path.endsWith('/pricing-inputs')) return route.fulfill({ json: {
      calculation, canEdit: true, canEditLinks: true, links: [], showLinks: true,
      showSilverPrice: true, semiFinishedWeight: '', silverPrice: '13', silverPriceSource: 'auto',
      goldPrice: '', quoteQuantity: '', activeSilverPrice: { price: '13' },
    } })
    if (path.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [], calculation } })
    if (path === '/api/workflow/next') return route.fulfill({ json: { recordId: null } })
    return route.fulfill({ json: { records: [], comments: [], active: null, periods: [] } })
  })
  return state
}

test('labor quantity stays cleared after saving and submitting into read-only review', async ({ page }) => {
  const state = await mockSave(page, 'labor-fee-confirmations')
  state.fail = false
  let actions = 0
  await page.route('**/api/labor-fee-confirmations/ui-save-record/actions', async route => {
    expect(route.request().postDataJSON().action).toBe('submit_review')
    actions++
    return route.fulfill({ json: { ok: true, status: '老板审核' } })
  })
  await page.goto('/labor-fee/ui-save-record')
  const product = page.locator('#labor-product-info')
  await expect(product.getByLabel('下单数量', { exact: true })).toHaveValue('80')
  await product.getByLabel('下单数量', { exact: true }).fill('')
  await product.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('status', { name: '保存状态', exact: true })).toContainText('已保存到系统')
  expect(state.quantity).toBe('')
  await product.getByRole('button', { name: '提交审核', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '提交审核已完成' })).toBeVisible()
  await expect(product.getByLabel('下单数量', { exact: true })).toHaveCount(0)
  const quantity = product.locator('label').filter({ has: page.getByText('下单数量', { exact: true }) })
  await expect(quantity).toHaveText('下单数量—')
  expect(actions).toBe(1)
})

for (const scope of ['quotes', 'labor-fee-confirmations'] as const) {
  test(`${scope}: original save entry reports dirty, pending, failure and successful retry`, async ({ page }, testInfo) => {
    const state = await mockSave(page, scope)
    await page.goto(scope === 'quotes' ? '/quotes/ui-save-record' : '/labor-fee/ui-save-record')
    const field = page.getByLabel('客户名称', { exact: true })
    await field.fill('新客户')
    const feedback = page.getByRole('status', { name: '保存状态', exact: true })
    await expect(feedback).toContainText('有未保存修改')
    let release = () => {}
    state.hold = new Promise<void>((resolve) => { release = resolve })
    try {
      await page.getByRole('button', { name: '保存', exact: true }).click()
      await expect(feedback).toContainText('保存中')
    } finally {
      state.hold = null
      release()
    }
    await expect(feedback).toContainText('保存未完成')
    await expect(field).toHaveValue('新客户')
    state.fail = false
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect(feedback).toContainText('已保存到系统')
    await expect(feedback).not.toContainText('飞书已同步')
    expect(state.writes).toBe(2)
    await page.screenshot({ path: testInfo.outputPath('save-feedback.png'), fullPage: true, animations: 'disabled' })
    await field.fill('再次编辑')
    await expect(feedback).toContainText('有未保存修改')
  })
}

test('busy-rejected workflow save does not replace the active save outcome', async ({ page }) => {
  const state = await mockSave(page, 'quotes')
  state.fail = false
  let release = () => {}
  state.hold = new Promise<void>((resolve) => { release = resolve })
  let actionWrites = 0
  await page.route('**/api/quotes/ui-save-record/actions', (route) => {
    actionWrites++
    return route.fulfill({ status: 503, json: { error: 'unexpected_workflow_write' } })
  })
  await page.goto('/quotes/ui-save-record')
  await page.getByLabel('客户名称', { exact: true }).fill('新客户')
  const feedback = page.getByRole('status', { name: '保存状态', exact: true })
  try {
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect(feedback).toContainText('保存中')
    await page.getByRole('button', { name: '处理报价', exact: true }).click()
    await page.getByRole('button', { name: '确认通过', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: '详情保存失败' })).toBeVisible()
  } finally {
    state.hold = null
    release()
  }
  await expect(feedback).toContainText('已保存到系统')
  expect(state.writes).toBe(1)
  expect(state.customer).toBe('新客户')
  expect(actionWrites).toBe(0)
})

test('late save success cannot mark another record or a later visit as saved', async ({ page }) => {
  const entry = `/@fs/${realpathSync(resolve('e2e/fixtures/ui-save-feedback-harness.tsx')).replaceAll('\\', '/')}`
  await page.route('**/__ui-save-feedback.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<html lang="zh-CN"><meta charset="utf-8"><div id="ui-save-root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => (type) => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import(${JSON.stringify(entry)});
    </script></html>`,
  }))
  await page.goto('/__ui-save-feedback.html')
  await page.getByRole('button', { name: '开始保存', exact: true }).click()
  await page.getByRole('button', { name: '切换记录', exact: true }).click()
  await expect(page.getByLabel('保存结果')).toHaveText('idle')
  await page.getByRole('button', { name: '切换记录', exact: true }).click()
  await page.getByRole('button', { name: '返回保存成功', exact: true }).click()
  await expect(page.getByLabel('完成次数')).toHaveText('1')
  await expect(page.getByLabel('保存结果')).toHaveText('idle')
  await page.getByRole('button', { name: '开始保存', exact: true }).click()
  await page.getByRole('button', { name: '返回保存成功', exact: true }).click()
  await expect(page.getByLabel('保存结果')).toHaveText('saved')
})
