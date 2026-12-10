import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { laborEditAllowed, laborFieldsSaveAllowed } from '../../shared/labor-actions.js'
import { getSessionUser } from './feishu-auth.js'
import { diffLaborFinalAmountChanges, enqueueLaborContractChangeNotifications } from './contract-change-list.js'
import { notifyContractFieldsChanged, type ContractFieldChangeSummary } from './contract-change-notifications.js'
import { LABOR_EDITABLE_FIELDS } from './labor-fields.js'
import { saveLaborDetailRows } from './labor-detail-save.js'
import { saveLaborFields } from './labor-field-save.js'
import { isDirectDesignDevLaborSkuEditableEntry } from './labor-local-delete-policy.js'
import { laborActionLabels, laborEntityUrl, laborFollowerUnionId, notifyLaborResult } from './labor-notifications.js'
import {
getWorkspaceRoles,
loadVisibleLaborRow
} from './labor-workspace-access.js'
import { registerLaborWorkspaceActionRoutes } from './labor-workspace-action-routes.js'
import { laborForbidden, registerLaborWorkspaceReadRoutes } from './labor-workspace-read-routes.js'
import { hasPolicyAction } from './permission-policies.js'

export { laborRelatedQuoteId } from './labor-workspace-map.js'
export { payloadFieldText } from './new-quote-fields.js'

const laborEditSchema = z.object({
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).default({}),
})

export async function registerNewQuoteWorkspaceRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerLaborWorkspaceActionRoutes(app, config, pool)

  await registerLaborWorkspaceReadRoutes(app, config, pool)


  app.put<{ Params: { recordId: string }; Body: { rows?: unknown; material?: string; style?: string; syncSourceRecordId?: unknown } }>('/api/labor-fee-confirmations/:recordId/detail-rows', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!await hasPolicyAction(pool, session, 'labor', 'labor.save')) return reply.code(403).send({ error: 'labor_edit_forbidden' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    if (!laborEditAllowed(roles, row.labor_status, { actorUnionId: session.unionId, assignedQuoterUnionId: row.quoter_union_id, legacyLaborId: row.legacy_labor_id })) {
      return reply.code(403).send({ error: 'labor_edit_forbidden' })
    }
    try {
      return await saveLaborDetailRows(pool, { session, roles, row, body: request.body ?? {}, config })
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'sync_source_required') return reply.code(400).send({ error: code })
      if (code === 'labor_sync_forbidden') return reply.code(403).send({ error: code })
      if (code === 'labor_not_found') return reply.code(404).send({ error: code })
      if (code === 'sync_record_scope_mismatch' || code === 'labor_sync_material_style_mismatch' || code === 'labor_status_changed') return reply.code(409).send({ error: code })
      if (code.startsWith('detail_') || code === 'quote_stone_weight_required' || code === 'quote_casting_weight_invalid') return reply.code(400).send({ error: code })
      request.log.error({ err: error, recordId: request.params.recordId }, 'Labor detail rows save failed')
      return reply.code(500).send({ error: 'labor_detail_save_failed', requestId: request.id })
    }
  })

  app.put<{ Params: { recordId: string }; Body: { fields?: Record<string, string | number | null> } }>('/api/labor-fee-confirmations/:recordId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (laborForbidden(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
    if (!await hasPolicyAction(pool, session, 'labor', 'labor.save')) return reply.code(403).send({ error: 'labor_edit_forbidden' })
    const parsed = laborEditSchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_labor_fields' })
    if (Object.keys(parsed.data.fields).some((key) => !(LABOR_EDITABLE_FIELDS as readonly string[]).includes(key))) return reply.code(400).send({ error: 'labor_field_not_editable' })
    if (roles.has('workspace_editor') && Object.hasOwn(parsed.data.fields, '半成品重量')) return reply.code(400).send({ error: 'labor_field_not_editable' })
    const row = await loadVisibleLaborRow(pool, request.params.recordId, roles, session.unionId)
    if (!row) return reply.code(404).send({ error: 'labor_not_found' })
    const saveFieldNames = Object.keys(parsed.data.fields)
    if (!laborFieldsSaveAllowed(roles, row.labor_status, saveFieldNames, { actorUnionId: session.unionId, assignedQuoterUnionId: row.quoter_union_id, legacyLaborId: row.legacy_labor_id, directDesignDevEntry: isDirectDesignDevLaborSkuEditableEntry(row) })) {
      return reply.code(403).send({ error: 'labor_edit_forbidden' })
    }
    try {
      let contractChange: ContractFieldChangeSummary | undefined
      await saveLaborFields(pool, {
        session,
        roles,
        row,
        fields: parsed.data.fields,
        sourceAction: 'labor.fields.save',
        config,
        onCommit: (change) => { contractChange = change },
      })
      const finalChanges = contractChange ? diffLaborFinalAmountChanges(
        { finalPrice: contractChange.beforeFinalPrice, finalPlateFee: contractChange.beforeFinalPlateFee, sampleFee: contractChange.beforeSampleFee },
        { finalPrice: contractChange.afterFinalPrice, finalPlateFee: contractChange.afterFinalPlateFee, sampleFee: contractChange.afterSampleFee },
      ) : []
      if (contractChange && finalChanges.length > 0) {
        let followerUnionId: string | null = null
        try { followerUnionId = await laborFollowerUnionId(pool, row.fields) } catch { followerUnionId = null }
        await enqueueLaborContractChangeNotifications(pool, config, {
          laborId: row.id,
          productionQuoteId: contractChange.productionQuoteId,
          feishuRecordId: contractChange.feishuRecordId ?? row.feishu_record_id,
          contractId: contractChange.contractId ?? null,
          productionOrderId: row.production_record_id ?? null,
          sourceLabel: '老板已修改最终价格/最终版费',
          changes: finalChanges,
          operatorUnionId: session.unionId,
          operatorName: session.name,
          actedAt: contractChange.actedAt,
          eventKey: `final:${contractChange.auditId ?? row.id}`,
          quoterUnionId: row.quoter_union_id,
          followerUnionId,
          laborStatus: row.labor_status,
          purchaserUnionIds: [contractChange.afterPurchaserUnionId, contractChange.beforePurchaserUnionId],
          supplierNames: [contractChange.afterSupplierName, contractChange.beforeSupplierName],
          beforeContractStatus: contractChange.beforeContractStatus,
          afterContractStatus: contractChange.afterContractStatus,
        })
      }
      const hasOtherContractChanges = Boolean(contractChange && (
        (contractChange.beforeSupplierName ?? '') !== (contractChange.afterSupplierName ?? '')
        || (contractChange.beforeRequirements !== undefined && contractChange.afterRequirements !== undefined && contractChange.beforeRequirements !== contractChange.afterRequirements)
      ))
      if (!finalChanges.length || hasOtherContractChanges) {
        await notifyContractFieldsChanged(pool, config, {
          change: contractChange,
          operatorUnionId: session.unionId,
          operatorName: session.name,
        })
      }
      await notifyLaborResult(pool, {
        operatorUnionId: session.unionId,
        action: 'save',
        ok: true,
        entityId: row.id,
        actionUrl: laborEntityUrl(config, row.feishu_record_id || row.id),
        label: laborActionLabels.save,
      })
      return { ok: true }
    } catch (error) {
      request.log.error({ err: error }, 'Labor fields save failed')
      if (error instanceof Error && ['labor_edit_forbidden'].includes(error.message)) return reply.code(403).send({ error: error.message })
      if (error instanceof Error && error.message === 'labor_status_changed') return reply.code(409).send({ error: error.message })
      if (error instanceof Error && ['labor_fields_empty', 'labor_final_price_invalid', 'labor_final_plate_fee_invalid', 'labor_sample_fee_invalid', 'labor_sku_required', 'labor_sku_invalid', 'production_order_supplier_invalid', 'production_order_purchaser_missing', 'quote_links_invalid', 'quote_links_duplicate'].includes(error.message)) return reply.code(400).send({ error: error.message })
      await notifyLaborResult(pool, {
        operatorUnionId: session.unionId,
        action: 'save',
        ok: false,
        entityId: row.id,
        actionUrl: laborEntityUrl(config, row.feishu_record_id || row.id),
        label: laborActionLabels.save,
      })
      return reply.code(500).send({ error: 'labor_save_failed', requestId: request.id })
    }
  })
}
