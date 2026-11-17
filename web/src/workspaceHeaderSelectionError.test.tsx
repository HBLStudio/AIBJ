import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'header-selection-error', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { useWorkspaceHeaderSelection } = await ssr.import('./WorkspaceSelectAllCheckbox.tsx', import.meta.url) as typeof import('./WorkspaceSelectAllCheckbox')
const { ApiError } = await ssr.import('./apiClient.ts', import.meta.url) as typeof import('./apiClient')

// SSR captures the real hook's async action without a DOM or browser. Only the network is replaced.
function selectionAction(onRequestError?: (reason: unknown) => boolean) {
  let selection!: ReturnType<typeof useWorkspaceHeaderSelection>
  let selected = new Set(['old'])
  const messages: string[] = []
  function Harness() {
    selection = useWorkspaceHeaderSelection({
      pageIds: ['old'], selectedIds: selected, total: 12, idsUrl: '/api/labor-fee-confirmations?idsOnly=1',
      setSelectedIds: action => { selected = typeof action === 'function' ? action(selected) : action },
      onError: message => { messages.push(message) }, onRequestError,
    })
    return null
  }
  renderToStaticMarkup(h(Harness))
  return { selection, messages, selected: () => [...selected] }
}

for (const status of [401, 403, 503]) {
  test(`selection ${status} passes the original API error to the optional handler and preserves legacy fallback`, async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: status === 503 ? 'service_unavailable' : 'labor_workspace_forbidden' }), {
      status, headers: { 'x-request-id': `selection-${status}` },
    }))
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'http://localhost' } } })
    t.after(() => {
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
      else Reflect.deleteProperty(globalThis, 'window')
    })
    const errors: unknown[] = []
    const action = selectionAction(reason => { errors.push(reason); return status !== 503 })
    await action.selection.cycle()
    assert.equal(errors.length, 1)
    assert.ok(errors[0] instanceof ApiError)
    assert.equal(errors[0].status, status)
    assert.equal(errors[0].requestId, `selection-${status}`)
    assert.deepEqual(action.selected(), ['old'])
    if (status === 503) assert.match(action.messages[0], /selection-503/)
    else assert.deepEqual(action.messages, [])

    // Other workspaces omit the new callback and retain the same readable onError contract.
    const legacy = selectionAction()
    await legacy.selection.cycle()
    assert.equal(legacy.messages.length, 1)
    assert.match(legacy.messages[0], new RegExp(`selection-${status}`))
    assert.deepEqual(legacy.selected(), ['old'])
  })
}

test('cancelled selection cannot forward a late denial to revoke the workspace', async t => {
  let reply!: (response: Response) => void
  const response = new Promise<Response>(resolve => { reply = resolve })
  t.mock.method(globalThis, 'fetch', () => response)
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: 'http://localhost' } } })
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  const errors: unknown[] = []
  const action = selectionAction(reason => { errors.push(reason); return true })
  const pending = action.selection.cycle()
  action.selection.clear()
  reply(new Response(JSON.stringify({ error: 'labor_workspace_forbidden' }), { status: 403 }))
  await pending
  assert.deepEqual(action.selected(), [])
  assert.deepEqual(errors, [])
  assert.deepEqual(action.messages, [])
})
