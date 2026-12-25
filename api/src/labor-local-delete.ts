import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { canDeleteDesignDevLabor } from '../../shared/labor-local-delete.js'
import { getSessionUser } from './feishu-auth.js'
import { laborListStatusSql } from './contract-void-status.js'
import { contractProductionOrderJoin, getWorkspaceRoles, hasLaborWorkspaceAccess, loadVisibleLaborRow, MAX_RECORD_ID_LENGTH, type LaborQueryRow } from './labor-workspace-access.js'
import { isDirectDesignDevLaborEntry } from './labor-local-delete-policy.js'
import { canAccessTestRecord } from './test-record-scope.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function collectPayloadAssetIds(value: unknown, out: Set<string>) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) collectPayloadAssetIds(item, out)
    return
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'asset_id' && typeof item === 'string' && UUID_RE.test(item.trim())) {
      out.add(item.trim().toLowerCase())
    } else if (item && typeof item === 'object') {
      collectPayloadAssetIds(item, out)
    }
  }
}

async function cleanupDeletedAssetFiles(businessDataDir: string, laborId: string, storagePaths: string[]) {
  if (!businessDataDir) return
  const root = path.resolve(businessDataDir)
  for (const rel of storagePaths) {
    if (!rel) continue
    const abs = path.resolve(root, rel)
    const relative = path.relative(root, abs)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue
    await fs.unlink(abs).catch(() => undefined)
  }
  if (UUID_RE.test(laborId)) {
    for (const folder of ['labor-fee-assets', 'comment-assets']) {
      const dir = path.resolve(root, folder, laborId)
      const relative = path.relative(root, dir)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue
      await fs.rmdir(dir).catch(() => undefined)
    }
  }
}

export async function registerLaborLocalDeleteRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.delete<{ Params: { recordId: string } }>('/api/labor-fee-confirmations/:recordId', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      if (!session.userId) return reply.code(403).send({ error: 'labor_local_delete_forbidden' })
      const recordId = request.params.recordId.trim()
      if (!recordId || recordId.length > MAX_RECORD_ID_LENGTH) return reply.code(400).send({ error: 'invalid_record_id' })
      const roles = await getWorkspaceRoles(pool, session)
      if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
      const row = await loadVisibleLaborRow(pool, recordId, roles, session.unionId)
      if (!row) return reply.code(404).send({ error: 'labor_not_found' })
      const allowed = (current: LaborQueryRow) => canDeleteDesignDevLabor(roles, session.unionId, {
        isDirectDesignDevEntry: isDirectDesignDevLaborEntry(current),
        laborStatus: current.labor_status, quoterUnionId: current.quoter_union_id,
      })
      if (!allowed(row)) return reply.code(403).send({ error: 'labor_local_delete_forbidden' })
      const client = await pool.connect()
      let discard = false
      const onError = () => { discard = true }
      client.on?.('error', onError)
      let deletedStoragePaths: string[] = []
      try {
        await client.query('BEGIN')
        const result = await client.query<LaborQueryRow & { status: string; version: number; payload: unknown; snapshot: unknown }>(
          `SELECT l.id, pq.id AS production_quote_id, pq.payload->'fields' AS fields, pq.payload, l.snapshot,
                  pq.payload #>> '{source,origin}' AS production_source_origin,
                  pq.feishu_record_id, l.legacy_labor_id,
                  COALESCE(pq.production_record_id, pq.production_order_id::text) AS production_record_id,
                  pq.labor_type, (${laborListStatusSql}) AS labor_status, l.status, pq.contract_status,
                  pq.effective_quoter_union_id AS quoter_union_id, l.version
             FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
             ${contractProductionOrderJoin}
            WHERE l.id = $1 AND pq.id = $2 AND l.deleted_at IS NULL AND pq.deleted_at IS NULL
            FOR UPDATE OF pq, l`,
          [row.id, row.production_quote_id],
        )
        const current = result.rows[0]
        if (!current || !canAccessTestRecord(current, session.unionId) || !allowed(current) || current.status !== '报价处理') {
          await client.query('ROLLBACK').catch(() => { discard = true })
          return reply.code(409).send({ error: 'labor_local_delete_changed' })
        }
        const contracts = await client.query<{ id: string; status: string; payload?: unknown }>(
          'SELECT id, status, payload FROM supplier_contracts WHERE production_quote_id = $1 ORDER BY id FOR UPDATE',
          [row.production_quote_id],
        )
        const contractIds = contracts.rows.map(c => c.id)
        if ((current.contract_status && current.contract_status !== '未下发') || contracts.rows.some(c => c.status !== '未下发')) {
          await client.query('ROLLBACK').catch(() => { discard = true })
          return reply.code(409).send({ error: 'labor_local_delete_contract_in_use' })
        }
        const contractUsage = await client.query<{ in_use: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM contract_export_items WHERE production_quote_id = $1 OR contract_id = ANY($2::uuid[]))
               OR EXISTS (SELECT 1 FROM supplier_contract_sync_state WHERE contract_id = ANY($2::uuid[]))
               OR EXISTS (SELECT 1 FROM supplier_collaboration_outbox WHERE contract_id = ANY($2::uuid[]))
               AS in_use`,
          [row.production_quote_id, contractIds],
        )
        if (contractUsage.rows[0]?.in_use) {
          await client.query('ROLLBACK').catch(() => { discard = true })
          return reply.code(409).send({ error: 'labor_local_delete_contract_in_use' })
        }
        const dependents = await client.query<{ has_dependents: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM production_quotes WHERE source_production_quote_id = $1)
               OR EXISTS (SELECT 1 FROM production_orders WHERE source_production_quote_id = $1)
               OR EXISTS (SELECT 1 FROM labor_fee_confirmations WHERE production_quote_id = $1 AND id <> $2)
               OR EXISTS (SELECT 1 FROM production_order_links WHERE labor_fee_confirmation_id = $2 OR supplier_contract_id = ANY($3::uuid[]))
               AS has_dependents`,
          [row.production_quote_id, row.id, contractIds],
        )
        if (dependents.rows[0]?.has_dependents) {
          await client.query('ROLLBACK').catch(() => { discard = true })
          return reply.code(409).send({ error: 'labor_local_delete_in_use' })
        }
        const commentAssets = await client.query<{ asset_id: string }>(
          `SELECT DISTINCT lca.asset_id
             FROM labor_comment_attachments lca
             JOIN labor_comments lc ON lc.id = lca.comment_id
            WHERE lc.labor_fee_confirmation_id = $1`,
          [row.id],
        )
        const candidateAssetIds = new Set<string>(commentAssets.rows.map((item) => item.asset_id))
        collectPayloadAssetIds(current.fields, candidateAssetIds)
        collectPayloadAssetIds(current.snapshot, candidateAssetIds)
        for (const contract of contracts.rows) collectPayloadAssetIds(contract.payload, candidateAssetIds)

        await client.query('DELETE FROM labor_comment_requests WHERE labor_fee_confirmation_id = $1', [row.id])
        await client.query('DELETE FROM supplier_contracts WHERE production_quote_id = $1', [row.production_quote_id])
        await client.query('DELETE FROM labor_fee_confirmations WHERE id = $1', [row.id])
        await client.query('DELETE FROM production_quotes WHERE id = $1', [row.production_quote_id])
        await client.query(
          `DELETE FROM notifications
            WHERE (entity_type = 'labor_fee_confirmation' AND entity_id = $1)
               OR (entity_type = 'supplier_contract' AND entity_id = ANY($2::uuid[]))`,
          [row.id, contractIds],
        )
        const requestRows = await client.query<{ idempotency_key: string; order_ids: string[] }>(
          'SELECT idempotency_key, order_ids FROM design_dev_order_requests WHERE $1::uuid = ANY(order_ids) FOR UPDATE',
          [row.id],
        )
        for (const req of requestRows.rows) {
          const remaining = (req.order_ids ?? []).filter((item) => item !== row.id)
          if (remaining.length === 0) {
            await client.query('DELETE FROM design_dev_order_requests WHERE idempotency_key = $1', [req.idempotency_key])
          } else {
            await client.query('UPDATE design_dev_order_requests SET order_ids = $2::uuid[] WHERE idempotency_key = $1', [req.idempotency_key, remaining])
          }
        }
        await client.query("SELECT set_config('aibj.allow_deleted_labor_registry_cleanup', 'on', true)")
        await client.query(
          "DELETE FROM public_business_creations WHERE entity_type = 'labor' AND entity_id = $1",
          [row.production_quote_id],
        )
        const assetIdList = [...candidateAssetIds]
        if (assetIdList.length > 0) {
          const removedAssets = await client.query<{ id: string; storage_path: string }>(
            `DELETE FROM file_assets a
              WHERE a.id = ANY($1::uuid[])
                AND a.access_scope IN ('labor_fee', 'comment')
                AND NOT EXISTS (SELECT 1 FROM labor_comment_attachments x WHERE x.asset_id = a.id)
                AND NOT EXISTS (SELECT 1 FROM quote_comment_attachments x WHERE x.asset_id = a.id)
                AND NOT EXISTS (SELECT 1 FROM production_order_comment_attachments x WHERE x.asset_id = a.id)
                AND NOT EXISTS (SELECT 1 FROM quote_pre_recognition_images x WHERE x.asset_id = a.id)
                AND NOT EXISTS (SELECT 1 FROM contract_export_records x WHERE x.file_asset_id = a.id)
                AND NOT EXISTS (SELECT 1 FROM exports x WHERE x.file_asset_id = a.id)
             RETURNING a.id, a.storage_path`,
            [assetIdList],
          )
          deletedStoragePaths = removedAssets.rows.map((item) => item.storage_path)
        }
        await client.query(
          `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
           VALUES ($1, $2, $3, 'labor_fee_confirmation', $4, $5, $6, 'web')`,
          [session.userId, session.actingAsRole ?? null, 'labor.local_entry.delete', row.id,
            { status: current.labor_status, version: current.version, fields: current.fields, contractIds },
            { deleted: true, hardDeleted: true, removedAssetCount: deletedStoragePaths.length }],
        )
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => { discard = true })
        throw error
      } finally {
        client.removeListener?.('error', onError)
        client.release(discard)
      }
      await cleanupDeletedAssetFiles(config.BUSINESS_DATA_DIR, row.id, deletedStoragePaths)
      return { deleted: true, hardDeleted: true, recordId }
    } catch (error) {
      request.log.error({ err: error, recordId: request.params.recordId }, 'Local design development labor deletion failed')
      return reply.code(500).send({ error: 'labor_local_delete_failed', requestId: request.id })
    }
  })
}
