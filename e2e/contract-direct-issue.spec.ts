import { expect, test, type Page } from '@playwright/test'

const digest = 'a'.repeat(64)

const contract = {
  id: 'direct-1',
  feishuRecordId: 'direct-1',
  contractStatus: '未下发',
  sku: 'SKU-DIRECT',
  quantity: '1',
  material: 'S925',
  style: '戒指',
  productionRequirements: '生产要求',
  image: null,
  supplierName: '测试供应商',
  laborType: '原始工费',
  laborStatus: '审核通过',
  quoter: null,
  purchaser: null,
  finalPrice: 10,
  finalPlateFee: 0,
  ownerConfirmedAt: null,
  exportedAt: null,
  syncStatus: 'synced',
  updatedAt: '2026-10-23T01:00:00.000Z',
}

async function mockContractPage(page: Page, review: Record<string, unknown>) {
  const issueBodies: Array<Record<string, unknown>> = []
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') {
      return route.fulfill({ json: { user: {
        unionId: 'test-contract-buyer',
        name: '测试采购员',
        enName: null,
        email: null,
        avatarUrl: null,
        roles: [{ code: 'purchaser', name: '采购员' }],
      } } })
    }
    if (url.pathname === '/api/quotes/events') return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (url.pathname === '/api/supplier-contracts') {
      return route.fulfill({ json: {
        canIssueContracts: true,
        records: [contract, { ...contract, id: 'other-contract', feishuRecordId: 'other-contract', sku: 'SKU-OTHER' }],
        total: 2,
        page: 1,
        pageSize: 10,
        summary: { total: 2, byStatus: { 未下发: 2 } },
        columnFilterFields: [],
      } })
    }
    if (url.pathname === '/api/batch-preflight') {
      expect(route.request().method()).toBe('POST')
      expect(route.request().postDataJSON()).toEqual({ action: 'contract.export', ids: [contract.id] })
      return route.fulfill({ json: {
        action: 'contract.export', total: 1,
        eligible: [{ id: contract.id, businessNo: 'HT-DIRECT', sku: contract.sku }], ineligible: [],
      } })
    }
    if (url.pathname === '/api/supplier-contracts/issue-image-review') return route.fulfill({ json: review })
    if (url.pathname === '/api/supplier-contracts/issue') {
      issueBodies.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers: { 'content-disposition': 'attachment; filename=contract.xlsx' },
        body: Buffer.from('xlsx'),
      })
    }
    return route.fulfill({ json: { users: [], notifications: [], unreadCount: 0, records: [] } })
  })
  return issueBodies
}

test('direct contract issue sends readable images without a review dialog', async ({ page }) => {
  const issueBodies = await mockContractPage(page, {
    versioned: true,
    contracts: [{
      contractId: 'direct-1',
      businessId: 'HT-DIRECT',
      sku: 'SKU-DIRECT',
      images: [
        { attachmentId: 'product-1', category: '产品', sourceDigest: digest, previewUrl: '/product-1' },
        { attachmentId: 'final-1', category: '最终确认', sourceDigest: digest, previewUrl: '/final-1' },
      ],
      unavailable: 0,
    }],
    totalImages: 2,
    totalUnavailable: 0,
  })
  await page.goto('/supplier-contracts')
  const other = page.getByRole('checkbox', { name: '选择合同记录 other-contract', exact: true })
  await other.check()
  const rowActions = page.locator('tr[data-production-record="direct-1"] [data-production-actions]')
  await expect(rowActions.getByRole('button')).toHaveCount(2)
  await expect(rowActions.getByRole('button').first()).toHaveText('下发供应商（导出文件）')
  const download = page.waitForEvent('download')
  await rowActions.getByRole('button', { name: '下发供应商（导出文件） SKU-DIRECT', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('contract.xlsx')
  expect(issueBodies).toHaveLength(1)
  expect(issueBodies[0]?.imagePolicy).toBe('approved')
  expect(issueBodies[0]?.imageApprovals).toEqual({
    'direct-1': [
      { attachmentId: 'product-1', sourceDigest: digest },
      { attachmentId: 'final-1', sourceDigest: digest },
    ],
  })
  await expect(other).toBeChecked()
  await expect(page.getByText('核对图片外发', { exact: true })).toHaveCount(0)
})

test('direct contract issue keeps unreadable images pending without purchaser choice', async ({ page }) => {
  const issueBodies = await mockContractPage(page, {
    versioned: true,
    contracts: [],
    totalImages: 0,
    totalUnavailable: 1,
  })
  await page.goto('/supplier-contracts')
  await page.getByRole('checkbox', { name: '选择合同记录 direct-1', exact: true }).check()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '提交', exact: true }).click()
  await page.getByRole('menuitem', { name: '下发供应商（导出文件）', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('contract.xlsx')
  expect(issueBodies).toHaveLength(1)
  expect(issueBodies[0]?.imagePolicy).toBe('approved')
  expect(issueBodies[0]?.imageApprovals).toEqual({})
  await expect(page.getByText('仅下发合同', { exact: true })).toHaveCount(0)
})
