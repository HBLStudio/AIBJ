import { expect, test } from '@playwright/test'
import { openHeaderInbox } from './headerInbox'

const storedOperations = [
  {
    id: 'op-success',
    label: '保存工费',
    recordId: 'rec-labor-1',
    recordTitle: 'GSR1434-18K-5',
    entityPath: 'labor-fee',
    status: 'success',
    progress: 100,
    startedAt: Date.now() - 31_000,
    finishedAt: Date.now(),
    stages: [{ id: 'submit', label: '提交请求', status: 'success' }],
    detail: '已完成，业务数据已保存',
  },
  {
    id: 'op-running',
    label: '保存报价',
    recordId: 'rec-quote-1',
    recordTitle: '耳钉',
    entityPath: 'quotes',
    status: 'running',
    progress: 40,
    startedAt: Date.now() - 8_000,
    stages: [{ id: 'save', label: '保存报价', status: 'running' }],
    currentStageId: 'save',
  },
]

test('restores recent operations in the header drawer after refresh', async ({ page }) => {
  await page.addInitScript((operations) => {
    localStorage.setItem('aibj.operation-progress.v1', JSON.stringify(operations))
  }, storedOperations)
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/auth/me') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: {
        unionId: 'e2e-operation-user', name: '操作测试用户', enName: null, email: 'ops@example.com', avatarUrl: null,
        roles: [{ code: 'sales', name: '业务员' }],
      } }) })
      return
    }
    if (url.pathname === '/api/quotes/events') {
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })

  await page.goto('/')
  const dialog = await openHeaderInbox(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: '1 条失败待处理' })).toBeVisible()
  await expect(dialog.getByRole('tablist', { name: '消息分类' })).toHaveCount(0)
  await expect(dialog.getByRole('tab', { name: '失败' })).toHaveCount(0)
  await expect(dialog.getByRole('tab', { name: '已完成' })).toHaveCount(0)
  await expect(dialog.getByText('保存报价')).toBeVisible()
  await expect(dialog.getByText('页面刷新后无法确认该操作是否完成')).toBeVisible()
  await expect(dialog.getByText('保存工费')).toHaveCount(0)
  await expect(dialog.getByText('已完成，业务数据已保存')).toHaveCount(0)
})
