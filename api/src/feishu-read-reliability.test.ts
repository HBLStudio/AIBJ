import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { getQuoteRecord } from './feishu-base.js'
import { readNewQuoteRecord } from './feishu-new-quote-read.js'
import { persistJobFailure } from '../../worker/src/job-failure.js'

for (const chain of ['quote', 'new_quote'] as const) {
  const cfg = () => loadConfig({
    NODE_ENV: 'test', FEISHU_APP_ID: `synthetic-${chain}`, FEISHU_APP_SECRET: 'synthetic',
    FEISHU_QUOTE_BASE_TOKEN: 'synthetic-base', FEISHU_QUOTE_TABLE_ID: 'synthetic-table',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'synthetic-labor', FEISHU_NEW_QUOTE_TABLE_ID: 'synthetic-labor-table',
    EXTERNAL_REQUEST_TIMEOUT_MS: '1000',
  })
  const read = (config: ReturnType<typeof cfg>) => chain === 'quote'
    ? getQuoteRecord(config, 'recSynthetic')
    : readNewQuoteRecord(config, 'synthetic-labor', 'synthetic-labor-table', 'recSynthetic')
  for (const mode of ['headers', 'stalled', 'slow'] as const) {
    test(`${chain}: ${mode} is bounded by one complete response deadline`, { timeout: 4000 }, async t => {
      let cancelled = false
      t.mock.method(globalThis, 'fetch', async (input: unknown, init?: RequestInit) => {
        if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'synthetic' })
        const signal = init!.signal!
        if (mode === 'headers') return new Promise<Response>((_, reject) => {
          signal.addEventListener('abort', () => { cancelled = true; reject(signal.reason) }, { once: true })
        })
        let interval: ReturnType<typeof setInterval> | undefined
        const body = new ReadableStream({ start(controller) {
          if (mode === 'slow') interval = setInterval(() => controller.enqueue(new TextEncoder().encode(' ')), 30)
          signal.addEventListener('abort', () => { clearInterval(interval); cancelled = true; controller.error(signal.reason) }, { once: true })
        }, cancel() { clearInterval(interval); cancelled = true } })
        t.after(() => clearInterval(interval))
        return new Response(body)
      })
      const started = Date.now()
      await assert.rejects(read(cfg()), /external_request_timeout/)
      assert.ok(Date.now() - started < 2500)
      assert.equal(cancelled, true)
    })
  }
  test(`${chain}: Retry-After reaches persistent scheduling beyond attempt six`, async t => {
    t.mock.method(globalThis, 'fetch', async (input: unknown) => Response.json(
      String(input).includes('/auth/') ? { tenant_access_token: 'synthetic' } : { code: 99991400, msg: 'Too Many Requests' },
      String(input).includes('/auth/') ? {} : { status: 429, headers: { 'Retry-After': '120' } }))
    const error = await read(cfg()).catch(e => e)
    assert.equal(error.retryAfterMs, 120000)
    for (let attempts = 1; attempts <= 7; attempts++) {
      let state: unknown, delay: unknown
      await persistJobFailure({ query: async (sql: string, values?: unknown[]) => {
        if (sql.startsWith('UPDATE jobs') && sql.includes('lease_owner = NULL')) { state = values?.[2]; delay = values?.[3] }
        return { rows: [], rowCount: 1 }
      } } as never, { id: 'synthetic-job', job_type: `feishu.${chain}.sync`, payload: { recordId: 'recSynthetic' },
        attempts, max_attempts: 6 }, error, 'synthetic-worker')
      assert.equal(state, 'retrying')
      assert.ok(Number(delay) >= 120000)
    }
  })
}
