import { expect, test } from '@playwright/test'

test('shows a CAD remake reason in the production comments after the action succeeds', async ({ page }) => {
  const detail = {
    id: 'po-reason-comment-1',
    feishuRecordId: null,
    sku: 'GSR-REASON-1',
    image: null,
    productionRequirements: '生产要求',
    createMethod: 'manual',
    createMethodLabel: '人工创建',
    orderType: '样品',
    status: '待确认CAD',
    cadResult: null,
    sampleResult: null,
    shipped: null,
    voided: false,
    complete: false,
    actions: ['confirm_cad', 'void'],
    canEditSalesFields: true,
    canEditFollowerFields: false,
    handler: { unionId: 'e2e-follower-union', name: '测试跟单员' },
    salesperson: { unionId: 'e2e-sales-union', name: '测试业务员' },
    cadConfirmedAt: null,
    sampleConfirmedAt: null,
    sampleReturnedAt: null,
    remakeResult: null,
    voidStatus: null,
    urgency: '正常交期',
    remark: null,
    quoteDetails: null,
    syncStatus: 'synced',
    payload: {},
    cadImages: [],
    sampleImages: [],
  }
  const comments: Array<Record<string, unknown>> = []
  let actionBody: Record<string, unknown> | null = null

  await page.route('**/api/auth/me', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ user: { unionId: 'e2e-sales-union', name: '测试业务员', roles: [{ code: 'super_admin', name: '超级管理员' }] } }),
  }))
  await page.route(/\/api\/production-workspace\/po-reason-comment-1(?:\/comments|\/actions)?$/, async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/comments')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ comments }) })
    }
    if (url.pathname.endsWith('/actions')) {
      actionBody = route.request().postDataJSON() as Record<string, unknown>
      comments.push({
        id: 'e2e-comment-reason-1',
        authorName: '测试业务员',
        authorUnionId: 'e2e-sales-union',
        authorAvatarUrl: null,
        body: String(actionBody.reason ?? ''),
        commentType: 'general',
        sourceKey: null,
        approvalAction: 'confirm_cad:重画',
        approvalLabel: '业务确认CAD图 · 退回重画',
        createdAt: '2026-10-16T03:00:00.000Z',
        withdrawnAt: null,
        editedAt: null,
        attachments: [],
        mentions: [],
      })
      Object.assign(detail, { status: '待提交CAD', cadResult: '重画' })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: detail.id }) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) })
  })

  await page.goto('/production-orders/po-reason-comment-1')
  const panel = page.getByRole('complementary', { name: '评论区' })
  await expect(page.getByRole('heading', { name: '当前步骤' })).toBeVisible()
  await panel.getByRole('textbox', { name: '' }).fill('待发送草稿')
  await page.getByRole('button', { name: '确认CAD图的其他处理' }).click()
  await page.getByRole('menuitem', { name: '退回重画' }).click()
  const dialog = page.getByRole('dialog', { name: '重画' })
  await dialog.getByRole('textbox', { name: '原因' }).fill('尺寸不对，请重新绘制')
  await dialog.getByRole('button', { name: '确定' }).click()

  await expect.poll(() => actionBody).toMatchObject({ action: 'confirm_cad', cadResult: '重画', reason: '尺寸不对，请重新绘制' })
  await expect(panel.getByText('尺寸不对，请重新绘制')).toBeVisible()
  await expect(panel.getByText('业务确认CAD图 · 退回重画')).toBeVisible()
  await expect(panel.getByRole('textbox', { name: '' })).toContainText('待发送草稿')
})
