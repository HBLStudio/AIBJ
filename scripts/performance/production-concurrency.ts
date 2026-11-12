import { performance } from 'node:perf_hooks'
import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { measure, summarize } from './measurement.js'
import { syntheticSession } from './postgres-fixtures.js'
import type { MeasurementOptions } from './workloads.js'

/** Separate from serial query-phase samples: distinct sessions, read-only routes. */
export async function measureConcurrentProduction(app: FastifyInstance, options: MeasurementOptions) {
  const results = []
  for (const users of [1, 3, 5]) {
    const samples: Record<string, number[]> = {}
    const signatures = new Map<string, string>()
    let invocation = 0
    const batch = await measure(options.warmups, options.runs, async () => {
      const measured = invocation++ >= options.warmups
      // Each person browses, searches and changes page sequentially; people overlap.
      const settled = await Promise.allSettled(Array.from({ length: users }, async (_, index) => {
        const size = Math.min(25, options.rows)
        for (const variant of ['default', 'sku', 'page'] as const) {
          const page = variant === 'page' && options.rows > size ? 2 : 1
          const params = new URLSearchParams({ pageSize: String(size), page: String(page) })
          if (variant === 'sku') params.set('query', 'PERF-' + options.rows)
          const start = performance.now()
          const response = await app.inject({ method: 'GET', url: '/api/production-workspace?' + params,
            headers: { cookie: `perf_session=${syntheticSession}-${index + 1}` } })
          const elapsed = performance.now() - start
          if (response.statusCode !== 200) throw new Error('concurrent_request_failed')
          const body = response.json()
          const expectedTotal = variant === 'sku' ? 1 : options.rows
          const expectedRows = Math.min(size, Math.max(0, expectedTotal - (page - 1) * size))
          if (body.total !== expectedTotal || body.records.length !== expectedRows
            || body.records.some((row: { sku: string }) => !row.sku?.startsWith('PERF-'))) throw new Error('concurrent_result_mismatch')
          const key = index + ':' + variant
          const signature = createHash('sha256').update(JSON.stringify({ records: body.records, summary: body.summary, total: body.total })).digest('hex')
          if (signatures.has(key) && signatures.get(key) !== signature) throw new Error('concurrent_result_unstable')
          signatures.set(key, signature)
          if (measured) (samples[variant] ??= []).push(elapsed)
        }
      }))
      if (settled.some(result => result.status === 'rejected')) throw new Error('concurrent_batch_failed')
    })
    results.push({ users, distinctSessions: users, requestsPerBatch: users * 3, batch,
      requests: Object.fromEntries(Object.entries(samples).map(([variant, values]) => [variant, { timing: summarize(values), samplesMs: values }])),
      boundary: '本机进程内真实列表路由；包含会话、权限与连接池等待；没有公网、浏览器或写入',
    })
  }
  return results
}
