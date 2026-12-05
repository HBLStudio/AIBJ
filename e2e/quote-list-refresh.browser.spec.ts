import { expect, test } from '@playwright/test'

test('quote list ready event waits for the active read and coalesces one follow-up refresh', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.fulfill({ status: 401, json: {} }))
  await page.route('**/api/auth/config', (route) => route.fulfill({ json: { configured: false } }))
  await page.goto('/')
  await page.waitForLoadState('networkidle')

  let requests = 0
  let eventStreams = 0
  let releaseFirst: (() => void) | undefined
  const firstRead = new Promise<void>((resolve) => { releaseFirst = resolve })
  await page.route('**/api/quotes?*', async (route) => {
    requests += 1
    if (requests === 1) await firstRead
    try {
      await route.fulfill({ json: { quotes: [], total: 0, summary: {}, columnFilterFields: [] } })
    } catch { /* The old behavior aborts this request; the test checks that it stays in flight. */ }
  })
  await page.route('**/api/quotes/events*', (route) => {
    eventStreams += 1
    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'event: ready\ndata: {}\n\n',
    })
  })

  await page.evaluate(async () => {
    const reactModuleUrl = new URL('/node_modules/.vite/deps/react.js', window.location.origin).href
    const reactDomModuleUrl = new URL('/node_modules/.vite/deps/react-dom_client.js', window.location.origin).href
    const hookModuleUrl = new URL('/src/useQuoteWorkspaceListData.ts', window.location.origin).href
    const [React, ReactDOM, hookModule] = await Promise.all([
      import(reactModuleUrl), import(reactDomModuleUrl), import(hookModuleUrl),
    ])
    const ReactApi = React.default ?? React
    const ReactDOMApi = ReactDOM.default ?? ReactDOM
    const root = ReactDOMApi.createRoot(document.getElementById('root')!)
    const Harness = () => {
      const [selected, setSelected] = ReactApi.useState(new Set<string>())
      hookModule.useQuoteWorkspaceListData({
        page: 1,
        pageSize: 25,
        query: '',
        status: 'all',
        columnFilters: [],
        filterLogic: 'and',
        sorts: [],
        setSelectedQuoteIds: setSelected,
      })
      return ReactApi.createElement('div', { 'data-testid': 'quote-list-refresh-harness' }, String(selected.size))
    }
    root.render(ReactApi.createElement(Harness))
  })

  try {
    await expect.poll(() => eventStreams, { timeout: 3_000 }).toBe(1)
    await expect.poll(() => requests, { timeout: 1_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(200)
    expect(requests).toBe(1)

    releaseFirst?.()
    await expect.poll(() => requests, { timeout: 1_000 }).toBe(2)
    await page.waitForTimeout(100)
    expect(requests).toBe(2)
  } finally { releaseFirst?.() }
})
