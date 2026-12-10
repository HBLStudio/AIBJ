import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { contractExportDenial, type ContractFileOperation } from '../../shared/contract-export-access.js'
import { applyContractVisibility, contractCanExport, contractJobRoles, effectiveContractStatus, loadVisibleContractRows } from './contract-access.js'
import { insertContractExportArchive, persistContractExportFile } from './contract-export-records.js'
import { insertContractSaveRecord } from './contract-save-records.js'
import { insertNewQuoteFieldUpdate } from './labor-outbox.js'
import { applyProductionContractExportStatus, enqueueProductionOrderFieldUpdate } from './production-order-actions.js'
import { productionProcurementOrderedAtFields } from './production-order-fields.js'
import { lockProductionOrdersByQuoteIds } from './production-labor-entry.js'
import { contractFromSql } from './labor-list-query.js'
import { contractBusinessIdJoinSql, contractSelect, getContractWorkspaceRoles, relatedQuoteBusinessJoinSql, type LaborQueryRow } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { ContractExportError } from './contract-export-errors.js'
import { enqueueContractCollaborationIfEnabled, loadCollaborationContractData } from './supplier-collaboration-outbox.js'
import { listCollaborationImageApprovals, type CollaborationImageApproval } from './supplier-collaboration-versioned-images.js'
import { expectedIssueImageApprovals, issueImageReviewInput, staleIssueImageApprovals } from './contract-issue-images.js'

export async function nextPurchaseBatchNo(client: PoolClient, date: Date) {
  const dateParts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Shanghai', year: '2-digit', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const dateKey = `${dateParts.find(part => part.type === 'year')?.value}${dateParts.find(part => part.type === 'month')?.value}${dateParts.find(part => part.type === 'day')?.value}`
  const saved = await client.query<{ sequence_no: number }>(
    `INSERT INTO contract_purchase_batch_counters (batch_date, sequence_no)
     VALUES (to_date($1, 'YYMMDD'), 1)
     ON CONFLICT (batch_date) DO UPDATE SET sequence_no = contract_purchase_batch_counters.sequence_no + 1
     RETURNING sequence_no`,
    [dateKey],
  )
  return `${dateKey}${String(saved.rows[0]!.sequence_no).padStart(2, '0')}`
}

export function sameContractExportSnapshot(previous: LaborQueryRow[], locked: LaborQueryRow[], operation: ContractFileOperation = 'export') {
  if (previous.length !== locked.length) return false
  const lockedById = new Map(locked.map((row) => [row.id, row]))
  return previous.every((row) => {
    const next = lockedById.get(row.id)
    return Boolean(next && !contractExportDenial(next.labor_status, next.contract_status, operation)
      && isDeepStrictEqual(
        { ...row, contract_status: effectiveContractStatus(row.contract_status), skip_labor_confirmation: row.skip_labor_confirmation === true },
        { ...next, contract_status: effectiveContractStatus(next.contract_status), skip_labor_confirmation: next.skip_labor_confirmation === true },
      ))
  })
}

export async function finalizeContractExport(
  pool: Pool,
  config: AppConfig,
  input: {
    roles: Set<string>
    unionId: string
    userId: string
    actingAsRole?: string | null
    imagePolicy?: 'approved' | 'pending' | 'none'
    imageApprovals?: Record<string, CollaborationImageApproval[]>
  },
  resolved: LaborQueryRow[],
  workbook: { buffer: Buffer; fileName: string },
  exportedAt: Date,
  operation: ContractFileOperation,
) {
  if (!contractCanExport(input.roles)) throw new ContractExportError('contract_export_forbidden', 403)
  const writtenPaths: string[] = []
  const client = await pool.connect()
  const issuedProductionRecordIds: string[] = []
  let issueCommitRequested = false
  try {
    await client.query('BEGIN')
    await lockProductionOrdersByQuoteIds(client, resolved.map((row) => row.production_quote_id))
    const conditions = [
      'c.id = ANY($1::uuid[])',
      'pq.deleted_at IS NULL',
      'c.deleted_at IS NULL',
      "pq.labor_status = '审核通过'",
    ]
    const values: Array<string | number | string[]> = [resolved.map((row) => row.id)]
    applyContractVisibility(conditions, values, contractJobRoles(input.roles) as never, input.unionId)
    const locked = await client.query<LaborQueryRow>(
      `SELECT ${contractSelect}
         FROM ${contractFromSql}
         ${contractBusinessIdJoinSql}
         ${relatedQuoteBusinessJoinSql}
        WHERE ${conditions.join(' AND ')}
        FOR UPDATE OF pq, c`,
      values,
    )
    const session = { ...input, name: '' }
    const currentRoles = contractJobRoles(await getContractWorkspaceRoles(client as unknown as Pool, session))
    if (!contractCanExport(currentRoles)
      || !await hasPolicyAction(client as unknown as Pool, session, 'contract', 'contract.export')) {
      throw new ContractExportError('contract_export_forbidden', 403)
    }
    const visible = await loadVisibleContractRows(client as unknown as Pool, resolved.map(row => row.id), currentRoles as never, input.unionId)
    if (!sameContractExportSnapshot(resolved, visible, operation) || !sameContractExportSnapshot(resolved, locked.rows, operation)) {
      throw new ContractExportError('contract_export_changed', 409)
    }
    if (operation === 'export') {
      await client.query('COMMIT')
      return []
    }
    const exportId = crypto.randomUUID()
    const persisted = await persistContractExportFile(config, {
      exportId,
      buffer: workbook.buffer,
    })
    writtenPaths.push(persisted.absolutePath)
    const purchaseBatchNo = await nextPurchaseBatchNo(client, exportedAt)
    await insertContractExportArchive(client, {
      exportId,
      actorId: input.userId,
      actingAsRole: input.actingAsRole ?? null,
      fileName: workbook.fileName,
      recordCount: resolved.length,
      exportedAt,
      purchaseBatchNo,
      asset: persisted,
    })
    const issueFields = { 合同状态: '已下发', 合同导出时间: exportedAt.getTime() }
    for (const row of resolved) {
      const previousStatus = effectiveContractStatus(row.contract_status)
      const nextStatus = '已下发'
      const approvals = input.imageApprovals?.[row.id] ?? []
      const issueImagePolicy = input.imagePolicy ?? 'pending'
      if (operation === 'issue' && config.SUPPLIER_COLLABORATION_SNAPSHOT_V2 === 'true' && issueImagePolicy === 'approved') {
        const loaded = await loadCollaborationContractData(client, row.id, true)
        if (loaded) {
          const candidates = await listCollaborationImageApprovals(client as unknown as Pool, config, issueImageReviewInput(loaded))
          const imageCandidates = candidates.filter((item) => item.category === '产品' || item.category === '最终确认')
          if (imageCandidates.some((item) => !item.sourceDigest)) {
            throw new ContractExportError('contract_issue_image_unavailable', 409)
          }
          if (staleIssueImageApprovals(expectedIssueImageApprovals(imageCandidates), approvals)) {
            throw new ContractExportError('contract_issue_image_approval_changed', 409)
          }
        }
      }
      await client.query(
        `UPDATE production_quotes
              SET contract_status = $2,
                  payload = jsonb_set(
                    COALESCE(payload, '{}'::jsonb),
                    '{fields}',
                    COALESCE(payload->'fields', '{}'::jsonb) || $3::jsonb,
                    true
                  ),
                  sync_status = CASE WHEN $4::boolean THEN 'pending' ELSE sync_status END
            WHERE id = $1`,
        [row.production_quote_id, nextStatus, JSON.stringify(issueFields), Boolean(row.feishu_record_id)],
      )
      await client.query(
        `UPDATE supplier_contracts SET status = $2, sync_status = CASE WHEN $3::boolean THEN 'pending' ELSE sync_status END WHERE id = $1`,
        [row.id, nextStatus, Boolean(row.feishu_record_id)],
      )
      await insertNewQuoteFieldUpdate(client, {
        laborId: row.labor_id,
        contractId: row.id,
        productionQuoteId: row.production_quote_id,
        recordId: row.feishu_record_id ?? '',
        fields: issueFields,
      })
      await enqueueProductionOrderFieldUpdate(client, {
        recordId: row.production_record_id,
        fields: productionProcurementOrderedAtFields(exportedAt),
      })
      await applyProductionContractExportStatus(client, row.production_record_id)
      if (row.production_record_id) issuedProductionRecordIds.push(row.production_record_id)
      await client.query(
        `INSERT INTO contract_export_items
           (export_id, contract_id, production_quote_id, feishu_record_id, previous_status, next_status)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [exportId, row.id, row.production_quote_id, row.feishu_record_id, previousStatus, nextStatus],
      )
      await client.query(
        `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, $2, 'contract.export', 'supplier_contract', $3, $4, $5, 'web')`,
        [
          input.userId,
          input.actingAsRole ?? null,
          row.id,
          { status: previousStatus },
          {
            status: nextStatus,
            exportId,
            purchaseBatchNo,
            fileName: workbook.fileName,
            ...(operation === 'issue' ? { 图片外发策略: issueImagePolicy, 图片核准数量: issueImagePolicy === 'approved' ? approvals.length : 0 } : {}),
          },
        ],
      )
      await insertContractSaveRecord(client, {
        contractId: row.id,
        actorId: input.userId,
        action: 'contract.export.save',
        beforeValue: { status: previousStatus },
        afterValue: {
          status: nextStatus,
          exportId,
          purchaseBatchNo,
          fileName: workbook.fileName,
          ...(operation === 'issue' ? { 图片外发策略: issueImagePolicy, 图片核准数量: issueImagePolicy === 'approved' ? approvals.length : 0 } : {}),
        },
      })
      let collaborationResult
      try {
        collaborationResult = await enqueueContractCollaborationIfEnabled(client, config, {
          contractId: row.id,
          eventType: previousStatus === '已变更' ? '内容变化' : '首次下发',
          exportBatchId: exportId,
          purchaseBatchNo,
          issuedAt: exportedAt,
          actorId: operation === 'issue' && issueImagePolicy === 'approved' ? input.userId : undefined,
          imageApprovals: operation === 'issue' && issueImagePolicy === 'approved' ? approvals : undefined,
          forceNoImages: operation === 'issue' && issueImagePolicy === 'none',
        })
      } catch (error) {
        if (error instanceof Error && error.message === 'collaboration_attachment_approval_changed') {
          throw new ContractExportError('contract_issue_image_approval_changed', 409)
        }
        throw error
      }
      if (operation === 'issue' && issueImagePolicy === 'approved' && collaborationResult && !collaborationResult.skipped) {
        const pictures = collaborationResult.payload.合同快照.图片栏状态
        if (pictures && Object.values(pictures).includes('待补')) {
          throw new ContractExportError('contract_issue_image_approval_changed', 409)
        }
      }
    }
    issueCommitRequested = true
    await client.query('COMMIT')
    return issuedProductionRecordIds
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (issueCommitRequested) throw new ContractExportError('contract_issue_unconfirmed', 503, { cause: error })
    await Promise.all(writtenPaths.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    if (error instanceof ContractExportError) throw error
    const code = error instanceof Error ? error.message : ''
    if (code === 'contract_template_missing' || code === 'contract_export_empty') {
      throw new ContractExportError(code, code === 'contract_export_empty' ? 400 : 500)
    }
    throw new ContractExportError('contract_export_failed', 500, { cause: error })
  } finally {
    client.release()
  }
}
