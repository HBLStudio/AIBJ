import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionListRoutes } from '../../api/src/production-order-list-routes.js'
import { registerLaborListRoutes } from '../../api/src/labor-list-routes.js'

// This records actual route query topology, never database latency.
// There is no pg.Client/Pool, TCP listener, real session or artificial delay.
export async function inspectListBoundaries() {
  const routes = []
  for (const kind of ['production', 'labor'] as const) {
    for (const variant of ['default', 'filtered', 'deep-page'] as const) {
      let inFlight = 0
      let maxInFlight = 0
      let queryCount = 0
      const phases: Record<string, number> = {}
      const pool = {
        query: async (sql: string, values: unknown[] = []) => {
          if (!/^\s*(SELECT|WITH)\b/i.test(sql)) throw new Error('non_read_query')
          const binds = [...sql.matchAll(/\$(\d+)/g)].map(match => Number(match[1]))
          if (values.length !== Math.max(0, ...binds)) throw new Error('invalid_bind_count')
          queryCount++
          inFlight++
          maxInFlight = Math.max(maxInFlight, inFlight)
          const phase = sql.includes('FROM auth_sessions') ? 'session'
            : sql.includes('FROM role_assignments') || sql.includes('permission_policies') ? 'permissions'
            : /^\s*SELECT (po|l)\.id,/.test(sql) ? 'page_records'
            : /COUNT\(\*\)/.test(sql) ? 'counts' : 'filter_options'
          phases[phase] = (phases[phase] ?? 0) + 1
          try {
            // One microtask yields to sibling queries; no simulated I/O time is measured.
            await Promise.resolve()
            if (phase === 'session') return { rows: [{
              union_id: 'on_synthetic_perf', user_id: 'synthetic-perf',
              name: '合成样本', avatar_url: null, acting_as_role: null, gray_enabled: false,
            }] }
            if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
            return { rows: [] }
          } finally { inFlight-- }
        },
      } as unknown as Pool
      const app = Fastify({ logger: false })
      try {
        await app.register(cookie)
        const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'perf_session' })
        if (kind === 'production') await registerProductionListRoutes(app, config, pool)
        else await registerLaborListRoutes(app, config, pool)
        const params = new URLSearchParams({ pageSize: '50' })
        if (variant === 'deep-page') params.set('page', '100')
        if (variant === 'filtered') {
          params.set('query', '合成样本')
          params.set('columnFilters', JSON.stringify([{ field: 'sku', values: ['合成'] }]))
          if (kind === 'labor') params.set('status', '老板审核')
        }
        const endpoint = kind === 'production' ? '/api/production-workspace' : '/api/labor-fee-confirmations'
        const response = await app.inject({
          method: 'GET', url: `${endpoint}?${params}`,
          headers: { cookie: 'perf_session=synthetic-only' },
        })
        if (response.statusCode !== 200) throw new Error('route_probe_failed')
        routes.push({ kind, variant, queryCount, maxInFlight, phases, responseStatus: response.statusCode })
      } finally { await app.close() }
    }
  }
  return {
    status: 'not_measured' as const,
    reason: '仅核对真实列表路由的查询边界；使用空结果替身，未连接或执行PostgreSQL。',
    simulatedDelayMs: 0, syntheticReturnedRows: 0, databaseConnections: 0, routes,
  }
}
