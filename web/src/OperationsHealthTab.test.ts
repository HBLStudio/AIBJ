import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import type { OperationsMetrics } from './OperationsHealthTab.js'

const ssr = register({ namespace: 'operations-health', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { OperationsHealthTab } = await ssr.import('./OperationsHealthTab.tsx', import.meta.url) as typeof import('./OperationsHealthTab.js')

test('synchronization dashboard distinguishes automatic retries, affected records and manual failures', () => {
  const metrics = {
    generatedAt: '2026-11-10T09:00:00Z',
    health: { level: 'problem', title: '同步异常', detail: '仍有任务排队。' },
    queue: { pending: 4, retrying: 245, running: 8, active: 257, oldestActiveAgeSeconds: 7000, deadLetter: 0, deadLetterLast24h: 0, completed: 10, archived: 0 },
    inbound: { pending: 257, livePending: 257, affectedRecords: 177, retrying: 245, retryReasons: [{ label: '飞书数据暂未就绪', count: 168 }, { label: '飞书请求超时', count: 77 }], residual: 0, processed: 10, ignored: 0, failed: 0 },
    jobs: { byStatus: {}, oldestPendingAgeSeconds: 7000 }, outbox: { byStatus: {}, oldestPendingAgeSeconds: null }, inboundEvents: { byStatus: {}, oldestPendingAgeSeconds: null },
  } as OperationsMetrics
  const html = renderToStaticMarkup(createElement(OperationsHealthTab, { metrics, jobs: [], deadLetterTotal: 0, deadLetterPage: 1, deadLetterPageCount: 1, loading: false, retryingJobId: null, onSelectJob() {}, onPreviousPage() {}, onNextPage() {} }))
  assert.match(html, /自动重试中/)
  assert.match(html, /涉及 177 条业务记录/)
  assert.match(html, /飞书数据暂未就绪/)
  assert.match(html, /飞书请求超时/)
  assert.match(html, /近 24 小时新增 0 条/)
  assert.doesNotMatch(html, /eventId|活任务|暂无死信任务/)
})
