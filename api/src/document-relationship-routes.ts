import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { documentKinds, type DocumentDirection, type DocumentKind, type DocumentNode, type DocumentRelationship, type DocumentRelationshipGraph, type DocumentRelationshipPage } from '../../shared/document-relationships.js'
import { productionWorkspaceVisibleSql } from '../../shared/production-workspace-views.js'
import { businessRecordIdJoin } from './business-record-ids.js'
import { applyContractVisibility } from './contract-access.js'
import { documentEdgesSql } from './document-relationship-edges.js'
import { getSessionUser } from './feishu-auth.js'
import { payloadFieldTextSql } from './labor-list-query.js'
import {
  applyLaborVisibility, CONTRACT_WORKSPACE_VISIBLE_SQL, getContractWorkspaceRoles, getWorkspaceRoles,
  hasContractWorkspaceAccess, hasLaborWorkspaceAccess,
} from './labor-workspace-access.js'
import { applyProductionVisibility, getProductionWorkspaceRoles, hasProductionWorkspaceAccess } from './production-order-access.js'
import { productionListFromSqlFor } from './production-order-list-query.js'
import { getPolicyActionKeys } from './permission-policies.js'
import { getProductionSameOwnerPolicy } from './production-same-owner-access.js'
import { productionVisibleListExpressions } from './production-same-owner-list-policy.js'
import { hasProductionOwnerRole } from '../../shared/production-entry.js'
import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { getQuoteScope, quoteScopeCondition } from './quote-access.js'
import { canViewTestRecords, testRecordSql } from './test-record-scope.js'

type Session = NonNullable<Awaited<ReturnType<typeof getSessionUser>>>
type QueryValues = Array<string | number | string[]>
type VisibleDocuments = { from: string; id: string; scope: string; sku: string; conditions: string[] }
type RelationshipNeighbor = DocumentNode & { source_kind: DocumentKind; source_id: string; direction: DocumentDirection; relations: DocumentRelationship['relations'] }

const quoteSkuSql = `NULLIF(BTRIM(${payloadFieldTextSql('q.payload', 'SKU')}), '')`
const productionQuoteSkuSql = `NULLIF(BTRIM(${payloadFieldTextSql('pq.payload', 'SKU')}), '')`

const pageSize = 10
const paramsSchema = z.object({ kind: z.enum(documentKinds), id: z.uuid() })
const querySchema = z.object({ direction: z.enum(['upstream', 'downstream']), page: z.coerce.number().int().min(1).max(10000).default(1) })
const directions = ['upstream', 'downstream'] as const
const documentKey = (node: Pick<DocumentNode, 'kind' | 'id'>) => `${node.kind}/${node.id}`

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

  const canSeeSupplier = productionRoles.has('super_admin') || productionRoles.has('workspace_reader') || productionRoles.has('workspace_editor') || !productionRoles.has('sales')
  let sameOwnerSql = 'FALSE'
  if (!canSeeSupplier && hasProductionWorkspaceAccess(productionRoles)) {
    const actionKeys = await getPolicyActionKeys(pool, session, 'production')
    const sameOwnerPolicy = await getProductionSameOwnerPolicy(pool, session, productionRoles, actionKeys)
    if (sameOwnerPolicy || (hasProductionOwnerRole(productionRoles) && hasProductionFollowerRole(productionRoles)
      && actionKeys.has('production.order.edit_sales') && actionKeys.has('production.order.edit_follower'))) {
      const unionId = `$${values.push(session.unionId)}`
      sameOwnerSql = `(po.salesperson_union_id = ${unionId} AND COALESCE(NULLIF(po.handler_union_id, ''), NULLIF(po.payload->>'handlerId', '')) = ${unionId})`
    }
  }
  const productionSku = productionVisibleListExpressions(canSeeSupplier, sameOwnerSql).sku!.expression

  return {
    quotation: { from: 'quotes q', id: 'q.id', scope: testRecordSql('q'), sku: quoteSkuSql, conditions: ['q.deleted_at IS NULL', quoteCondition ?? 'TRUE'] },
    production: { from: productionListFromSqlFor(productionSku), id: 'po.id', scope: testRecordSql('po'), sku: `NULLIF(BTRIM(${productionSku}), '')`, conditions: productionConditions },
    labor: { from: 'labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id', id: 'l.id', scope: testRecordSql('pq'), sku: productionQuoteSkuSql, conditions: laborConditions },
    contract: { from: 'supplier_contracts c JOIN production_quotes pq ON pq.id = c.production_quote_id', id: 'c.id', scope: testRecordSql('pq'), sku: productionQuoteSkuSql, conditions: contractConditions },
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
    return `SELECT edge.kind, edge.id, business.business_id, (${target.sku}) AS sku, edge.relation FROM edges edge
      JOIN ${target.from} ON ${target.id} = edge.id
      ${businessRecordIdJoin('business', kind, target.id)}
      CROSS JOIN root
      WHERE edge.kind = '${kind}' AND (${target.scope}) = root.is_test AND ${target.conditions.join(' AND ')}`
  }).join('\nUNION ALL\n')

  const result = await pool.query<{ root: DocumentNode; items: DocumentRelationship[] }>(`
    WITH root AS (
      SELECT ${root.id} AS id, business.business_id, (${root.sku}) AS sku, (${root.scope}) AS is_test
      FROM ${root.from} ${businessRecordIdJoin('business', input.kind, root.id)}
      WHERE ${rootConditions.join(' AND ')}
    ), edges AS (${documentEdgesSql(input.kind, input.direction)}), permitted AS (${permittedEdges}), neighbors AS (
      SELECT kind, id, business_id, sku, array_agg(DISTINCT relation ORDER BY relation) AS relations
      FROM permitted GROUP BY kind, id, business_id, sku ORDER BY kind, id LIMIT $2 OFFSET $3
    )
    SELECT jsonb_build_object('kind', '${input.kind}', 'id', root.id, 'businessId', root.business_id, 'sku', root.sku) AS root,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('node', jsonb_build_object('kind', kind, 'id', id, 'businessId', business_id, 'sku', sku),
        'relations', relations) ORDER BY kind, id) FROM neighbors), '[]'::jsonb) AS items
    FROM root`, values)
  const row = result.rows[0]
  return row ? { root: row.root, items: row.items.slice(0, pageSize), hasMore: row.items.length > pageSize } : null
}

async function loadDocumentRelationshipGraph(pool: Pool, session: Session, config: AppConfig, input: { kind: DocumentKind; id: string }): Promise<DocumentRelationshipGraph | null> {
  const values: QueryValues = [input.id, [], []]
  const visible = await documentVisibility(pool, session, config, values)
  const root = visible[input.kind]
  const rootConditions = [...root.conditions, `${root.id} = $1::uuid`]
  if (!canViewTestRecords(session.unionId) || session.actingAsRole) rootConditions.push(`NOT (${root.scope})`)
  const rootSql = `SELECT ${root.id} AS id, business.business_id AS "businessId", (${root.sku}) AS sku, (${root.scope}) AS is_test
    FROM ${root.from} ${businessRecordIdJoin('business', input.kind, root.id)} WHERE ${rootConditions.join(' AND ')}`
  const adjacentSql = documentKinds.flatMap((kind) => directions.map((direction) => `
    SELECT neighbor.*, '${direction}' AS direction FROM (${documentEdgesSql(kind, direction, 'source.id')}) neighbor
    WHERE source.kind = '${kind}'`)).join('\nUNION ALL\n')
  const permittedSql = documentKinds.map((kind) => {
    const target = visible[kind]
    return `SELECT edge.*, business.business_id AS "businessId", (${target.sku}) AS sku FROM edges edge
      JOIN ${target.from} ON ${target.id} = edge.id
      ${businessRecordIdJoin('business', kind, target.id)}
      CROSS JOIN root WHERE edge.kind = '${kind}' AND (${target.scope}) = root.is_test AND ${target.conditions.join(' AND ')}`
  }).join('\nUNION ALL\n')

  const client = await pool.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const nodes = new Map<string, DocumentNode>()
    const edges = new Map<string, DocumentRelationshipGraph['edges'][number]>()
    const queue: DocumentNode[] = [{ ...input, businessId: null, sku: null }]
    let rootNode: DocumentNode | null = null
    for (let offset = 0; offset < queue.length;) {
      const batch = queue.slice(offset, offset + 64)
      offset += batch.length
      values[1] = batch.map(({ kind }) => kind)
      values[2] = batch.map(({ id }) => id)
      const { rows } = await client.query<{ businessId: string | null; sku: string | null; neighbors: RelationshipNeighbor[] }>(`
        WITH root AS (${rootSql}), edges AS (
          SELECT source.kind AS source_kind, source.id AS source_id, adjacent.*
          FROM unnest($2::text[], $3::uuid[]) source(kind, id) CROSS JOIN LATERAL (${adjacentSql}) adjacent
        ), permitted AS (${permittedSql}), neighbors AS (
          SELECT source_kind, source_id, direction, kind, id, "businessId", sku, array_agg(DISTINCT relation ORDER BY relation) AS relations
          FROM permitted GROUP BY source_kind, source_id, direction, kind, id, "businessId", sku
        ) SELECT root."businessId", root.sku, COALESCE((SELECT jsonb_agg(neighbors ORDER BY source_kind, source_id, direction, kind, id) FROM neighbors), '[]'::jsonb) AS neighbors
        FROM root`, values)
      if (!rows.length) break
      if (!rootNode) {
        rootNode = { ...input, businessId: rows[0]!.businessId, sku: rows[0]!.sku ?? null }
        nodes.set(documentKey(rootNode), rootNode)
      }
      for (const neighbor of rows[0]!.neighbors) {
        const node = { kind: neighbor.kind, id: neighbor.id, businessId: neighbor.businessId, sku: neighbor.sku ?? null }
        const nodeKey = documentKey(node)
        if (!nodes.has(nodeKey)) {
          nodes.set(nodeKey, node)
          queue.push(node)
        }
        const source = { kind: neighbor.source_kind, id: neighbor.source_id }
        const [from, to] = neighbor.direction === 'upstream' ? [node, source] : [source, node]
        const key = `${documentKey(from)}>${documentKey(to)}`
        const relations = [...new Set([...(edges.get(key)?.relations ?? []), ...neighbor.relations])].sort()
        edges.set(key, { from: { kind: from.kind, id: from.id }, to: { kind: to.kind, id: to.id }, relations })
      }
    }
    await client.query('COMMIT')
    return rootNode ? { root: rootNode, nodes: [...nodes.values()], edges: [...edges.values()] } : null
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function registerDocumentRelationshipRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/document-relationships/:kind/:id/graph', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const params = paramsSchema.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'document_relationship_query_invalid' })
    const result = await loadDocumentRelationshipGraph(pool, session, config, params.data)
    return result ?? reply.code(404).send({ error: 'document_relationship_not_found' })
  })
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
