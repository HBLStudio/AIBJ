import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'header-selection-error', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { useWorkspaceHeaderSelection } = await ssr.import('./WorkspaceSelectAllCheckbox.tsx', import.meta.url) as typeof import('./WorkspaceSelectAllCheckbox')

function selectionAction(selectedIds: string[]) {
  let selection!: ReturnType<typeof useWorkspaceHeaderSelection>
  let selected = new Set(selectedIds)
  function Harness() {
    selection = useWorkspaceHeaderSelection({
      pageIds: ['old', 'current'],
      selectedIds: new Set(selectedIds),
      setSelectedIds: action => { selected = typeof action === 'function' ? action(selected) : action },
    })
    return null
  }
  renderToStaticMarkup(h(Harness))
  return { selection, selected: () => [...selected] }
}

test('header selection stays local and never requests all matching records', () => {
  let requestCount = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => {
    requestCount += 1
    throw new Error('表头当前页选择不应请求全量记录')
  }) as typeof fetch
  try {
    const selectPage = selectionAction([])
    selectPage.selection.cycle()
    assert.deepEqual(selectPage.selected(), ['old', 'current'])

    const clearPage = selectionAction(['old', 'current', 'other'])
    clearPage.selection.cycle()
    assert.deepEqual(clearPage.selected(), ['other'])
    assert.equal(requestCount, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})
