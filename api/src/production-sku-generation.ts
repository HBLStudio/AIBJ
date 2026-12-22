import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-order-workflow.js'
import { getSessionUser } from './feishu-auth.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { productionFollowerRequirementsSql } from './production-order-list-query.js'
import { parseProductionSku, productionSkuMessages, productionSkuSeriesCodes, type ProductionSkuSequenceNumbers } from './production-sku-generation-prompt.js'

const providerTimeoutMs = 90_000

type SkuGenerationRow = {
  id: string
  follower_requirements: string | null
  ai_generated_sku: string | null
}

type SkuGenerationSession = { userId: string | null; unionId: string; actingAsRole?: string | null; grayEnabled?: boolean }

export async function loadProductionSkuSequenceNumbers(queryable: Pool | PoolClient, series = productionSkuSeriesCodes): Promise<ProductionSkuSequenceNumbers> {
  const result = await queryable.query<{ series: string; max_serial: string; serial_width: number }>(
    `WITH sku_values AS (
       SELECT po.sku AS sku
         FROM production_orders po
        WHERE po.deleted_at IS NULL
       UNION ALL SELECT po.payload->>'sku' FROM production_orders po WHERE po.deleted_at IS NULL
       UNION ALL SELECT po.payload->>'followerSku' FROM production_orders po WHERE po.deleted_at IS NULL
       UNION ALL SELECT po.payload->>'aiGeneratedSku' FROM production_orders po WHERE po.deleted_at IS NULL
       UNION ALL SELECT po.payload #>> '{fields,SKU(业务提供)}' FROM production_orders po WHERE po.deleted_at IS NULL
       UNION ALL SELECT po.payload #>> '{fields,SKU(跟单提供)}' FROM production_orders po WHERE po.deleted_at IS NULL
       UNION ALL SELECT po.payload #>> '{fields,SKU(跟单填写)}' FROM production_orders po WHERE po.deleted_at IS NULL
       UNION ALL SELECT q.payload #>> '{fields,SKU}' FROM quotes q WHERE q.deleted_at IS NULL
     ), parsed AS (
       SELECT captures[1] AS series, captures[2] AS serial
         FROM sku_values
         CROSS JOIN LATERAL (SELECT regexp_match(BTRIM(sku), '^([A-Z]+)([0-9]+)(?:-|$)') AS captures) matched
        WHERE sku IS NOT NULL AND matched.captures IS NOT NULL AND captures[1] = ANY($1::text[])
     )
     SELECT series, MAX(serial::numeric)::text AS max_serial, MAX(LENGTH(serial))::int AS serial_width
       FROM parsed
      GROUP BY series`,
    [series],
  )
  const next = Object.fromEntries(series.map((code) => [code, '01']))
  for (const row of result.rows) {
    const width = Math.max(2, Number(row.serial_width) || 0)
    next[row.series] = (BigInt(row.max_serial) + 1n).toString().padStart(width, '0')
  }
  return next
}

async function findVisibleSkuRow(queryable: Pool | PoolClient, orderId: string, config: AppConfig, session: SkuGenerationSession, lock = false) {
  const conditions = ['po.deleted_at IS NULL', 'po.id = $1', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
  const values: Array<string | number | string[]> = [orderId]
  applyProductionVisibility(conditions, values, await getProductionWorkspaceRoles(queryable as unknown as Pool, session), session.unionId)
  const result = await queryable.query<SkuGenerationRow>(
    `SELECT po.id, ${productionFollowerRequirementsSql} AS follower_requirements,
            po.payload->>'aiGeneratedSku' AS ai_generated_sku
       FROM production_orders po
      WHERE ${conditions.join(' AND ')}
      LIMIT 1${lock ? ' FOR UPDATE OF po' : ''}`,
    values,
  )
  return result.rows[0] ?? null
}

async function generateSkuWithProvider(config: AppConfig, source: string, sequenceNumbers: ProductionSkuSequenceNumbers) {
  if (!config.OPENAI_API_KEY) throw Object.assign(new Error('ai_sku_generation_not_configured'), { statusCode: 503 })
  const baseUrl = config.OPENAI_BASE_URL.replace(/\/+$/, '')
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.OPENAI_MODEL,
      messages: productionSkuMessages(source, sequenceNumbers, config.OPENAI_PRODUCTION_SKU_PROMPT),
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(providerTimeoutMs),
  })
  if (response.status === 401) throw Object.assign(new Error('ai_sku_generation_invalid_api_key'), { statusCode: 502 })
  if (!response.ok) throw Object.assign(new Error('ai_sku_generation_provider_failed'), { statusCode: 502 })
  const body = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> }
  const content = body.choices?.[0]?.message?.content
  const parsed = typeof content === 'string' ? parseProductionSku(content) : null
  if (!parsed) throw Object.assign(new Error('ai_sku_generation_invalid_result'), { statusCode: 502 })
  if (sequenceNumbers[parsed.series] !== parsed.serial) throw Object.assign(new Error('ai_sku_generation_sequence_invalid'), { statusCode: 502 })
  return parsed
}

function responseError(reply: { code: (status: number) => { send: (body: { error: string }) => unknown } }, status: number, error: string) {
  return reply.code(status).send({ error })
}

export async function registerProductionSkuGenerationRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post<{ Params: { orderId: string } }>('/api/production-workspace/:orderId/generate-sku', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return responseError(reply, 401, 'unauthenticated')
    if (!pool) return responseError(reply, 503, 'database_not_configured')
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return responseError(reply, 403, 'production_workspace_forbidden')

    const sourceRow = await findVisibleSkuRow(pool, request.params.orderId, config, session)
    if (!sourceRow) return responseError(reply, 404, 'production_order_not_found')
    const source = sourceRow.follower_requirements ?? ''
    if (!source.trim()) return responseError(reply, 400, 'ai_sku_generation_follower_requirements_required')

    let sequenceNumbers: ProductionSkuSequenceNumbers
    try {
      sequenceNumbers = await loadProductionSkuSequenceNumbers(pool)
    } catch (error) {
      request.log.error({ err: error }, 'Production SKU sequence lookup failed')
      return responseError(reply, 500, 'ai_sku_generation_sequence_read_failed')
    }

    let generated: ReturnType<typeof parseProductionSku>
    try {
      generated = await generateSkuWithProvider(config, source, sequenceNumbers)
    } catch (error) {
      const failure = error as { statusCode?: number; name?: string }
      const status = failure.statusCode ?? (failure.name === 'TimeoutError' || failure.name === 'AbortError' ? 504 : 502)
      const code = failure.statusCode ? (error instanceof Error ? error.message : 'ai_sku_generation_provider_failed')
        : status === 504 ? 'ai_sku_generation_timeout' : 'ai_sku_generation_provider_failed'
      request.log.warn({ statusCode: status }, 'Production SKU generation failed')
      return responseError(reply, status, code)
    }
    if (!generated) return responseError(reply, 502, 'ai_sku_generation_invalid_result')

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const currentRoles = await getProductionWorkspaceRoles(client as unknown as Pool, session)
      if (!hasProductionWorkspaceAccess(currentRoles)) {
        await client.query('ROLLBACK')
        return responseError(reply, 403, 'production_workspace_forbidden')
      }
      const current = await findVisibleSkuRow(client, request.params.orderId, config, session, true)
      if (!current) {
        await client.query('ROLLBACK')
        return responseError(reply, 404, 'production_order_not_found')
      }
      if ((current.follower_requirements ?? '') !== source) {
        await client.query('ROLLBACK')
        return responseError(reply, 409, 'production_order_follower_requirements_changed')
      }
      if (current.ai_generated_sku !== sourceRow.ai_generated_sku) {
        await client.query('ROLLBACK')
        return responseError(reply, 409, 'ai_sku_generation_result_changed')
      }

      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`production-sku-series:${generated.series}`])
      const currentSequenceNumbers = await loadProductionSkuSequenceNumbers(client, [generated.series])
      if (currentSequenceNumbers[generated.series] !== generated.serial) {
        await client.query('ROLLBACK')
        return responseError(reply, 409, 'ai_sku_generation_sequence_changed')
      }

      await client.query(
        `UPDATE production_orders
            SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{aiGeneratedSku}', to_jsonb($2::text), true),
                updated_at = now()
          WHERE id = $1`,
        [current.id, generated.sku],
      )
      await client.query(
        `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source, id)
         VALUES ($1, $2, 'production_order.ai_sku.generate', 'production_order', $3, $4, $5, 'web', $6::uuid)`,
        [session.userId, session.actingAsRole ?? null, current.id,
          { aiGeneratedSku: current.ai_generated_sku }, { aiGeneratedSku: generated.sku }, crypto.randomUUID()],
      )
      await client.query('COMMIT')
      return { aiGeneratedSku: generated.sku }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error }, 'Production SKU writeback failed')
      return responseError(reply, 500, 'ai_sku_generation_writeback_failed')
    } finally {
      client.release()
    }
  })
}
