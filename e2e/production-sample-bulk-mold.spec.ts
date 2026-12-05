import { expect, test, type Page } from '@playwright/test'
import { collapseComments, fixture } from './production-table-fixture'

async function setup(page: Page) {
  const f = await fixture(page)
  const records = f.records.slice(0, 2)
  records.forEach(record => Object.assign(record, { status: '待确认样品', orderType: '样品', actions: ['confirm_sample'] }))
  const posts: Array<{ id: string; body: Record<string, unknown> }> = []
  let fail = false
  await page.route(/\/api\/production-workspace\/[^/?]+(?:\/actions)?$/, async route => {
    const id = new URL(route.request().url()).pathname.split('/')[3]
    const record = records.find(item => item.id === id || item.businessId === id)
    if (!record) return route.fallback()
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...record, canEditSalesFields: false,
      canEditFollowerFields: false, payload: { needsMold: true }, productImages: [], cadImages: [], sampleImages: [],
      moldImages: [], finalConfirmationImages: [], workflowEvents: [] } })
    posts.push({ id: record.id, body: route.request().postDataJSON() as Record<string, unknown> })
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    Object.assign(record, { status: '已完成', actions: [], complete: true })
    return route.fulfill({ json: { copiedOrderId: 'bulk-new' } })
  })
  await page.reload()
  await collapseComments(page)
  return { ...f, records, posts, fail: () => { fail = true } }
}

for (const needsMold of [true, false]) test(`list conversion requires a fresh mold choice and preserves it after failure: ${needsMold}`, async ({ page }, info) => {
  const f = await setup(page)
  const open = async () => {
    await page.getByRole('button', { name: '提交 ' + f.records[0].businessId, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '列表办理：业务确认样品', exact: true })
    await dialog.getByLabel('处理结果', { exact: true }).selectOption('确认做大货')
    await dialog.getByLabel('大货数量', { exact: true }).fill('20')
    return dialog
  }
  let dialog = await open()
  const choice = () => dialog.getByRole('radiogroup', { name: '需要确认版种', exact: true })
  await expect(choice()).toBeVisible()
  await expect(choice().getByRole('radio', { checked: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: '提交：确认做大货', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('请选择是否需要确认版种')
  expect(f.posts).toHaveLength(0)
  await choice().getByRole('radio', { name: needsMold ? '需要' : '不需要', exact: true }).click()
  const images = () => dialog.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true })
  await expect(images().getByRole('radio', { checked: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: '提交：确认做大货', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('请选择是否需要提供产品影像')
  expect(f.posts).toHaveLength(0)
  const imageChoice = () => images().getByRole('radio', { name: needsMold ? '不需要' : '需要', exact: true })
  await imageChoice().click()
  await dialog.getByRole('button', { name: '关闭办理弹窗' }).click()
  dialog = await open()
  await expect(choice().getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(images().getByRole('radio', { checked: true })).toHaveCount(0)
  await choice().getByRole('radio', { name: needsMold ? '需要' : '不需要', exact: true }).click()
  await imageChoice().focus()
  await page.keyboard.press('Space')
  await expect(imageChoice()).toBeChecked()
  await dialog.screenshot({ path: info.outputPath(`bulk-mold-list-${needsMold}.png`) })
  f.fail()
  await dialog.getByRole('button', { name: '提交：确认做大货', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByLabel('大货数量', { exact: true })).toHaveValue('20')
  await expect(choice().getByRole('radio', { name: needsMold ? '需要' : '不需要', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(imageChoice()).toBeChecked()
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await dialog.screenshot({ path: info.outputPath(`bulk-mold-list-${needsMold}-retry.png`) })
  await dialog.getByRole('button', { name: '提交：确认做大货', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(f.posts.map(post => post.body)).toEqual(Array.from({ length: 2 }, () => ({
    action: 'confirm_sample', sampleResult: '确认做大货', reason: '', orderQuantity: 20, needsMold, needsProductImages: !needsMold,
  })))
})

test('batch keeps the fresh mold choice separate for each sample and retries only the failed item', async ({ page }) => {
  const f = await setup(page)
  for (const record of f.records) await page.getByRole('checkbox', { name: '选择生产单 ' + record.businessId, exact: true }).check()
  const trigger = page.getByRole('button', { name: '批量提交', exact: true })
  if (!await trigger.isVisible()) await page.getByRole('button', { name: '导出与批量', exact: true }).click()
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '批量提交生产单', exact: true })
  await expect(dialog.getByText('正在逐单核对资料…')).toHaveCount(0)
  for (const [index, record] of f.records.entries()) {
    const row = dialog.getByRole('region', { name: '生产单 ' + record.businessId, exact: true })
    await row.getByLabel('确认结果 ' + record.businessId, { exact: true }).selectOption('确认做大货')
    await row.getByLabel('大货数量 ' + record.businessId, { exact: true }).fill(String(20 + index))
    const choices = row.getByRole('radiogroup', { name: '需要确认版种', exact: true })
    await expect(choices.getByRole('radio', { checked: true })).toHaveCount(0)
    await choices.getByRole('radio', { name: index ? '不需要' : '需要', exact: true }).click()
    await row.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true }).getByRole('radio', { name: index ? '需要' : '不需要', exact: true }).click()
  }
  f.fail()
  await dialog.getByRole('button', { name: '确认批量提交', exact: true }).click()
  await expect(dialog).toContainText('已成功 1 条')
  await dialog.getByRole('button', { name: '重试未成功项', exact: true }).click()
  await expect(dialog).toContainText('已成功 2 条')
  expect(f.posts.map(post => [post.id, post.body.needsMold, post.body.needsProductImages])).toEqual([
    [f.records[0].id, true, false], [f.records[1].id, false, true], [f.records[0].id, true, false],
  ])
})

for (const needsMold of [true, false]) test(`mobile detail conversion requires a fresh mold choice: ${needsMold}`, async ({ page }, info) => {
  const f = await setup(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile' }))
  if (info.project.name === 'narrow-desktop') await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/production-orders/' + f.records[0].id)
  const open = async () => {
    await page.getByRole('button', { name: '样品确认其他操作' }).click()
    await page.getByRole('menuitem', { name: '确认做大货', exact: true }).click()
    return page.getByRole('dialog', { name: '确认做大货', exact: true })
  }
  let dialog = await open()
  const mold = () => dialog.getByRole('radiogroup', { name: '需要确认版种', exact: true })
  const images = () => dialog.getByRole('radiogroup', { name: '是否需要提供产品影像', exact: true })
  await dialog.getByLabel('转大货数量', { exact: true }).fill('30')
  const confirm = () => dialog.getByRole('button', { name: '确认做大货', exact: true })
  await expect(confirm()).toBeDisabled()
  await dialog.getByLabel('转大货数量', { exact: true }).press('Enter')
  expect(f.posts).toHaveLength(0)
  await mold().getByRole('radio', { name: '需要', exact: true }).click()
  await expect(confirm()).toBeDisabled()
  await images().getByRole('radio', { name: '不需要', exact: true }).click()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  dialog = await open()
  await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0)
  await dialog.getByLabel('转大货数量', { exact: true }).fill('30')
  await mold().getByRole('radio', { name: needsMold ? '需要' : '不需要', exact: true }).click()
  await images().getByRole('radio', { name: needsMold ? '不需要' : '需要', exact: true }).click()
  f.fail()
  await confirm().click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(2)
  await expect(dialog.getByLabel('转大货数量', { exact: true })).toHaveValue('30')
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await dialog.screenshot({ path: info.outputPath(`bulk-mold-detail-${needsMold}.png`) })
  await confirm().click()
  await expect(dialog).toHaveCount(0)
  expect(f.posts.map(post => post.body)).toEqual(Array.from({ length: 2 }, () => ({
    action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: 30, needsMold, needsProductImages: !needsMold,
  })))
})
