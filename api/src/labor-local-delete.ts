import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { canDeleteDesignDevLabor } from '../../shared/labor-local-delete.js'
import { getSessionUser } from './feishu-auth.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess, loadVisibleLaborRow, MAX_RECORD_ID_LENGTH, type LaborQueryRow } from './labor-workspace-access.js'
import { isDirectDesignDevLaborEntry } from './labor-local-delete-policy.js'
import { canAccessTestRecord } from './test-record-scope.js'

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
      try {
        await client.query('BEGIN')
        const result = await client.query<LaborQueryRow & { status: string; version: number; payload: unknown }>(
          `SELECT l.id, pq.id AS production_quote_id, pq.payload->'fields' AS fields, pq.payload,
                  pq.payload #>> '{source,origin}' AS production_source_origin,
                  pq.feishu_record_id, l.legacy_labor_id,
                  COALESCE(pq.production_record_id, pq.production_order_id::text) AS production_record_id,
                  pq.labor_type, pq.labor_status, l.status, pq.contract_status,
                  pq.effective_quoter_union_id AS quoter_union_id, l.version
             FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
            WHERE l.id = $1 AND pq.id = $2 AND l.deleted_at IS NULL AND pq.deleted_at IS NULL
            FOR UPDATE OF pq, l`,
          [row.id, row.production_quote_id],
        )
        const current = result.rows[0]
        if (!current || !canAccessTestRecord(current, session.unionId) || !allowed(current) || current.status !== '报价处理') {
          await client.query('ROLLBACK').catch(() => { discard = true })
          return reply.code(409).send({ error: 'labor_local_delete_changed' })
        }
        const contracts = await client.query<{ id: string; status: string }>(
          'SELECT id, status FROM supplier_contracts WHERE production_quote_id = $1 AND deleted_at IS NULL ORDER BY id FOR UPDATE',
          [row.production_quote_id],
        )
        if ((current.contract_status && current.contract_status !== '未下发') || contracts.rows.some(c => c.status !== '未下发')) {
          await client.query('ROLLBACK').catch(() => { discard = true })
          return reply.code(409).send({ error: 'labor_local_delete_contract_in_use' })
        }
        await client.query('UPDATE production_quotes SET deleted_at = now() WHERE id = $1', [row.production_quote_id])
        await client.query('UPDATE labor_fee_confirmations SET deleted_at = now(), version = version + 1 WHERE id = $1', [row.id])
        await client.query('UPDATE supplier_contracts SET deleted_at = now() WHERE production_quote_id = $1 AND deleted_at IS NULL', [row.production_quote_id])
        await client.query(
          `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
           VALUES ($1, $2, $3, 'labor_fee_confirmation', $4, $5, $6, 'web')`,
          [session.userId, session.actingAsRole ?? null, 'labor.local_entry.delete', row.id,
            { status: current.labor_status, version: current.version, fields: current.fields, contractIds: contracts.rows.map(c => c.id) }, { deleted: true }],
        )
        await client.query('COMMIT')
        return { deleted: true, recordId }
      } catch (error) {
        await client.query('ROLLBACK').catch(() => { discard = true })
        throw error
      } finally {
        client.removeListener?.('error', onError)
        client.release(discard)
      }
    } catch (error) {
      request.log.error({ err: error, recordId: request.params.recordId }, 'Local design development labor deletion failed')
      return reply.code(500).send({ error: 'labor_local_delete_failed', requestId: request.id })
    }
  })
}
