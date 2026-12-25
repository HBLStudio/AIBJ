import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { isProductionKpiMonth, productionKpiMonth } from '../../shared/production-kpi.js'
import { getSessionUser } from './feishu-auth.js'
import { isOverviewRange } from './business-overview.js'
import { loadOverviewMonthlySku } from './business-overview-monthly-query.js'
import { loadProductionKpi } from './business-overview-production-kpi.js'
import { loadBusinessOverview } from './business-overview-query.js'
import { hasPolicyAction } from './permission-policies.js'

async function requireOverviewReader(request: FastifyRequest, config: AppConfig, pool: Pool | null) {
  if (!pool) return { status: 503 as const }
  try {
    const session = await getSessionUser(request, config, pool)
    if (!session) return { status: 401 as const }
    return { status: await hasPolicyAction(pool, session, 'overview', 'workspace.access') ? 200 as const : 403 as const }
  } catch (error) {
    request.log.error({ err: error }, 'Business overview access check failed')
    return { status: 503 as const }
  }
}

function sendOverviewError(request: FastifyRequest, reply: FastifyReply, status: 401 | 403 | 503) {
  if (status === 503) return reply.code(503).send({ error: 'overview_unavailable', requestId: request.id })
  return reply.code(status).send({ error: status === 401 ? 'unauthenticated' : 'overview_forbidden', requestId: request.id })
}

export async function registerBusinessOverviewRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: { month?: string } }>('/api/overview/production-kpi', async (request, reply) => {
    const access = await requireOverviewReader(request, config, pool)
    if (access.status !== 200 || !pool) return sendOverviewError(request, reply, access.status === 200 ? 503 : access.status)
    const now = new Date()
    const currentMonth = productionKpiMonth(now)
    const month = request.query.month ?? currentMonth
    if (!isProductionKpiMonth(month) || month > currentMonth) return reply.code(400).send({ error: 'invalid_overview_month', requestId: request.id })
    try {
      return await loadProductionKpi(pool, month, now)
    } catch (error) {
      request.log.error({ err: error }, 'Production KPI query failed')
      return reply.code(503).send({ error: 'overview_production_kpi_unavailable', requestId: request.id })
    }
  })

  app.get<{ Querystring: { range?: string } }>('/api/overview', async (request, reply) => {
    const access = await requireOverviewReader(request, config, pool)
    if (access.status !== 200 || !pool) return sendOverviewError(request, reply, access.status === 200 ? 503 : access.status)
    const rawRange = request.query.range
    const range = rawRange === undefined || rawRange === '' ? '7d' : rawRange
    if (!isOverviewRange(range)) return reply.code(400).send({ error: 'invalid_overview_range', requestId: request.id })
    try {
      const [overview, monthlySku] = await Promise.all([
        loadBusinessOverview(pool, range),
        loadOverviewMonthlySku(pool),
      ])
      return { ...overview, monthlySku }
    } catch (error) {
      request.log.error({ err: error }, 'Business overview query failed')
      return reply.code(503).send({ error: 'overview_unavailable', requestId: request.id })
    }
  })
}
