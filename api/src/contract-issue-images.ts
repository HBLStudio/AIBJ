import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { contractExportDenial } from '../../shared/contract-export-access.js'
import { contractJobRoles, loadVisibleContractRows, resolveContractRowsByRequestIds } from './contract-access.js'
import { ContractExportError } from './contract-export-errors.js'
import { loadCollaborationContractData } from './supplier-collaboration-outbox.js'
import { listCollaborationImageApprovals, type CollaborationImageApproval } from './supplier-collaboration-versioned-images.js'
import { payloadFieldText, payloadFields } from './new-quote-fields.js'

export type ContractIssueImageReview = {
  contractId: string
  businessId: string
  sku: string
  images: Array<{
    attachmentId: string
    category: string
    sourceDigest: string
    previewUrl: string
  }>
  unavailable: number
}

export type ContractIssueImageReviewResult = {
  versioned: boolean
  contracts: ContractIssueImageReview[]
  totalImages: number
  totalUnavailable: number
}

export function issueImageReviewInput(loaded: NonNullable<Awaited<ReturnType<typeof loadCollaborationContractData>>>) {
  return {
    production: loaded.row.collaboration_production,
    contract: loaded.row,
    otherRefs: [],
  }
}

export async function loadContractIssueImageReviews(
  pool: Pool,
  config: AppConfig,
  input: { recordIds: string[]; roles: Set<string>; unionId: string },
): Promise<ContractIssueImageReviewResult> {
  const versioned = config.SUPPLIER_COLLABORATION_SNAPSHOT_V2 === 'true'
  if (!versioned) return { versioned: false, contracts: [], totalImages: 0, totalUnavailable: 0 }
  const ids = [...new Set(input.recordIds.map((id) => id.trim()).filter(Boolean))]
  if (!ids.length) throw new ContractExportError('contract_export_empty', 400)
  const visible = await loadVisibleContractRows(pool, ids, contractJobRoles(input.roles) as never, input.unionId)
  const resolved = resolveContractRowsByRequestIds(visible, ids)
  if (!resolved) throw new ContractExportError('contract_export_record_forbidden', 403)
  for (const row of resolved) {
    const denial = contractExportDenial(row.labor_status, row.contract_status, 'issue')
    if (denial) throw new ContractExportError(denial, 403)
  }
  const contracts: ContractIssueImageReview[] = []
  for (const row of resolved) {
    const loaded = await loadCollaborationContractData(pool, row.id, true)
    if (!loaded) continue
    const candidates = await listCollaborationImageApprovals(pool, config, issueImageReviewInput(loaded))
    const imageCandidates = candidates.filter((item) => item.category === '产品' || item.category === '最终确认')
    const readable = imageCandidates
      .filter((item) => Boolean(item.sourceDigest))
      .map((item) => ({ ...item, sourceDigest: item.sourceDigest as string }))
    const fields = payloadFields(row.fields)
    contracts.push({
      contractId: row.id,
      businessId: row.business_id ?? '',
      sku: payloadFieldText(fields.SKU) ?? '',
      images: readable.map((item) => ({
        attachmentId: item.attachmentId,
        category: item.category,
        sourceDigest: item.sourceDigest,
        previewUrl: `/api/supplier-contracts/${encodeURIComponent(row.id)}/issue-image/${encodeURIComponent(item.attachmentId)}?sourceDigest=${encodeURIComponent(item.sourceDigest)}`,
      })),
      unavailable: imageCandidates.length - readable.length,
    })
  }
  return {
    versioned,
    contracts,
    totalImages: contracts.reduce((sum, item) => sum + item.images.length, 0),
    totalUnavailable: contracts.reduce((sum, item) => sum + item.unavailable, 0),
  }
}

export function expectedIssueImageApprovals(items: Array<{ attachmentId: string; sourceDigest: string | null }>) {
  const expected = new Map<string, string>()
  for (const item of items) if (item.sourceDigest) expected.set(item.attachmentId, item.sourceDigest)
  return expected
}

export function staleIssueImageApprovals(
  expected: Map<string, string>,
  provided: CollaborationImageApproval[],
) {
  const supplied = new Map(provided.map((item) => [item.attachmentId, item.sourceDigest]))
  if (supplied.size !== provided.length || expected.size !== supplied.size) return true
  for (const [attachmentId, sourceDigest] of expected) {
    if (supplied.get(attachmentId) !== sourceDigest) return true
  }
  return false
}
