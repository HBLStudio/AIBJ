import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'labor-list-feedback', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { WorkspacePagination } = await ssr.import('./WorkspaceListControls.tsx', import.meta.url) as typeof import('./WorkspaceListControls')
const { LaborListFeedback } = await ssr.import('./LaborListFeedback.tsx', import.meta.url) as typeof import('./LaborListFeedback')

test('labor failure feedback preserves the readable reason and request identifier', () => {
  const html = renderToStaticMarkup(h(LaborListFeedback, {
    loading: false, failed: true, phase: 'refresh', onRetry() {},
    error: '当前账号没有工费审核权限。 请求 ID：labor-denied-403',
  }))
  assert.match(html, /当前账号没有工费审核权限/)
  assert.match(html, /labor-denied-403/)
  assert.doesNotMatch(html, /当前内容未更新/)
})

const base = { page: 2, pageSize: 10, total: 21, onPageChange() {} }

test('separate feedback keeps record counts free of loading and failure messages', () => {
  for (const state of [{ loading: true }, { error: '暂时不可用' }]) {
    const props = { ...base, ...state, separateFeedback: true }
    const html = renderToStaticMarkup(h(WorkspacePagination, props))
    assert.match(html, /显示 11-20 条，共 21 条/)
    assert.doesNotMatch(html, /上次加载结果|正在刷新|刷新未完成/)
  }
})

test('unavailable query results announce neither previous counts nor a successful empty result', () => {
  const props = { ...base, separateFeedback: true, unavailable: true }
  const html = renderToStaticMarkup(h(WorkspacePagination, props))
  assert.doesNotMatch(html, /共 21 条|当前没有符合条件的记录|data-workspace-pagination/)
})

test('refresh can lock page controls while keeping its matching count visible', () => {
  const props = { ...base, separateFeedback: true, disabled: true, onPageSizeChange() {} }
  const html = renderToStaticMarkup(h(WorkspacePagination, props))
  assert.match(html, /共 21 条/)
  for (const label of ['上一页', '下一页', '页码', '每页条数']) {
    assert.match(html, new RegExp(`<[^>]+(?=[^>]*aria-label="${label}")(?=[^>]*disabled="")[^>]+>`))
  }
})

test('existing workspaces retain the original feedback unless they opt in', () => {
  const html = renderToStaticMarkup(h(WorkspacePagination, { ...base, loading: true }))
  assert.match(html, /正在刷新列表，以下为上次加载结果/)
})
