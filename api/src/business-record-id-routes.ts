import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { businessRecordModule, type BusinessRecordModule } from '../../shared/business-record-id.js'
import { primeRequestSession } from './feishu-auth.js'
import { resolveBusinessRecordId } from './business-record-ids.js'

const modulePaths: Array<[string, BusinessRecordModule]> = [
  ['/api/quotes/', 'quotation'],
  ['/api/production-workspace/', 'production'],
  ['/api/production-orders/', 'production'],
  ['/api/labor-fee-confirmations/', 'labor'],
  ['/api/supplier-contracts/', 'contract'],
]

export function registerBusinessRecordIdRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.addHook('preValidation', async (request, reply) => {
    if (!pool) return
    const path = request.url.split('?')[0]
    const module = modulePaths.find(([prefix]) => path.startsWith(prefix))?.[1]
    const params = request.params as Record<string, unknown> | undefined
    const query = request.query as Record<string, unknown> | undefined
    const looksBusiness = (value: unknown) => typeof value === 'string' && /^(BJ|SC|GF|HT)\d/.test(value)
    const key = ['recordId', 'orderId'].find((name) => looksBusiness(params?.[name]))
    const defaults = path === '/api/production-orders/defaults' && looksBusiness(query?.recordId)
    if ((!module || !key) && !defaults) return
    // Prime the session once so the immediately following route handler skips a duplicate DB round-trip.
    if (!await primeRequestSession(request, config, pool)) return
    const owner = defaults ? query : params
    const field = defaults ? 'recordId' : key!
    const expected = defaults ? 'quotation' : module!
    const value = owner![field] as string
    if (businessRecordModule(value) !== expected) return reply.code(404).send({ error: 'record_not_found' })
    const resolved = await resolveBusinessRecordId(pool, expected, value)
    if (resolved === value) return reply.code(404).send({ error: 'record_not_found' })
    owner![field] = resolved
  })
}
