import type { Page, Route } from '@playwright/test'

declare global {
  interface Window {
    __quoteStream: {
      created: number
      active: number
      emit: (payload: unknown) => void
      scopeChanged: () => void
      ready: () => void
    }
  }
}

const sales = { unionId: 'stream-sales-union', name: '测试业务员', roles: [{ code: 'sales', name: '业务员' }] }

export async function mockQuoteListStream(page: Page, handler: (route: Route) => Promise<void>, user = sales) {
  await page.addInitScript(() => {
    const active = new Set<EventTarget>()
    const control = {
      created: 0,
      get active() { return active.size },
      emit: (payload: unknown) => {
        for (const source of active) source.dispatchEvent(new MessageEvent('quote.updated', { data: JSON.stringify(payload) }))
      },
      scopeChanged: () => {
        for (const source of active) source.dispatchEvent(new MessageEvent('quote.scope_changed', { data: '{}' }))
      },
      ready: () => {
        for (const source of active) source.dispatchEvent(new MessageEvent('ready', { data: '{"ok":true}' }))
      },
    }
    window.__quoteStream = control
    class MockSource extends EventTarget {
      constructor() {
        super()
        control.created += 1
        active.add(this)
        queueMicrotask(() => { if (active.has(this)) this.dispatchEvent(new Event('open')) })
      }
      close() { active.delete(this) }
    }
    window.EventSource = MockSource as unknown as typeof EventSource
  })
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user } }))
  await page.route('**/api/quotes?*', handler)
}
