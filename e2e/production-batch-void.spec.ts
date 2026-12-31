import { expect, test, type Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { collapseComments, edit, fixture } from './production-table-fixture'
import { clickWorkspaceOperation, openWorkspaceOperationMenu } from './workspace-operation-menu'

async function setup(page: Page, role = 'sales') {
  const f = await fixture(page, role, false, role === 'design_dev')
  f.permissions.actions.push('void')
  const posts: Array<{ id: string; body: Record<string, unknown> }> = []
  let failId = '', changed = '', failRead = ''
  const records = f.records
  const modes = [
    { status: '待指派跟单员', actions: ['void'] },
    { status: '待提交样品图', actions: ['void'] },
    { status: '待确认作废', actions: ['confirm_void'] },
    { status: '已作废', actions: [], voided: true },
    { status: '待确认CAD', actions: [] },
  ]
  records.forEach((record, index) => Object.assign(record, modes[index] || modes[0]))
  await page.route(/\/api\/production-workspace\/[^/?]+(?:\/actions)?$/, async route => {
    const { pathname } = new URL(route.request().url())
    const method = route.request().method()
    const id = pathname.split('/')[3]
    const record = records.find(item => item.id === id)
    if (!record) return route.fallback()
    if (method === 'GET') {
      if (failRead === id) return route.fulfill({ status: 503, json: { error: 'service_unavailable' } })
      return route.fulfill({ json: { ...record, ...(changed === id ? { actions: [] } : {}), payload: {}, finalConfirmationImages: [], sampleImages: [], moldImages: [] } })
    }
    if (method !== 'POST' || !pathname.endsWith('/actions')) return route.fallback()
    const body = route.request().postDataJSON() as Record<string, unknown>
    posts.push({ id, body })
    await new Promise(resolve => setTimeout(resolve, 80))
    if (failId === id) { failId = ''; return route.fulfill({ status: 503, json: { error: 'service_unavailable' } }) }
    const voided = body.expectedVoidMode === 'direct'
    Object.assign(record, { status: voided ? '已作废' : '待确认作废', actions: [], voided })
    return route.fulfill({ json: { ok: true, deleted: false } })
  })
  await page.reload()
  await collapseComments(page)
  const select = async (indices = [0, 1, 2]) => {
    for (const index of indices) await page.getByRole('checkbox', { name: '选择生产单 ' + records[index].businessId, exact: true }).check()
  }
  const open = async () => {
    await clickWorkspaceOperation(page, '作废', '批量作废生产单')
    const dialog = page.getByRole('dialog', { name: '批量作废生产单', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('正在逐单核对资料…')).toHaveCount(0)
    return dialog
  }
  return { ...f, records, posts, select, open, fail: (id: string) => { failId = id }, failRead: (id: string) => { failRead = id }, change: (id: string) => { changed = id } }
}

test('batch void previews mixed modes, requires reason, cancels and prevents duplicate writes', async ({ page }, info) => {
  const f = await setup(page)
  const menu = await openWorkspaceOperationMenu(page, '作废')
  await expect(menu.getByRole('menuitem', { name: '批量作废生产单', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await f.select()
  let dialog = await f.open()
  await expect(dialog.getByLabel('批量作废统计')).toHaveText('直接作废 1 条 · 发起作废待跟单确认 1 条')
  await expect(dialog.getByRole('alert')).toContainText('逐单上传供应商确认截图')
  await expect(dialog.getByRole('button', { name: '确认批量作废' })).toBeDisabled()
  expect(f.posts).toHaveLength(0)
  await writeFile(info.outputPath('batch-void-visible.txt'), await dialog.innerText(), 'utf8')
  await page.screenshot({ path: info.outputPath('batch-void-preview.png') })
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(f.posts).toHaveLength(0)
  await expect(page.getByRole('button', { name: '作废', exact: true })).toBeFocused()
  await expect(page.getByRole('checkbox', { name: /^选择生产单 /, checked: true })).toHaveCount(3)
  dialog = await f.open()
  await dialog.getByRole('textbox', { name: '统一作废原因' }).fill('客户取消生产')
  await dialog.getByRole('button', { name: '确认批量作废' }).evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click() })
  await expect(dialog).toContainText('已成功 2 条，未成功 1 条')
  expect(f.posts.map(item => item.body)).toEqual([
    { action: 'void', expectedVoidMode: 'direct' },
    { action: 'void', expectedVoidMode: 'request', reason: '客户取消生产' },
  ])
  await expect(dialog).toContainText('申请已提交，等待跟单确认')
})

test('partial failure retries only failed records even when refreshing fails', async ({ page }) => {
  const f = await setup(page)
  f.fail(f.records[5].id)
  await f.select([0, 5])
  const dialog = await f.open()
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  f.failRefresh()
  await dialog.getByRole('button', { name: '确认批量作废' }).click()
  await expect(dialog).toContainText('已成功 1 条，未成功 1 条')
  await dialog.getByRole('button', { name: '重试未成功项' }).click()
  await expect(dialog).toContainText('已成功 2 条，未成功 0 条')
  expect(f.posts.map(item => item.id)).toEqual([f.records[0].id, f.records[5].id, f.records[5].id])
})

test('already voided and unauthorized records are skipped, latest permissions block submission', async ({ page }) => {
  const f = await setup(page)
  await f.select([0, 3, 4])
  const dialog = await f.open()
  await expect(dialog.getByRole('alert')).toHaveCount(2)
  f.change(f.records[0].id)
  await dialog.getByRole('button', { name: '确认批量作废' }).click()
  await expect(dialog).toContainText('已成功 0 条')
  expect(f.posts).toHaveLength(0)
})

test('read failure retries without submitting, escape and tab stay in the dialog', async ({ page }) => {
  const f = await setup(page)
  f.failRead(f.records[0].id)
  await f.select([0])
  const dialog = await f.open()
  await expect(dialog.getByRole('alert')).toBeVisible()
  f.failRead('')
  await dialog.getByRole('button', { name: '重新核对未成功项' }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await dialog.getByRole('button', { name: '确认批量作废' }).focus()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭批量作废' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: '作废', exact: true })).toBeFocused()
  expect(f.posts).toHaveLength(0)
})

test('batch void keeps selections across pages and processes the full captured batch', async ({ page }) => {
  const f = await setup(page)
  await page.route(/\/api\/production-workspace\?/, async route => {
    const params = new URL(route.request().url()).searchParams
    return route.fulfill({ json: { page: Number(params.get('page') || '1'), pageSize: 10, total: 11, permissions: f.permissions, summary: { all: 11 }, records: [f.records[params.get('page') === '2' ? 5 : 0]] } })
  })
  await page.reload()
  await f.select([0])
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await f.select([5])
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: '选择生产单 ' + f.records[0].businessId, exact: true })).toBeChecked()
  const dialog = await f.open()
  await expect(dialog).toContainText('已勾选 2 条')
  await dialog.getByRole('button', { name: '确认批量作废' }).click()
  await expect(dialog).toContainText('已成功 2 条')
  expect(f.posts.map(item => item.id)).toEqual([f.records[0].id, f.records[5].id])
})

test('draft protection saves before batch void and does not add toolbar height', async ({ page }, info) => {
  const f = await setup(page)
  const toolbar = page.locator('[data-workspace-batch-bar]')
  const before = await toolbar.boundingBox()
  const input = await edit(page, 'mabangOrder')
  await input.fill('草稿单号')
  await input.press('Tab')
  const after = await toolbar.boundingBox()
  expect(after!.height).toBe(before!.height)
  await f.select([0, 5])
  await clickWorkspaceOperation(page, '作废', '批量作废生产单')
  const guard = page.getByRole('dialog', { name: '办理前保存业务数据', exact: true })
  await expect(guard).toBeVisible()
  expect(f.posts).toHaveLength(0)
  await guard.getByRole('button', { name: '保存后继续办理' }).click()
  await expect(page.getByRole('dialog', { name: '批量作废生产单' })).toContainText('已勾选 2 条')
  expect(f.writes).toHaveLength(1)
  expect(f.posts).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('batch-void-draft-guard.png') })
})

test('small window keeps normal text, scrollable list and confirmation buttons visible', async ({ page }, info) => {
  await page.setViewportSize({ width: 680, height: 520 })
  const f = await setup(page)
  await f.select([0, 1, 2, 3, 4, 5])
  const dialog = await f.open()
  const footer = await dialog.locator('footer').boundingBox()
  expect(footer!.y + footer!.height).toBeLessThanOrEqual(520)
  await dialog.getByRole('textbox').scrollIntoViewIfNeeded()
  await dialog.getByRole('textbox').fill('核对后取消')
  await expect(dialog.getByRole('button', { name: '确认批量作废' })).toBeInViewport()
  await page.screenshot({ path: info.outputPath('batch-void-small.png') })
})

test('design developer batch void follows the current immediate void rule with a required reason', async ({ page }) => {
  const f = await setup(page, 'design_dev')
  Object.assign(f.records[0], { designSalesperson: true, status: '待确认CAD' })
  await page.reload()
  await f.select([0])
  const dialog = await f.open()
  await expect(dialog.getByLabel('批量作废统计')).toHaveText('直接作废 1 条 · 发起作废待跟单确认 0 条')
  await expect(dialog.getByRole('button', { name: '确认批量作废' })).toBeDisabled()
  await dialog.getByRole('textbox').fill('停止开发')
  await dialog.getByRole('button', { name: '确认批量作废' }).click()
  await expect(dialog).toContainText('已成功 1 条')
  expect(f.posts[0].body).toEqual({ action: 'void', expectedVoidMode: 'direct', reason: '停止开发' })
})

test('full toolbar keeps export, batch actions and creation usable at both widths', async ({ page }, info) => {
  await setup(page, 'design_dev')
  await page.route('**/api/auth/me', route => route.fulfill({ json: { user: { unionId: 'sales', name: '多身份验收用户', roles: [{ code: 'sales', name: '业务员' }, { code: 'super_admin', name: '超级管理员' }, { code: 'design_dev', name: '设计开发' }] } } }))
  await page.reload()
  await expect(page.locator('tbody tr')).toHaveCount(6)
  const bar = page.locator('[data-workspace-batch-bar]')
  const header = page.locator('.production-workspace-table thead')
  const before = await bar.boundingBox()
  const tableBefore = await header.boundingBox()
  const input = await edit(page, 'businessSku')
  await input.fill('测试草稿')
  await input.press('Tab')
  expect((await bar.boundingBox())!.height).toBe(before!.height)
  expect((await header.boundingBox())!.y).toBe(tableBefore!.y)
  for (const [category, actions] of [
    ['导出', ['自定义导出生产单', '按库存 SKU 模板导出']],
    ['提交', ['按当前环节提交生产单', '重新提交已作废生产单（生成新单）']],
    ['作废', ['批量作废生产单']],
  ] as const) {
    const menu = await openWorkspaceOperationMenu(page, category)
    for (const action of actions) await expect(menu.getByRole('menuitem', { name: action, exact: true })).toBeInViewport()
    await page.keyboard.press('Escape')
  }
  const create = page.locator('[data-workspace-action-end]').getByRole('button', { name: '新建生产单', exact: true })
  await expect(create).toBeVisible()
  await create.click()
  const dialog = page.getByRole('dialog', { name: '新建生产单', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  expect((await header.boundingBox())!.y).toBe(tableBefore!.y)
  await page.screenshot({ path: info.outputPath('batch-void-full-toolbar.png') })
})
