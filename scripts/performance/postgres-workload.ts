import { measureConcurrentProduction } from './production-concurrency.js'
import os from 'node:os'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { realpath } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { Client, Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerProductionListRoutes } from '../../api/src/production-order-list-routes.js'
import { registerQuoteListRoutes } from '../../api/src/quote-list-routes.js'
import { registerLaborListRoutes } from '../../api/src/labor-list-routes.js'
import { measure, summarize } from './measurement.js'
import { verifyListSearchCounts } from './verify-list-search.js'
import { seedListFixtures, syntheticSession } from './postgres-fixtures.js'
import type { MeasurementOptions } from './workloads.js'

export function validateIsolatedDatabase(env: Record<string, string | undefined>) {
  const nonce = env.AIBJ_PERFORMANCE_NONCE ?? ''
  const cluster = path.resolve(env.AIBJ_PERFORMANCE_CLUSTER ?? '.')
  const relative = path.relative(os.tmpdir(), cluster).split(path.sep)
  const url = new URL(env.DATABASE_URL ?? '')
  if (env.NODE_ENV !== 'test' || env.AIBJ_TEST_MODE !== '1' || !/^[a-f0-9]{24}$/.test(nonce)
    || url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || !url.port
    || url.username !== `perf_${nonce}` || url.pathname !== `/aibj_perf_${nonce}` || url.search
    || relative.length !== 2 || !relative[0]!.startsWith('aibj-perf-pg-') || relative[1] !== 'cluster') {
    throw new Error('unsafe_database_target')
  }
  return { nonce, cluster, connectionString: url.href }
}

export function intervalUnionMs(intervals: number[][]) {
  let end = -Infinity
  let total = 0
  for (const [start, stop] of [...intervals].sort((a, b) => a[0]! - b[0]!)) {
    total += Math.max(0, stop! - Math.max(start!, end))
    end = Math.max(end, stop!)
  }
  return total
}

function phaseFor(sql: string) {
  return sql.includes('FROM auth_sessions') ? 'session'
    : sql.includes('FROM role_assignments') || sql.includes('permission_policies') ? 'permissions'
    : /^\s*SELECT (po|l)\.id,/.test(sql) ? 'pageRecords'
    : /COUNT\(\*\)/.test(sql) ? 'counts' : 'filterOptionsOrPeople'
}

export async function measurePostgresLists(options: MeasurementOptions, env: Record<string, string | undefined>) {
  const target = validateIsolatedDatabase(env)
  const client = new Client({ connectionString: target.connectionString, connectionTimeoutMillis: 5000 })
  let version = ''
  let migrations = 0
  try {
    await client.connect()
    const identity = await client.query(`SELECT current_setting('data_directory') AS directory,
      current_setting('server_version') AS version, (SELECT COUNT(*)::int FROM schema_migrations) AS migrations`)
    if (await realpath(identity.rows[0].directory) !== await realpath(target.cluster)) throw new Error('cluster_identity_mismatch')
    version = identity.rows[0].version
    migrations = identity.rows[0].migrations
    await seedListFixtures(client, options.rows)
  } finally { await client.end() }

  const rawPool = new Pool({
    connectionString: target.connectionString, max: 8, connectionTimeoutMillis: 5000,
    options: '-c default_transaction_read_only=on -c statement_timeout=15000',
  })
  const routeErrors: string[] = []
  const app = Fastify({ logger: { level: 'error', stream: { write: (line: string) => { const entry = JSON.parse(line); routeErrors.push(String(entry.err?.message ?? 'unknown')) } } } })
  let intervals: Record<string, number[][]> = {}
  let queryCount = 0
  let queryErrors = 0
  const instrumented = {
    query: async (sql: string, values?: unknown[]) => {
      if (!/^\s*(SELECT|WITH)\b/i.test(sql)) throw new Error('non_read_query')
      queryCount++
      const start = performance.now()
      try { return await rawPool.query(sql, values) }
      catch (error) { queryErrors++; throw error }
      finally { (intervals[phaseFor(sql)] ??= []).push([start, performance.now()]) }
    },
  } as unknown as Pool
  const routes = []
  let equivalenceChecks = 0
  let concurrentProduction: Awaited<ReturnType<typeof measureConcurrentProduction>> = []
  try {
    equivalenceChecks = await verifyListSearchCounts(rawPool)
    await app.register(cookie)
    const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'perf_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'false' })
    await registerProductionListRoutes(app, config, instrumented)
    await registerLaborListRoutes(app, config, instrumented)
    await registerQuoteListRoutes(app, config, instrumented)
    for (const kind of ['quote', 'production', 'labor', 'contract'] as const) {
      for (const variant of ['default', 'filtered', 'sku', 'missing', 'deep-page'] as const) {
        const pageSize = Math.min(25, options.rows)
        const page = variant === 'deep-page' ? Math.ceil((kind === 'contract' ? Math.ceil(options.rows / 3) : options.rows) / pageSize) : 1
        const params = new URLSearchParams({ pageSize: String(pageSize), page: String(page) })
        if (variant === 'filtered') {
          params.set('query', 'perf-')
          params.set('columnFilters', JSON.stringify([{ field: 'sku', values: ['PERF-'] }]))
          if (kind === 'labor') params.set('status', '老板审核')
        }
        if (variant === 'sku') params.set('query', `perf-${options.rows}`)
        if (variant === 'missing') params.set('query', 'not-found-synthetic')
        const expectedTotal = variant === 'missing' ? 0 : variant === 'sku'
          ? (kind === 'contract' && options.rows % 3 !== 2 ? 0 : 1)
          : kind === 'contract' ? Math.floor((options.rows + 1) / 3)
          : kind === 'labor' && variant === 'filtered' ? Math.floor(options.rows / 3) : options.rows
        const expectedRows = Math.min(pageSize, Math.max(0, expectedTotal - (page - 1) * pageSize))
        const phaseSamples: Record<string, number[]> = {}
        const queryCounts: number[] = []
        let resultSignature = ''
        let invocation = 0
        let failedQueries = 0
        const validationFailures: string[] = []
        const measurement = await measure(options.warmups, options.runs, async () => {
          const measured = invocation++ >= options.warmups
          intervals = {}; queryCount = 0; queryErrors = 0
          const endpoint = { quote: '/api/quotes', production: '/api/production-workspace', labor: '/api/labor-fee-confirmations', contract: '/api/supplier-contracts' }[kind]
          const response = await app.inject({ method: 'GET', url: `${endpoint}?${params}`,
            headers: { cookie: `perf_session=${syntheticSession}` } })
          failedQueries += queryErrors
          if (response.statusCode !== 200 || queryErrors) { validationFailures.push(`status:${response.statusCode}:queries:${queryErrors}`); throw new Error('list_query_failed') }
          const body = response.json()
          const records = kind === 'quote' ? body.quotes : body.records
          if (body.total !== expectedTotal || records.length !== expectedRows
            || records.some((record: { sku: string }) => !record.sku?.startsWith('PERF-'))) { validationFailures.push(`total:${body.total}:rows:${records.length}:sku:${records[0]?.sku}`); throw new Error('list_result_mismatch') }
          const signature = createHash('sha256').update(JSON.stringify({
            records: records.map((record: { id?: string; localId?: string; sku?: string }) => [record.id ?? record.localId, record.sku]),
            total: body.total, summary: body.summary, categories: body.categories, columnFilterFields: body.columnFilterFields, permissions: body.permissions,
          })).digest('hex')
          if (resultSignature && signature !== resultSignature) throw new Error('unstable_list_results')
          resultSignature = signature
          if (measured) {
            queryCounts.push(queryCount)
            for (const [phase, spans] of Object.entries(intervals)) (phaseSamples[phase] ??= []).push(intervalUnionMs(spans))
          }
        })
        routes.push({
          kind, variant, page, pageSize, expectedTotal, expectedRows, measurement, failedQueries, queryCounts, validationFailures, resultSignature,
          phases: Object.fromEntries(Object.entries(phaseSamples).map(([name, samples]) => [name, summarize(samples)])),
          phaseSamplesMs: phaseSamples,
        })
      }
    }
    concurrentProduction = await measureConcurrentProduction(app, options)
  } finally {
    await app.close()
    await rawPool.end()
  }
  return {
    ok: routes.every(route => !route.measurement.errors && !route.measurement.warmupErrors && !route.failedQueries) && concurrentProduction.every(item => !item.batch.errors && !item.batch.warmupErrors) && !routeErrors.length,
    equivalenceChecks, database: { status: 'measured_isolated_postgresql', version, migrations, poolSize: 8, readOnlyQueries: true, concurrentProduction,
      routeErrors, sampleRowsPerTable: options.rows, syntheticTables: 6, connectionSource: '本次新建一次性集群', routes },
  }
}
