import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { requireVisibleContract } from './contract-read.js'
import { getContractWorkspaceRoles } from './labor-workspace-access.js'
import { effectiveContractStatus, loadVisibleContractRow } from './contract-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { saveLaborFields } from './labor-field-save.js'
import { notifyContractFieldsChanged, type ContractFieldChangeSummary } from './contract-change-notifications.js'
import { insertContractSaveRecord } from './contract-save-records.js'
import { testRecordAccessibleSql } from './test-record-scope.js'
import { CONTRACT_MAINTAINABLE_FIELDS, contractFieldSaveToken } from './contract-field-policy.js'
import { enqueueContractCollaborationIfEnabled } from './supplier-collaboration-outbox.js'

const saveSchema = z.object({
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  fieldSaveToken: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()

export async function registerContractFieldSaveRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.put<{ Params: { recordId: string } }>('/api/supplier-contracts/:recordId', async (request, reply) => {
    const loaded = await requireVisibleContract(request, reply, config, pool)
    if (!loaded) return
    const canSave = loaded.roles.has('workspace_editor')
      && await hasPolicyAction(loaded.pool, loaded.session, 'contract', 'contract.save')
    if (!canSave) return reply.code(403).send({ error: 'contract_edit_forbidden' })
    const parsed = saveSchema.safeParse(request.body)
    if (!parsed.success || !Object.keys(parsed.data.fields).length
      || Object.keys(parsed.data.fields).some(key => !(CONTRACT_MAINTAINABLE_FIELDS as readonly string[]).includes(key))) {
      return reply.code(400).send({ error: 'invalid_contract_fields' })
    }
    if (!loaded.row.labor_id) return reply.code(409).send({ error: 'contract_source_changed' })
    try {
      let contractChange: ContractFieldChangeSummary | undefined
      await saveLaborFields(loaded.pool, {
        session: loaded.session,
        roles: loaded.roles,
        row: { ...loaded.row, id: loaded.row.labor_id },
        fields: parsed.data.fields,
        sourceAction: 'contract.fields.save',
        contractId: loaded.row.id,
        onCommit: (change) => { contractChange = change },
        authorizeLocked: async (client, current) => {
          const link = await client.query<{ labor_id: string }>(
            `SELECT c.id, l.id AS labor_id FROM supplier_contracts c
             JOIN production_quotes pq ON pq.id = c.production_quote_id
             JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
             WHERE c.id = $1 AND pq.id = $2 AND c.deleted_at IS NULL AND pq.deleted_at IS NULL
               AND ${testRecordAccessibleSql('pq', loaded.session.unionId)}
             FOR UPDATE OF c`, [loaded.row.id, loaded.row.production_quote_id],
          )
          // No authorization snapshot may precede the last business lock.
          const currentRoles = await getContractWorkspaceRoles(client as unknown as Pool, loaded.session)
          if (!currentRoles.has('workspace_editor')
            || !await hasPolicyAction(client as unknown as Pool, loaded.session, 'contract', 'contract.save')) {
            throw new Error('contract_edit_forbidden')
          }
          if (!current || link.rows[0]?.labor_id !== loaded.row.labor_id) throw new Error('contract_source_changed')
          const lockedRow = await loadVisibleContractRow(client as unknown as Pool, loaded.row.id, currentRoles, loaded.session.unionId)
          if (!lockedRow || contractFieldSaveToken(lockedRow) !== parsed.data.fieldSaveToken) throw new Error('contract_source_changed')
        },
        afterSave: async client => {
          await insertContractSaveRecord(client, {
            contractId: loaded.row.id, actorId: loaded.session.userId,
            action: 'contract.fields.save',
            beforeValue: { fields: loaded.row.fields, confirmation: { 最终价格: loaded.row.final_price, 最终版费: loaded.row.final_plate_fee, 样品费: loaded.row.sample_fee ?? null } },
            afterValue: { fields: parsed.data.fields, source: 'labor' },
          })
          const status = effectiveContractStatus(loaded.row.contract_status)
          if (status === '已下发' || status === '合同已变更') {
            await enqueueContractCollaborationIfEnabled(client, config, {
              contractId: loaded.row.id,
              eventType: '内容变化',
            })
          }
        },
      })
      await notifyContractFieldsChanged(loaded.pool, config, {
        change: contractChange,
        operatorUnionId: loaded.session.unionId,
        operatorName: loaded.session.name,
      })
      return { ok: true }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'contract_edit_forbidden') return reply.code(403).send({ error: code })
      if (['contract_source_changed', 'labor_status_changed'].includes(code)) return reply.code(409).send({ error: 'contract_source_changed' })
      if (['labor_final_price_invalid', 'labor_final_plate_fee_invalid', 'labor_sample_fee_invalid'].includes(code)) return reply.code(400).send({ error: code })
      request.log.error({ err: error, recordId: loaded.recordId }, 'Contract field save failed')
      return reply.code(500).send({ error: 'contract_save_failed', requestId: request.id })
    }
  })
}
