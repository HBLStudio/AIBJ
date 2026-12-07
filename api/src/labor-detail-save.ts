import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { jsonbParam } from '../../shared/json.js'
import { laborEditAllowed } from '../../shared/labor-actions.js'
import { calculateQuoteCost, normalizeQuoteCalculationRows, quoteCostFieldsWithDerivedWeight, validateQuoteCalculationInputs } from '../../shared/quote-calculation.js'
import { diffLaborDetailRowsChanges, enqueueLaborContractChangeNotifications } from './contract-change-list.js'
import { lockLaborDetailTarget } from './labor-detail-target.js'
import { laborRelatedCalculationFields, laborWorkingMaterialStyle } from './labor-material.js'
import { laborFollowerUnionId } from './labor-notifications.js'
import { laborSpecFields, withSemiFinishedWeightPayload } from './labor-quote-details.js'
import { insertLaborSaveRecord } from './labor-save-records.js'
import { laborSyncNotesSource } from './labor-sync-notes.js'
import { getWorkspaceRoles } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { laborCanSync } from './labor-sync-utils.js'
import type { LaborQueryRow, WorkspaceRole } from './labor-workspace-access.js'
import { laborRelatedQuoteId, loadRelatedQuote } from './labor-workspace-map.js'
import { payloadFields } from './new-quote-fields.js'
import { allowedRowsForQuote } from './quote-detail-rows.js'
import { parseRows, snapshotReferences } from './quote-details.js'
import { copySyncNotes, loadSyncNotes } from './quote-sync-notes.js'
import { assertLockedLaborSourceScope, lockLaborTransferRecords } from './labor-transfer-scope.js'
import { enqueueIssuedContractsForQuoteIfEnabled } from './supplier-collaboration-outbox.js'

export async function saveLaborDetailRows(pool: Pool, input: {
  session: { userId: string | null; unionId: string; name?: string; actingAsRole?: string | null }
  roles: Set<WorkspaceRole>
  row: LaborQueryRow
  body: { rows?: unknown; material?: string; style?: string; syncSourceRecordId?: unknown }
  config?: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'> & Partial<AppConfig>
}) {
  const { row, session, body, config } = input
  let { roles } = input
  const initialFields = payloadFields(row.fields)
  const initialRelatedId = laborRelatedQuoteId(initialFields)
  const initialRelated = await loadRelatedQuote(pool, initialRelatedId)
  const initialPair = laborWorkingMaterialStyle({
    payloadFields: initialFields,
    relatedFields: payloadFields(initialRelated?.payload),
    calculationFields: laborRelatedCalculationFields(initialRelated),
  })
  const previewPair = laborWorkingMaterialStyle({
    previewMaterial: body.material, previewStyle: body.style, payloadFields: { 材质: initialPair.material, 款式: initialPair.style },
  })
  const sourceRows = await snapshotReferences(pool, parseRows(body.rows))
  const noteSource = await laborSyncNotesSource(pool, {
    sourceRecordId: body.syncSourceRecordId, session, roles, target: row, ...previewPair,
  })
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (noteSource) await lockLaborTransferRecords(client, row.production_quote_id, noteSource.id)
    const target = await lockLaborDetailTarget(client, row, roles, session.unionId)
    roles = await getWorkspaceRoles(client as unknown as Pool, session)
    if (!await hasPolicyAction(client as unknown as Pool, session, 'labor', 'labor.save')) throw new Error('labor_status_changed')
    const actor = { actorUnionId: session.unionId, assignedQuoterUnionId: target.quoter_union_id, legacyLaborId: target.legacy_labor_id }
    if (!laborEditAllowed(roles, target.labor_status, actor)
      || (noteSource && !laborCanSync(roles, target.labor_status, actor))) throw new Error('labor_status_changed')
    if (noteSource) await assertLockedLaborSourceScope(client, noteSource.id, target.payload, roles, session.unionId)
    const fields = payloadFields(target.payload)
    const relatedId = laborRelatedQuoteId(fields)
    if (relatedId !== initialRelatedId) throw new Error('labor_status_changed')
    const related = await loadRelatedQuote(client, relatedId)
    const relatedFields = payloadFields(related?.payload)
    const calculationFields = laborRelatedCalculationFields(related)
    const currentPair = laborWorkingMaterialStyle({ payloadFields: fields, relatedFields, calculationFields })
    if (currentPair.material !== initialPair.material || currentPair.style !== initialPair.style) throw new Error('labor_status_changed')
    const { material, style } = laborWorkingMaterialStyle({
      previewMaterial: body.material, previewStyle: body.style, payloadFields: fields, relatedFields, calculationFields,
    })
    const rows = allowedRowsForQuote(sourceRows, { payload: { fields: { 材质: material, 款式: style } } })
    const normalizedRows = normalizeQuoteCalculationRows(rows)
    const calculation = calculateQuoteCost(
      material,
      quoteCostFieldsWithDerivedWeight({ ...calculationFields, ...relatedFields, ...laborSpecFields(fields, related?.payload, calculationFields) }, material, style, normalizedRows),
      normalizedRows,
    )
    const validationError = validateQuoteCalculationInputs(material, calculation.inputs.fields, calculation.inputs.rows)
    if (validationError) throw new Error(validationError)
    const previous = await client.query<{ version: number; rows: unknown }>(
      'SELECT version, rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1 FOR UPDATE', [row.id],
    )
    const version = Number(previous.rows[0]?.version ?? 0) + 1
    const changeList = diffLaborDetailRowsChanges(
      previous.rows[0]?.rows ?? [],
      rows,
      String(fields.半成品重量 ?? ''),
      String(calculation.inputs.fields.半成品重量 ?? ''),
    )
    const contractWasChanged = changeList.length > 0 && target.contract_status?.trim() === '已下发'
    await client.query(
      `INSERT INTO labor_detail_sets (labor_fee_confirmation_id, version, rows, updated_by)
       VALUES ($1, $2, $3, $4) ON CONFLICT (labor_fee_confirmation_id) DO UPDATE
       SET version = EXCLUDED.version, rows = EXCLUDED.rows, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [row.id, version, jsonbParam(rows), session.userId],
    )
    const nextWeight = String(calculation.inputs.fields.半成品重量 ?? '')
    const basePayload = withSemiFinishedWeightPayload(target.payload, nextWeight)
    const nextPayload = contractWasChanged
      ? { ...basePayload, fields: { ...(basePayload.fields && typeof basePayload.fields === 'object' ? basePayload.fields : {}), 合同状态: '已变更' } }
      : basePayload
    if (contractWasChanged) {
      await client.query(
        `UPDATE production_quotes SET payload = $2, contract_status = '已变更' WHERE id = $1`,
        [row.production_quote_id, nextPayload],
      )
      await client.query(
        `UPDATE supplier_contracts SET status = '已变更',
                payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}', COALESCE(payload->'fields', '{}'::jsonb) || '{"合同状态":"已变更"}'::jsonb, true)
          WHERE production_quote_id = $1 AND deleted_at IS NULL`,
        [row.production_quote_id],
      )
      await enqueueIssuedContractsForQuoteIfEnabled(client, config, row.production_quote_id, '内容变化')
    } else {
      await client.query('UPDATE production_quotes SET payload = $2 WHERE id = $1', [row.production_quote_id, nextPayload])
    }
    const copiedNotes = noteSource ? await copySyncNotes(client, { type: 'labor', id: row.id },
      await loadSyncNotes(client, { type: 'labor', id: noteSource.id }, noteSource.viewer, roles)) : 0
    await insertLaborSaveRecord(client, {
      laborId: row.id, actorId: session.userId, action: 'labor.detail.save',
      beforeValue: { rows: previous.rows[0]?.rows ?? [], 半成品重量: String(fields.半成品重量 ?? '') },
      afterValue: { rows, 半成品重量: calculation.inputs.fields.半成品重量 ?? '', ...(noteSource ? { syncSourceId: noteSource.id, copiedNotes } : {}), ...(changeList.length ? { _changeList: changeList } : {}) },
    })
    if (changeList.length > 0 && config) {
      let followerUnionId: string | null = null
      try {
        followerUnionId = await laborFollowerUnionId(client as unknown as Pool, fields)
      } catch {
        followerUnionId = null
      }
      await enqueueLaborContractChangeNotifications(client, config, {
        laborId: row.id,
        productionQuoteId: row.production_quote_id,
        feishuRecordId: target.feishu_record_id ?? row.feishu_record_id,
        productionOrderId: target.production_order_id ?? null,
        sourceLabel: '报价员已修改工费明细',
        changes: changeList,
        operatorUnionId: session.unionId,
        operatorName: session.name,
        eventKey: `detail:v${version}`,
        quoterUnionId: target.quoter_union_id ?? row.quoter_union_id,
        followerUnionId,
        laborStatus: row.labor_status,
        purchaserUnionIds: [target.purchaser_union_id ?? row.purchaser_union_id],
        supplierNames: [target.supplier_name ?? row.supplier_name],
        beforeContractStatus: target.contract_status ?? row.contract_status,
        afterContractStatus: contractWasChanged ? '已变更' : (target.contract_status ?? row.contract_status),
      })
    }
    await client.query('COMMIT')
    return { initialized: true, rows, calculation }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}
