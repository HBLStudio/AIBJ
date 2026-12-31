import { expect, test } from '@playwright/test'
import ExcelJS from 'exceljs'
import fs from 'node:fs/promises'
import { customExportSameOwnerFixture } from '../api/test-support/production-custom-export-fixture'
import { openWorkspaceOperationMenu } from './workspace-operation-menu'

test('same-owner saved supplier columns download through the actual export route and mask mixed records', async ({ page }) => {
  const fields = ['recordId', 'supplier', 'supplierUnitPrice', 'importedTotal', 'followerSku']
  const api = await customExportSameOwnerFixture({ count: 3, saved: fields })
  try {
    await page.route('**/api/**', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'person', name: '导出验证', roles: [{ code: 'sales', name: '业务员' }] } } })
      if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
      if (url.pathname.startsWith('/api/production-workspace/personal-views')) return route.fulfill({ json: { views: [], maxViews: 20 } })
      if (url.pathname === '/api/production-workspace/public-columns') return route.fulfill({ json: { columns: null } })
      if (url.pathname === '/api/production-workspace' || url.pathname.startsWith('/api/production-workspace/custom-export')) {
        const response = await api.app.inject({
          method: request.method() as 'GET' | 'PUT' | 'POST', url: url.pathname + url.search,
          ...(request.postData() ? { payload: request.postDataJSON() } : {}), headers: { cookie: 'test_session=test' },
        })
        return route.fulfill({ status: response.statusCode,
          headers: Object.fromEntries(Object.entries(response.headers).filter(([, value]) => typeof value === 'string')) as Record<string, string>,
          body: response.rawPayload,
        })
      }
      return route.fulfill({ json: {} })
    })
    await page.goto('/production-orders')
    for (const id of ['SC-EXPORT-1', 'SC-EXPORT-2']) await page.getByRole('checkbox', { name: `选择生产单 ${id}`, exact: true }).check()
    const exportMenu = await openWorkspaceOperationMenu(page, '导出')
    await exportMenu.getByRole('menuitem', { name: '自定义导出生产单', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '自定义导出' })
    for (const label of ['供应商', '供应商参考价', '旧表参考合计']) {
      await expect(dialog.getByRole('checkbox', { name: `导出${label}`, exact: true })).toBeChecked()
    }
    await dialog.getByRole('button', { name: '上移跟单SKU', exact: true }).click()
    await expect(dialog.getByRole('list', { name: '已选字段顺序' }).getByRole('listitem').nth(3)).toContainText('跟单SKU')
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '导出所选 2 条', exact: true }).click()
    const file = await download
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await fs.readFile((await file.path())!) as never)
    const sheet = book.worksheets[0]!
    assertRow(1, ['单据编号', '供应商', '供应商参考价', '跟单SKU', '旧表参考合计'])
    assertRow(2, ['SC-EXPORT-1', '供应商1', '0', 'FOLLOWER-1', '0'])
    assertRow(3, ['SC-EXPORT-2', null, null, null, null])
    function assertRow(row: number, values: unknown[]) {
      expect([1, 2, 3, 4, 5].map(col => sheet.getCell(row, col).value)).toEqual(values)
    }
    await page.screenshot({ path: test.info().outputPath('export-dialog.png') })
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByRole('button', { name: '导出', exact: true })).toBeFocused()
    await openWorkspaceOperationMenu(page, '导出')
    await exportMenu.getByRole('menuitem', { name: '自定义导出生产单', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: '导出供应商', exact: true })).toBeChecked()
  } finally { await api.app.close() }
})
