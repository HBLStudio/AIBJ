import type { Pool } from 'pg'
import { canAccessTestRecord } from './test-record-scope.js'
import { assertLockedProductionOrdersNotPaused, assertProductionLaborReady, lockProductionLaborOrder } from './production-labor-entry.js'
import { laborActionAllowed, laborActionExpectedStatuses, laborFeishuFields, laborTransition, laborUrgentTooSoon } from '../../shared/labor-actions.js'
import { CONTRACT_WORKSPACE_ENTERED_AT_FIELD, LABOR_OWNER_CONFIRMED_AT_FIELD, laborStatusOccurrenceId } from './labor-fields.js'
import { insertLaborFeishuStatus } from './labor-outbox.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import { enqueueProductionOrderFieldUpdate, revertProductionContractExportStatus, setProductionWorkflowStatusByRecordId } from './production-order-actions.js'
import { productionProcurementOrderedAtFields } from './production-order-fields.js'
import { laborListStatusSql } from './contract-void-status.js'
import { contractProductionOrderJoin, getWorkspaceRoles, laborJobRoles, type LaborQueryRow } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { payloadFields } from './new-quote-fields.js'
import { laborRequirementsSnapshot } from './labor-requirements.js'
import { ensureApprovedLaborContract } from './labor-approved-contract.js'
import { enqueueIssuedContractsForQuoteIfEnabled } from './supplier-collaboration-outbox.js'
import type { AppConfig } from '../../shared/config.js'

type LaborActor = {
  userId: string
  unionId: string
  name: string
  actingAsRole?: string | null
}

export type LaborActionResult = {
  status: string
  laborType: string | null
  contractStatus: string | null
  urgentAt: string | null
}

export type LaborActionCommitMeta = {
  beforeContractStatus: string | null
  afterContractStatus: string | null
  actedAt: string
  auditId: string | null
  purchaserUnionId: string | null
  supplierName: string | null
  productionQuoteId: string
  feishuRecordId: string | null
}

function laborUrgentMode(action: string, nextStatus: string, urgent?: boolean) {
  if (action === 'urgent' || (action === 'submit_review' && urgent)) return 'set'
  if (nextStatus !== '老板审核' || action === 'submit_review') return 'clear'
  return 'keep'
}

export const LABOR_BOSS_SAVE_AUDIT_ACTIONS = ['labor.fields.save', 'labor.fields.batch_save', 'labor.detail.save'] as const

export async function laborBossSavedAfterSubmit(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ saved?: boolean | null }> }> },
  laborId: string,
) {
  const result = await client.query(
    `SELECT EXISTS (
       SELECT 1
         FROM audit_logs a
        WHERE a.entity_type = 'labor_fee_confirmation'
          AND a.entity_id = $1
          AND a.action = ANY($2::text[])
          AND a.created_at > (
            SELECT MAX(s.created_at)
              FROM audit_logs s
             WHERE s.entity_type = 'labor_fee_confirmation'
               AND s.entity_id = $1
               AND s.action = 'labor.submit_review'
          )
     ) AS saved`,
    [laborId, [...LABOR_BOSS_SAVE_AUDIT_ACTIONS]],
  )
  return result.rows[0]?.saved === true
}

export async function applyLaborAction(
  pool: Pool,
  row: LaborQueryRow,
  session: LaborActor | null,
  action: string,
  reason: string,
  options?: { urgent?: boolean; roles?: Iterable<string>; config?: AppConfig; onCommit?: (meta: LaborActionCommitMeta) => void },
): Promise<LaborActionResult> {
  if (!session) throw new Error('invalid_labor_action')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const lockedOrders = await lockProductionLaborOrder(client, row.production_quote_id)
    const locked = await client.query<{
      labor_status: string | null
      labor_type: string | null
      contract_status: string | null
      feishu_record_id: string | null
      production_record_id: string | null
      production_quote_id: string
      effective_quoter_union_id: string | null
      purchaser_union_id?: string | null
      supplier_name?: string | null
      urgent_at: Date | string | null
      version: string | number
      payload: unknown
    }>(
      `SELECT (${laborListStatusSql}) AS labor_status, pq.labor_type, pq.contract_status, pq.feishu_record_id,
              COALESCE(pq.production_record_id, pq.production_order_id::text) AS production_record_id,
              pq.id AS production_quote_id, pq.effective_quoter_union_id, pq.purchaser_union_id, pq.supplier_name,
              l.urgent_at, l.version, pq.payload
         FROM labor_fee_confirmations l
         JOIN production_quotes pq ON pq.id = l.production_quote_id
         ${contractProductionOrderJoin}
        WHERE l.id = $1 AND l.deleted_at IS NULL AND pq.deleted_at IS NULL
        FOR UPDATE OF pq, l`,
      [row.id],
    )
    const current = locked.rows[0]
    if (!current) throw new Error('invalid_labor_action')
    if (!canAccessTestRecord(current, session.unionId)) throw new Error('labor_not_found')
    current.feishu_record_id = current.feishu_record_id?.trim() || null
    if (!laborActionExpectedStatuses(action).includes(current.labor_status ?? '')) throw new Error('invalid_labor_action')
    if (action !== 'urgent') {
      assertLockedProductionOrdersNotPaused(lockedOrders)
      await client.query(
        'SELECT id FROM supplier_contracts WHERE production_quote_id = $1 ORDER BY id FOR UPDATE',
        [current.production_quote_id],
      )
    }
    const currentRoles = laborJobRoles(await getWorkspaceRoles(client as unknown as Pool, session))
    if (!await hasPolicyAction(client as unknown as Pool, session, 'labor', `labor.${action}`)
      || !laborActionAllowed(currentRoles, action, current.labor_status, {
      actorUnionId: session.unionId, assignedQuoterUnionId: current.effective_quoter_union_id,
    })) {
      throw new Error('labor_action_forbidden')
    }
    if (action === 'submit_review' || action === 'approve' || action === 'return_to_follower') {
      await assertProductionLaborReady(client, current.production_quote_id, action !== 'return_to_follower')
    }
    if (action === 'withdraw_review' && await laborBossSavedAfterSubmit(client, row.id)) {
      throw new Error('labor_boss_already_saved')
    }
    if (action === 'urgent') {
      if (laborUrgentTooSoon(current.urgent_at)) throw new Error('labor_urgent_too_soon')
      const updated = await client.query<{ urgent_at: string | null }>(
        `UPDATE labor_fee_confirmations SET urgent_at = now(), version = version + 1 WHERE id = $1 RETURNING urgent_at::text AS urgent_at`,
        [row.id],
      )
      await client.query(
        `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, $3, 'labor_fee_confirmation', $4, $5, $6, 'web')`,
        [
          session.userId,
          session.actingAsRole ?? null,
          'labor.urgent',
          row.id,
          { status: current.labor_status, urgentAt: current.urgent_at ?? null },
          { status: current.labor_status, urgentAt: updated.rows[0]?.urgent_at ?? null },
        ],
      )
      await client.query('COMMIT')
      return {
        status: current.labor_status ?? '',
        laborType: current.labor_type ?? null,
        contractStatus: current.contract_status ?? null,
        urgentAt: updated.rows[0]?.urgent_at ?? null,
      }
    }
    let previouslyIssued = false
    if (action === 'approve' && current.contract_status === '已撤回') {
      const withdrawal = await client.query<{ contract_status: string | null }>(
        `SELECT before_value->>'contractStatus' AS contract_status
           FROM audit_logs
          WHERE entity_type = 'labor_fee_confirmation' AND entity_id = $1
            AND action IN ('labor.withdraw_approval', 'labor.update_labor', 'labor.contract_return_modification')
            AND (before_value->>'contractStatus' IN ('已下发', '已变更', '已变更已下发') OR before_value->>'previouslyIssued' = 'true')
          ORDER BY created_at DESC, id DESC
          LIMIT 1`,
        [row.id],
      )
      previouslyIssued = Boolean(withdrawal.rows[0]?.contract_status)
      if (!previouslyIssued) {
        // A contract can exist without a labor row when labor confirmation was
        // skipped. In that case the labor audit trail has no prior status, so
        // fall back to the contract export history itself.
        const exported = await client.query<{ exported: boolean }>(
          `SELECT EXISTS (
             SELECT 1
               FROM supplier_contracts sc
               JOIN audit_logs a ON a.entity_type = 'supplier_contract'
                                AND a.entity_id = sc.id
                                AND a.action = 'contract.export'
              WHERE sc.production_quote_id = $1
                AND sc.deleted_at IS NULL
                AND a.after_value->>'status' IN ('已下发', '已变更', '已变更已下发')
           ) AS exported`,
          [current.production_quote_id],
        )
        previouslyIssued = exported.rows[0]?.exported === true
      }
    }
    const transition = laborTransition(action, {
      laborStatus: current.labor_status,
      laborType: current.labor_type,
      contractStatus: current.contract_status,
      previouslyIssued,
    })
    if (!transition) throw new Error('invalid_labor_action')
    const feishuFields = laborFeishuFields(transition)
    const enteredAt = Date.now()
    const localFields: Record<string, string | number | null> = action === 'approve'
      ? { ...feishuFields, [LABOR_OWNER_CONFIRMED_AT_FIELD]: enteredAt, [CONTRACT_WORKSPACE_ENTERED_AT_FIELD]: enteredAt }
      : feishuFields
    const outboundFields = { ...localFields }
    delete outboundFields[CONTRACT_WORKSPACE_ENTERED_AT_FIELD]
    if (action === 'approve') {
      localFields.生产要求 = await laborRequirementsSnapshot(client, payloadFields(current.payload))
    }
    const nextLaborType = transition.laborType ?? current.labor_type ?? null
    const nextContractStatus = transition.contractStatus ?? current.contract_status ?? null
    await client.query(
      `UPDATE production_quotes
          SET labor_status = $2,
              status = $2,
              labor_type = COALESCE($3, labor_type),
              contract_status = COALESCE($4, contract_status),
              payload = jsonb_set(
                COALESCE(payload, '{}'::jsonb),
                '{fields}',
                COALESCE(payload->'fields', '{}'::jsonb) || $5::jsonb,
                true
              ),
              sync_status = CASE WHEN NULLIF(BTRIM(feishu_record_id), '') IS NULL THEN sync_status ELSE 'pending' END
        WHERE id = $1`,
      [current.production_quote_id, transition.laborStatus, transition.laborType ?? null, transition.contractStatus ?? null, JSON.stringify(localFields)],
    )
    const urgentUpdated = await client.query<{ urgent_at: string | null }>(
      `UPDATE labor_fee_confirmations
          SET status = $2,
              version = version + 1,
              sync_status = CASE WHEN $4::boolean THEN 'pending' ELSE sync_status END,
              urgent_at = CASE
                WHEN $3::text = 'set' THEN now()
                WHEN $3::text = 'clear' THEN NULL
                ELSE urgent_at
              END
        WHERE id = $1
        RETURNING urgent_at::text AS urgent_at`,
      [row.id, transition.laborStatus, laborUrgentMode(action, transition.laborStatus, options?.urgent), Boolean(current.feishu_record_id)],
    )
    if (transition.contractStatus) {
      await client.query(
        `UPDATE supplier_contracts SET status = $2, sync_status = CASE WHEN $3::boolean THEN 'pending' ELSE sync_status END WHERE production_quote_id = $1 AND deleted_at IS NULL`,
        [current.production_quote_id, transition.contractStatus, Boolean(current.feishu_record_id)],
      )
      await enqueueIssuedContractsForQuoteIfEnabled(client, options?.config, current.production_quote_id, '来源状态变化')
    }
    if (action === 'approve') {
      await ensureApprovedLaborContract(client, row.id, current.production_quote_id)
    }
    if (transition.laborStatus === '审核通过') {
      await setProductionWorkflowStatusByRecordId(client, current.production_record_id, '待合同下单')
    } else if (action === 'update_labor') {
      await setProductionWorkflowStatusByRecordId(client, current.production_record_id, '工费确认中')
    } else if (action === 'return_to_follower' && !current.feishu_record_id) {
      // Local production orders must reopen the supplier step so the follower can resubmit.
      await setProductionWorkflowStatusByRecordId(client, current.production_record_id, '待确认供应商')
    } else if (transition.laborStatus === '退回报价' || transition.laborStatus === '退回跟单' || transition.laborStatus === '老板审核') {
      await setProductionWorkflowStatusByRecordId(client, current.production_record_id, '工费确认中')
    }
    if (reason) {
      await client.query(
        `INSERT INTO labor_comments (labor_fee_confirmation_id, author_union_id, author_name, body, comment_type, approval_action)
         VALUES ($1, $2, $3, $4, 'general', $5)`,
        [row.id, session.unionId, session.name, reason, action],
      )
    }
    await insertLaborFeishuStatus(client, {
      laborId: row.id,
      productionQuoteId: current.production_quote_id,
      recordId: current.feishu_record_id ?? '',
      action,
      fromStatus: current.labor_status ?? '',
      fields: outboundFields,
      occurrenceId: laborStatusOccurrenceId(row.id, action, current.labor_status ?? '', Number(current.version) + 1),
    })
    if (transition.clearExportedAt) {
      await enqueueProductionOrderFieldUpdate(client, {
        recordId: current.production_record_id,
        fields: productionProcurementOrderedAtFields(null),
        idempotencyKey: `feishu.production_order.labor:${row.id}:v${Number(current.version) + 1}:withdraw`,
        preserveClosedOrder: nextLaborType === '更新工费',
      })
      if (action !== 'update_labor') {
        await revertProductionContractExportStatus(client, current.production_record_id)
      }
    }
    const beforeValue = { status: current.labor_status, laborType: current.labor_type, contractStatus: current.contract_status }
    const afterValue = { status: transition.laborStatus, laborType: nextLaborType, contractStatus: nextContractStatus, reason: reason || null,
      ...(action === 'approve' ? { productionRequirements: localFields.生产要求 } : {}),
    }
    const auditResult = await client.query<{ id: string }>(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, $2, $3, 'labor_fee_confirmation', $4, $5, $6, 'web')
       RETURNING id::text AS id`,
      [
        session.userId,
        session.actingAsRole ?? null,
        `labor.${action}`,
        row.id,
        beforeValue,
        afterValue,
      ],
    )
    await insertLaborSaveRecord(client, {
      laborId: row.id,
      actorId: session.userId,
      action: `labor.${action}.save`,
      beforeValue,
      afterValue,
    })
    await client.query('COMMIT')
    options?.onCommit?.({
      beforeContractStatus: current.contract_status ?? null,
      afterContractStatus: nextContractStatus,
      actedAt: new Date(enteredAt).toISOString(),
      auditId: auditResult?.rows?.[0]?.id ?? null,
      purchaserUnionId: current.purchaser_union_id ?? row.purchaser_union_id ?? null,
      supplierName: current.supplier_name ?? row.supplier_name ?? null,
      productionQuoteId: current.production_quote_id,
      feishuRecordId: current.feishu_record_id ?? null,
    })
    return {
      status: transition.laborStatus,
      laborType: nextLaborType,
      contractStatus: nextContractStatus,
      urgentAt: urgentUpdated.rows[0]?.urgent_at ?? null,
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
