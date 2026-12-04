import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { documentKinds, type DocumentDirection, type DocumentKind, type DocumentNode, type DocumentRelationship, type DocumentRelationshipPage } from '../../shared/document-relationships.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { businessRecordIdJoin } from './business-record-ids.js'
import { applyContractVisibility } from './contract-access.js'
import { documentEdgesSql } from './document-relationship-edges.js'
import { getSessionUser } from './feishu-auth.js'
import {
  applyLaborVisibility, CONTRACT_WORKSPACE_VISIBLE_SQL, getContractWorkspaceRoles, getWorkspaceRoles,
  hasContractWorkspaceAccess, hasLaborWorkspaceAccess,
} from './labor-workspace-access.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { getQuoteScope, quoteScopeCondition } from './quote-access.js'
import { canViewTestRecords, testRecordSql } from './test-record-scope.js'

type Session = NonNullable<Awaited<ReturnType<typeof getSessionUser>>>
type QueryValues = Array<string | number | string[]>
type VisibleDocuments = { from: string; id: string; scope: string; conditions: string[] }

const pageSize = 10
const paramsSchema = z.object({ kind: z.enum(documentKinds), id: z.uuid() })
const querySchema = z.object({ direction: z.enum(['upstream', 'downstream']), page: z.coerce.number().int().min(1).max(10000).default(1) })

async function documentVisibility(pool: Pool, session: Session, config: AppConfig, values: QueryValues) {
  const [quoteScope, productionRoles, laborRoles, contractRoles] = await Promise.all([
    getQuoteScope(pool, session), getProductionWorkspaceRoles(pool, session), getWorkspaceRoles(pool, session), getContractWorkspaceRoles(pool, session),
  ])
  const quoteCondition = quoteScopeCondition(quoteScope, (value) => `$${values.push(value)}`)
  const productionConditions = ['po.deleted_at IS NULL', productionWorkspaceVisibleSql('po', config.PRODUCTION_WORKSPACE_TEST_ONLY)]
  const laborConditions = ['l.deleted_at IS NULL', 'pq.deleted_at IS NULL']
  const contractConditions = ['c.deleted_at IS NULL', 'pq.deleted_at IS NULL', CONTRACT_WORKSPACE_VISIBLE_SQL]

  if (hasProductionWorkspaceAccess(productionRoles)) applyProductionVisibility(productionConditions, values, productionRoles, session.unionId)
  else productionConditions.push('FALSE')
  if (hasLaborWorkspaceAccess(laborRoles)) applyLaborVisibility(laborConditions, values, laborRoles, session.unionId)
  else laborConditions.push('FALSE')
  if (hasContractWorkspaceAccess(contractRoles)) applyContractVisibility(contractConditions, values, contractRoles, session.unionId)
  else contractConditions.push('FALSE')

  return {
    quotation: { from: 'quotes q', id: 'q.id', scope: testRecordSql('q'), conditions: ['q.deleted_at IS NULL', quoteCondition ?? 'TRUE'] },
    production: { from: 'production_orders po', id: 'po.id', scope: testRecordSql('po'), conditions: productionConditions },
    labor: { from: 'labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id', id: 'l.id', scope: testRecordSql('pq'), conditions: laborConditions },
    contract: { from: 'supplier_contracts c JOIN production_quotes pq ON pq.id = c.production_quote_id', id: 'c.id', scope: testRecordSql('pq'), conditions: contractConditions },
  } satisfies Record<DocumentKind, VisibleDocuments>
}

export async function loadDocumentRelationshipPage(
  pool: Pool, session: Session, config: AppConfig,
  input: { kind: DocumentKind; id: string; direction: DocumentDirection; page: number },
): Promise<DocumentRelationshipPage | null> {
  const values: QueryValues = [input.id, pageSize + 1, (input.page - 1) * pageSize]
  const visible = await documentVisibility(pool, session, config, values)
  const root = visible[input.kind]
  const rootConditions = [...root.conditions, `${root.id} = $1::uuid`]
  if (!canViewTestRecords(session.unionId) || session.actingAsRole) rootConditions.push(`NOT (${root.scope})`)

  const permittedEdges = documentKinds.map((kind) => {
    const target = visible[kind]
    return `SELECT edge.kind, edge.id, business.business_id, edge.relation FROM edges edge
      JOIN ${target.from} ON ${target.id} = edge.id
      ${businessRecordIdJoin('business', kind, target.id)}
      CROSS JOIN root
      WHERE edge.kind = '${kind}' AND (${target.scope}) = root.is_test AND ${target.conditions.join(' AND ')}`
  }).join('\nUNION ALL\n')

  const result = await pool.query<{ root: DocumentNode; items: DocumentRelationship[] }>(`
    WITH root AS (
      SELECT ${root.id} AS id, business.business_id, (${root.scope}) AS is_test
      FROM ${root.from} ${businessRecordIdJoin('business', input.kind, root.id)}
      WHERE ${rootConditions.join(' AND ')}
    ), edges AS (${documentEdgesSql(input.kind, input.direction)}), permitted AS (${permittedEdges}), neighbors AS (
      SELECT kind, id, business_id, array_agg(DISTINCT relation ORDER BY relation) AS relations
      FROM permitted GROUP BY kind, id, business_id ORDER BY kind, id LIMIT $2 OFFSET $3
    )
    SELECT jsonb_build_object('kind', '${input.kind}', 'id', root.id, 'businessId', root.business_id) AS root,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('node', jsonb_build_object('kind', kind, 'id', id, 'businessId', business_id),
        'relations', relations) ORDER BY kind, id) FROM neighbors), '[]'::jsonb) AS items
    FROM root`, values)
  const row = result.rows[0]
  return row ? { root: row.root, items: row.items.slice(0, pageSize), hasMore: row.items.length > pageSize } : null
}

export async function registerDocumentRelationshipRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/document-relationships/:kind/:id', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const params = paramsSchema.safeParse(request.params)
    const query = querySchema.safeParse(request.query)
    if (!params.success || !query.success) return reply.code(400).send({ error: 'document_relationship_query_invalid' })
    const result = await loadDocumentRelationshipPage(pool, session, config, { ...params.data, ...query.data })
    return result ?? reply.code(404).send({ error: 'document_relationship_not_found' })
  })
}
