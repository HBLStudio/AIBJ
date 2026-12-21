import { laborJobRoles } from './labor-workspace-access.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { isLaborBatchAction, laborActionDenial, laborReasonRequired } from '../../shared/labor-actions.js'
import { contractEntityUrl } from './contract-notifications.js'
import { getSessionUser } from './feishu-auth.js'
import { applyLaborAction, type LaborActionCommitMeta } from './labor-actions.js'
import { laborBatchResult } from './labor-batch-result.js'
import { increaseLaborFee } from './labor-increase.js'
import { extraLaborRecipients, laborActionLabels, laborEntityUrl, laborFollowerUnionId, loadActiveBossUnionIds, notifyLaborResult, notifyLaborSuccess } from './labor-notifications.js'
import { enqueueLaborUrgentNotifications } from './labor-urgent.js'
import {
getWorkspaceRoles,
loadVisibleLaborRow,
MAX_ROWS
} from './labor-workspace-access.js'
import { laborForbidden } from './labor-workspace-read-routes.js'
import { hasPolicyAction } from './permission-policies.js'
import { updateBitableLabor, updateBitableLaborBatch } from './labor-bitable-update.js'

export async function registerLaborWorkspaceActionRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {


  app.post<{ Params: { recordId: string }; Body: { action?: string; reason?: string; urgent?: boolean } }>('/api/labor-fee-confirmations/:recordId/actions', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = laborJobRoles(await getWorkspaceRoles(pool, session))
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    const action = typeof request.body?.action === 'string' ? request.body.action : ''
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim().slice(0, 2000) : ''
    const urgent = request.body?.urgent === true
    if (urgent && action !== 'submit_review') return reply.code(400).send({ error: 'invalid_labor_action' })
    if (action === 'update_labor') {
      try {
        const result = await updateBitableLabor(pool, config, session, roles, request.params.recordId)
        await notifyLaborSuccess(pool, {
          operatorUnionId: session.unionId,
          operatorName: session.name,
          action,
          entityId: result.laborId,
          productionQuoteId: result.productionQuoteId,
          feishuRecordId: result.feishuRecordId,
          actionUrl: laborEntityUrl(config, result.feishuRecordId || result.laborId),
          extraUnionIds: [result.quoterUnionId].filter((id): id is string => Boolean(id)),
          purchaserUnionId: result.purchaserUnionId,
          supplierName: result.supplierName,
          contractActionUrl: contractEntityUrl(config, result.contractId),
          beforeContractStatus: result.beforeContractStatus,
          afterContractStatus: result.contractStatus,
          auditId: result.auditId,
          config,
          label: laborActionLabels.update_labor,
        })
        return { ok: true, status: result.status, laborType: result.laborType, contractStatus: result.contractStatus }
      } catch (error) {
        const code = error instanceof Error ? error.message : ''
        if (code === 'labor_bitable_update_forbidden') return reply.code(403).send({ error: 'labor_action_forbidden' })
        if (code === 'labor_bitable_update_not_allowed') return reply.code(409).send({ error: 'invalid_labor_action' })
        request.log.error({ err: error, recordId: request.params.recordId }, 'Bitable labor update failed')
        return reply.code(500).send({ error: 'labor_action_failed' })
      }
    }
    if (!await hasPolicyAction(pool, session, 'labor', `labor.${action}`)) return reply.code(403).send({ error: 'labor_action_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    if (action === 'save') return reply.code(403).send({ error: 'labor_action_forbidden' })
    const denial = laborActionDenial(roles, action, row.labor_status, { actorUnionId: session.unionId, assignedQuoterUnionId: row.quoter_union_id })
    if (denial) return reply.code(403).send({ error: denial })
    if (laborReasonRequired(action) && !reason) return reply.code(400).send({ error: 'reason_required' })
    if (!session.userId) return reply.code(403).send({ error: 'labor_action_forbidden' })
    const label = action === 'submit_review' && urgent
      ? '加急提交'
      : action in laborActionLabels ? laborActionLabels[action as keyof typeof laborActionLabels] : action
    try {
      if (action === 'increase_labor') {
        const result = await increaseLaborFee(pool, row, { ...session, userId: session.userId }, roles)
        await notifyLaborResult(pool, {
          operatorUnionId: session.unionId,
          action,
          ok: true,
          entityId: result.laborId,
          actionUrl: laborEntityUrl(config, result.laborId),
          label,
        })
        return { ok: true, status: result.status, laborType: result.laborType, contractStatus: result.contractStatus, laborId: result.laborId, productionQuoteId: result.productionQuoteId }
      }
      let commitMeta: LaborActionCommitMeta | undefined
      const result = await applyLaborAction(pool, row, { ...session, userId: session.userId }, action, reason, {
        urgent,
        roles,
        config,
        onCommit: (meta) => { commitMeta = meta },
      })
      const recordId = row.feishu_record_id || row.id
      if (action === 'urgent') {
        await enqueueLaborUrgentNotifications(pool, {
          operatorUnionId: session.unionId,
          operatorName: session.name,
          laborId: row.id,
          actionUrl: laborEntityUrl(config, recordId),
          extraUnionIds: await extraLaborRecipients(pool, action, row.quoter_union_id),
        })
      } else {
        await notifyLaborSuccess(pool, {
          operatorUnionId: session.unionId,
          operatorName: session.name,
          action,
          entityId: row.id,
          productionQuoteId: commitMeta?.productionQuoteId ?? row.production_quote_id,
          feishuRecordId: commitMeta?.feishuRecordId ?? row.feishu_record_id,
          actionUrl: laborEntityUrl(config, recordId),
          extraUnionIds: await extraLaborRecipients(
            pool,
            action,
            row.quoter_union_id,
            action === 'return' || action === 'return_to_follower' ? await laborFollowerUnionId(pool, row.fields) : null,
          ),
          purchaserUnionId: commitMeta?.purchaserUnionId ?? row.purchaser_union_id,
          supplierName: commitMeta?.supplierName ?? row.supplier_name,
          contractActionUrl: contractEntityUrl(config, recordId),
          beforeContractStatus: commitMeta?.beforeContractStatus ?? row.contract_status,
          afterContractStatus: commitMeta?.afterContractStatus ?? result.contractStatus,
          actedAt: commitMeta?.actedAt,
          auditId: commitMeta?.auditId,
          config,
          reason,
          label,
          urgent,
        })
      }
      return { ok: true, status: result.status, laborType: result.laborType, contractStatus: result.contractStatus, urgentAt: result.urgentAt }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'labor_not_found') return reply.code(404).send({ error: code })
      if (code === 'labor_boss_already_saved') return reply.code(409).send({ error: 'labor_boss_already_saved' })
      if (code === 'labor_urgent_too_soon') return reply.code(409).send({ error: 'labor_urgent_too_soon' })
      if (code === 'labor_action_forbidden') return reply.code(403).send({ error: code })
      if (code === 'invalid_labor_action') return reply.code(400).send({ error: 'invalid_labor_action' })
      if (code.startsWith('production_order_')) return reply.code(409).send({ error: code })
      request.log.error({ err: error }, 'Labor action failed')
      await notifyLaborResult(pool, {
        operatorUnionId: session.unionId,
        action,
        ok: false,
        entityId: row.id,
        actionUrl: laborEntityUrl(config, row.feishu_record_id || row.id),
        label,
      })
      return reply.code(500).send({ error: 'labor_action_failed' })
    }
  })


  app.post<{ Body: { recordIds?: string[] } }>('/api/labor-fee-confirmations/batch-update-labor', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const ids = Array.isArray(request.body?.recordIds)
      ? [...new Set(request.body.recordIds.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))]
      : []
    if (!ids.length) return reply.code(400).send({ error: 'labor_bitable_update_empty' })
    const roles = laborJobRoles(await getWorkspaceRoles(pool, session))
    if (laborForbidden(roles) || !session.userId) return reply.code(403).send({ error: 'labor_action_forbidden' })
    try {
      const results = await updateBitableLaborBatch(pool, config, session, roles, ids)
      for (const result of results) {
        await notifyLaborSuccess(pool, {
          operatorUnionId: session.unionId,
          operatorName: session.name,
          action: 'update_labor',
          entityId: result.laborId,
          productionQuoteId: result.productionQuoteId,
          feishuRecordId: result.feishuRecordId,
          actionUrl: laborEntityUrl(config, result.feishuRecordId || result.laborId),
          extraUnionIds: [result.quoterUnionId].filter((id): id is string => Boolean(id)),
          purchaserUnionId: result.purchaserUnionId,
          supplierName: result.supplierName,
          contractActionUrl: contractEntityUrl(config, result.contractId),
          beforeContractStatus: result.beforeContractStatus,
          afterContractStatus: result.contractStatus,
          auditId: result.auditId,
          config,
          label: laborActionLabels.update_labor,
        })
      }
      return { ok: true, count: results.length }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'labor_bitable_update_forbidden') return reply.code(403).send({ error: 'labor_action_forbidden' })
      if (code === 'labor_bitable_update_empty') return reply.code(400).send({ error: code })
      if (code === 'labor_bitable_update_not_allowed') return reply.code(409).send({ error: code })
      request.log.error({ err: error, recordIds: ids }, 'Bitable labor batch update failed')
      return reply.code(500).send({ error: 'labor_action_failed' })
    }
  })


  app.post<{ Body: { recordIds?: string[]; action?: string; reason?: string; urgent?: boolean } }>('/api/labor-fee-confirmations/batch-actions', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const ids = Array.isArray(request.body?.recordIds) ? [...new Set(request.body.recordIds.filter((id): id is string => typeof id === 'string').map((id) => id.trim()).filter(Boolean))].slice(0, MAX_ROWS) : []
    const action = typeof request.body?.action === 'string' ? request.body.action : ''
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim().slice(0, 2000) : ''
    const urgent = request.body?.urgent === true
    if (!ids.length) return reply.code(400).send({ error: 'record_ids_required' })
    if (!isLaborBatchAction(action)) return reply.code(400).send({ error: 'invalid_labor_action' })
    if (urgent && action !== 'submit_review') return reply.code(400).send({ error: 'invalid_labor_action' })
    if (laborReasonRequired(action) && !reason) return reply.code(400).send({ error: 'reason_required' })
    const roles = laborJobRoles(await getWorkspaceRoles(pool, session))
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!await hasPolicyAction(pool, session, 'labor', `labor.${action}`)) return reply.code(403).send({ error: 'labor_action_forbidden' })
    if (!session.userId) return reply.code(403).send({ error: 'labor_action_forbidden' })
    const results: Array<ReturnType<typeof laborBatchResult> & {
      laborId?: string
      productionQuoteId?: string
      quoterUnionId?: string | null
      purchaserUnionId?: string | null
      supplierName?: string | null
      followerUnionId?: string | null
      beforeContractStatus?: string | null
      afterContractStatus?: string | null
      actedAt?: string
      auditId?: string | null
    }> = []
    const label = action === 'submit_review' && urgent
      ? '加急提交'
      : action in laborActionLabels ? laborActionLabels[action as keyof typeof laborActionLabels] : action
    const bosses = action === 'submit_review' || action === 'withdraw_review' || action === 'urgent' ? await loadActiveBossUnionIds(pool) : null
    for (const id of ids) {
      let row: Awaited<ReturnType<typeof loadVisibleLaborRow>> | null = null
      try {
        row = await loadVisibleLaborRow(pool, id, roles, session.unionId)
        if (!row) { results.push(laborBatchResult(null, id, { ok: false, error: 'labor_not_found' })); continue }
        const denial = laborActionDenial(roles, action, row.labor_status, { actorUnionId: session.unionId, assignedQuoterUnionId: row.quoter_union_id })
        if (denial) {
          results.push(laborBatchResult(row, id, { ok: false, error: denial }))
          continue
        }
        let commitMeta: LaborActionCommitMeta | undefined
        const result = await applyLaborAction(pool, row, { ...session, userId: session.userId }, action, reason, {
          urgent,
          roles,
          config,
          onCommit: (meta) => { commitMeta = meta },
        })
        results.push({
          ...laborBatchResult(row, id, { ok: true, status: result.status }),
          laborId: row.id,
          productionQuoteId: commitMeta?.productionQuoteId ?? row.production_quote_id,
          quoterUnionId: row.quoter_union_id,
          purchaserUnionId: commitMeta?.purchaserUnionId ?? row.purchaser_union_id,
          supplierName: commitMeta?.supplierName ?? row.supplier_name,
          followerUnionId: action === 'return_to_follower' ? await laborFollowerUnionId(pool, row.fields) : null,
          beforeContractStatus: commitMeta?.beforeContractStatus ?? row.contract_status,
          afterContractStatus: commitMeta?.afterContractStatus ?? result.contractStatus,
          actedAt: commitMeta?.actedAt,
          auditId: commitMeta?.auditId,
        })
      } catch (error) {
        const code = error instanceof Error ? error.message : ''
        if (code === 'labor_not_found') {
          results.push(laborBatchResult(null, id, { ok: false, error: code }))
          continue
        }
        if (code === 'labor_boss_already_saved' && row) {
          results.push(laborBatchResult(row, id, { ok: false, error: 'labor_boss_already_saved' }))
          continue
        }
        if (code === 'labor_urgent_too_soon' && row) {
          results.push(laborBatchResult(row, id, { ok: false, error: 'labor_urgent_too_soon' }))
          continue
        }
        if (code.startsWith('production_order_') && row) {
          results.push(laborBatchResult(row, id, { ok: false, error: code }))
          continue
        }
        request.log.error({ err: error, recordId: id }, 'Labor batch action failed')
        results.push(laborBatchResult(row, id, { ok: false, error: 'labor_action_failed' }))
      }
    }
    const ok = results.every((item) => item.ok)
    await notifyLaborResult(pool, {
      operatorUnionId: session.unionId,
      action: `batch.${action}`,
      ok,
      entityId: ids.join(',').slice(0, 200),
      label: `批量${label}（${ids.length} 条）`,
    })
    for (const item of results) {
      if (!item.ok || !item.laborId) continue
      const extras = bosses ?? await extraLaborRecipients(pool, action, item.quoterUnionId, item.followerUnionId)
      const recordId = item.feishuRecordId || item.laborId
      if (action === 'urgent') {
        await enqueueLaborUrgentNotifications(pool, {
          operatorUnionId: session.unionId,
          operatorName: session.name,
          laborId: item.laborId,
          actionUrl: laborEntityUrl(config, recordId),
          extraUnionIds: extras,
        })
        continue
      }
      await notifyLaborSuccess(pool, {
        operatorUnionId: session.unionId,
        operatorName: session.name,
        action,
        entityId: item.laborId,
        productionQuoteId: item.productionQuoteId,
        feishuRecordId: item.feishuRecordId,
        actionUrl: laborEntityUrl(config, recordId),
        extraUnionIds: extras,
        purchaserUnionId: item.purchaserUnionId,
        supplierName: item.supplierName,
        contractActionUrl: contractEntityUrl(config, recordId),
        beforeContractStatus: item.beforeContractStatus,
        afterContractStatus: item.afterContractStatus,
        actedAt: item.actedAt,
        auditId: item.auditId,
        config,
        reason,
        label,
        urgent,
      })
    }
    return {
      ok,
      results: results.map(({ recordId, ok: itemOk, status, error, sku, laborStatus, feishuRecordId }) => ({
        recordId,
        ok: itemOk,
        status,
        error,
        sku,
        laborStatus,
        feishuRecordId,
      })),
    }
  })
}
