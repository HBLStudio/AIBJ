import { expect, test } from '@playwright/test'
import { calculateQuoteCost } from '../../shared/quote-calculation'
import path from 'node:path'

for (const width of [1440, 900]) {
  for (const editable of [true, false]) {
  test(`${editable ? 'editor' : 'reader'} actual quote permissions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    let description = '原描述'
    let goldPrice = '800'
    let rows = [{ id: 'fee', groupKey: '其他费', sourceType: 'custom', auxiliaryInfo: '', unitPrice: '2', quantity: '1', subtotal: '2', note: '' }]
    let images: Array<{ id: string; url: string; name: string }> = []
    const calculation = () => calculateQuoteCost('14K', { 材质: '14K', 款式: '戒指', 足金金价: goldPrice, 倒模重量: '3' }, rows)
    const quote = () => ({
      localId: 'scope-probe', feishuRecordId: 'scope-probe', item: '范围报价测试', material: '14K', style: '戒指',
      customer: '其他业务客户', status: '报价审核', amount: '', image: images[0]?.url ?? null, images,
      description, salesperson: '其他业务', salespersonUnionId: 'on_other', castingWeight: '3',
      canEdit: editable, canEditImages: editable, canAccessForWorkflow: false, canEditForWorkflow: false, hasWorkspaceEditor: editable,
      calculation: calculation(),
    })
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: {
        unionId: 'on_viewer', name: '资料编辑人员', grayEnabled: true,
        roles: [{ code: 'sales', name: '业务员' }, ...(editable && width === 1440 ? [{ code: 'quoter', name: '报价员' }] : []), { code: editable ? 'workspace_editor' : 'workspace_reader', name: editable ? '可编辑' : '仅阅读' }],
        workspaceScopes: { read: editable ? [] : ['quotation'], edit: editable ? ['quotation'] : [] },
        permissions: [{ workspace: 'quotation', actionKey: 'workspace.access', effect: 'allow' }, { workspace: 'quotation', actionKey: 'quote.edit', effect: 'allow' }],
      } } })
      if (url.pathname === '/api/quotes/scope-probe') {
        if (route.request().method() === 'PATCH') description = route.request().postDataJSON().description ?? description
        return route.fulfill({ json: quote() })
      }
      if (url.pathname.endsWith('/pricing-inputs')) {
        if (route.request().method() === 'PUT') goldPrice = route.request().postDataJSON().goldPrice ?? goldPrice
        return route.fulfill({ json: {
          semiFinishedWeight: '', silverPrice: '', silverPriceSource: 'auto', goldPrice, quoteQuantity: '', links: [], activeSilverPrice: null,
          calculation: calculation(), canEdit: editable, canEditLinks: editable, canEditGoldPrice: editable, canEditSilverPrice: editable,
          showLinks: true, showSemiFinishedWeight: false, showSilverPrice: false, showGoldPrice: true, canManageSilverPrice: false,
        } })
      }
      if (url.pathname.endsWith('/detail-rows')) {
        if (route.request().method() === 'PUT') rows = route.request().postDataJSON().rows
        return route.fulfill({ json: { initialized: true, rows, calculation: calculation() } })
      }
      if (url.pathname.endsWith('/images')) {
        images = [{ id: 'asset:probe-image', name: '编辑原图.png', url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFxoAAAAASUVORK5CYII=' }]
        return route.fulfill({ json: quote() })
      }
      if (url.pathname.endsWith('/comments')) return route.fulfill({ json: { comments: [] } })
      if (url.pathname.endsWith('/operation-records')) return route.fulfill({ json: { records: [] } })
      if (url.pathname.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
      return route.fulfill({ json: {} })
    })
    await page.goto('/quotes/scope-probe')
    await expect(page.getByRole('heading', { name: '产品信息' })).toBeVisible()
    const gold = page.getByLabel('足金金价', { exact: true })
    if (editable) await expect(gold).toBeEditable()
    else await expect(gold).not.toBeEditable()
    await expect(page.getByRole('button', { name: '确认通过', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '加急', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '同步报价', exact: true })).toHaveCount(0)
    if (!editable) {
      await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: '添加产品图片', exact: true })).toHaveCount(0)
      await expect(page.locator('[contenteditable="true"]')).toHaveCount(0)
      await expect(page.getByText('产品描述', { exact: true }).locator('..').locator('textarea')).not.toBeEditable()
      await page.screenshot({ path: path.resolve(`.tmp/quote-reader-${width}.png`), fullPage: true })
      return
    }
    await page.getByText('产品描述', { exact: true }).locator('..').locator('textarea').fill('范围角色已修改')
    await gold.fill('900')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect.poll(() => description).toBe('范围角色已修改')
    await expect.poll(() => goldPrice).toBe('900')
    await expect(page.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
    await page.reload()
    await expect(gold).toHaveValue('900')
    await expect(page.getByText('产品描述', { exact: true }).locator('..').locator('textarea')).toHaveValue('范围角色已修改')
    await expect(page.locator('[data-quote-cost-formula]')).toBeVisible()
    await page.locator('button[data-quote-cost-item="其他费"]').click()
    const dialog = page.getByRole('dialog', { name: '其他费明细', exact: true })
    await dialog.getByLabel('第1行单价', { exact: true }).fill('5')
    await dialog.getByRole('button', { name: '应用修改', exact: true }).click()
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect.poll(() => rows[0]?.unitPrice).toBe('5')
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 512
      canvas.height = 512
      canvas.getContext('2d')!.fillRect(0, 0, 512, 512)
      return canvas.toDataURL('image/png').split(',')[1]!
    })
    await page.getByLabel('添加产品图片文件', { exact: true }).setInputFiles({ name: '编辑原图.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    await expect(page.getByRole('img', { name: '编辑原图.png', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '添加产品图片', exact: true })).toBeEnabled()
    await page.screenshot({ path: path.resolve(`.tmp/quote-editor-${width}.png`), fullPage: true })
  })
  }
}
