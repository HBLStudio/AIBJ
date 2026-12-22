import { expect, test } from '@playwright/test'
import { mockUiWorkspaces, uiAuditUser } from './ui-workspace-fixtures'

test('AI生成SKU锁定触发的单元格并写回同一行', async ({ page }) => {
  const state = await mockUiWorkspaces(page, '/api/production-workspace')
  const person = { unionId: uiAuditUser.unionId, name: uiAuditUser.name }
  const records = ['one', 'two'].map((id) => ({
    id, businessId: 'SC-' + id, sku: 'SKU-' + id, orderType: '样品', sourceType: 'manual',
    workflowStatus: '待合同下单', status: '待合同下单',
    salesperson: { unionId: 'another-user', name: '其他业务员' }, handler: person,
    productionRequirements: '业务资料 ' + id, followerRequirements: '跟单要求 ' + id,
    aiGeneratedSku: '原SKU ' + id, actions: [], payload: {},
  }))
  await page.route('**/api/production-workspace?*', (route) => route.fulfill({ json: {
    records, total: records.length, page: 1, pageSize: 10, summary: { all: records.length },
    permissions: { editFollowerFields: true, editSalesFields: true, actions: [] },
  } }))
  let completeRecognition!: () => void
  const held = new Promise<void>((resolve) => { completeRecognition = resolve })
  const newResult = 'MON100-14K-45+5CM-5X8-0.5VA'
  let requests = 0
  await page.route('**/api/production-workspace/one/generate-sku', async (route) => {
    requests++
    expect(route.request().method()).toBe('POST')
    expect(route.request().postData()).toBeNull()
    await held
    records[0].aiGeneratedSku = newResult
    await route.fulfill({ json: { aiGeneratedSku: newResult } })
  })

  await page.goto('/production-orders', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-production-record]')).toHaveCount(records.length, { timeout: 15_000 })
  const cell = (id: string) => page.locator(`[data-production-record="${id}"] [data-production-field="aiGeneratedSku"]`)
  const target = cell('one')
  const other = cell('two')
  const trigger = target.getByRole('button', { name: 'AI生成SKU', exact: true })
  const laterStageTrigger = other.getByRole('button', { name: 'AI生成SKU', exact: true })
  await expect(trigger).toHaveAttribute('title', '仅根据本单「跟单生产要求」生成SKU')
  await expect(laterStageTrigger).toBeEnabled()
  await expect(target).toHaveAttribute('data-production-readonly', 'true')
  await expect(other).toHaveAttribute('data-production-readonly', 'true')
  const scroller = page.locator('.production-workspace-table').locator('..')
  await scroller.evaluate((element, id) => {
    const button = element.querySelector<HTMLElement>(`[data-production-record="${id}"] [data-production-field="aiGeneratedSku"] button`)
    if (!button) throw new Error('AI生成SKU按钮未渲染')
    const cell = button.closest<HTMLElement>('[data-production-field]')!
    const bounds = cell.getBoundingClientRect()
    const viewport = element.getBoundingClientRect()
    element.scrollLeft += bounds.left + bounds.width / 2 - (viewport.left + element.clientWidth / 2)
  }, 'one')
  await trigger.click()
  await expect(target.getByRole('button', { name: '正在生成SKU' })).toBeDisabled()
  await expect(target).toHaveAttribute('data-production-readonly', 'true')
  await expect(other).toHaveAttribute('data-production-readonly', 'true')
  await expect(target.locator('[data-production-fill-handle]')).toHaveCount(0)
  await target.focus()
  await page.keyboard.press('Delete')
  await target.evaluate((element) => {
    const data = new DataTransfer()
    data.setData('text/plain', '等待期间粘贴内容')
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })
  await expect(target).toContainText('原SKU one')
  expect(state.writes.filter((write) => write.startsWith('PATCH '))).toEqual([])
  completeRecognition()
  await expect(target.getByText(newResult, { exact: true })).toHaveAttribute('title', newResult)
  await expect(trigger).toBeEnabled()
  await expect(target).toHaveAttribute('data-production-readonly', 'true')
  await expect(other).toContainText('原SKU two')
  expect(requests).toBe(1)
  expect(state.writes.filter((write) => write.startsWith('PATCH '))).toEqual([])
})
