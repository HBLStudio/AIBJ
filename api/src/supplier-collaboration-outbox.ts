import crypto from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { purchaserTrainingBatchSql } from './test-record-scope.js'
import type { AppConfig } from '../../shared/config.js'
import { withTransaction } from '../../shared/db.js'
import { contractFromSql } from './labor-list-query.js'
import {
  contractBusinessIdJoinSql,
  contractSelect,
  relatedQuoteBusinessJoinSql,
  type LaborQueryRow,
} from './labor-workspace-access.js'
import { laborRelatedQuoteId, loadRelatedQuotes, type RelatedQuoteSnapshot } from './labor-workspace-map.js'
import { payloadFieldText, payloadFields } from './new-quote-fields.js'
import { loadContractExportFollowerNames } from './contract-export-people.js'
import { loadContractExportSupplierNotes } from './contract-export-notes.js'
import { supplierDueDate, supplierDueDays } from './contract-export-dates.js'
import { toContractExportRecord, toPurchaseExportRecord } from './contract-export-mapping.js'
import { loadExportImage } from './contract-export-media.js'
import type { ContractExportImageRef } from './contract-export-workbook.js'
import {
  buildCollaborationContractSnapshot,
  collaborationDigest,
  type CollaborationAttachment,
  type CollaborationEventPayload,
  type CollaborationImageColumns,
} from './supplier-collaboration-snapshot.js'
import { versionCollaborationImages, type CollaborationImageApproval } from './supplier-collaboration-versioned-images.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

export type CollaborationConfig = {
  env: '开发' | '测试' | '正式'
  keyId: string
  secret: string
  targetBaseUrl?: string
  dataScope?: '正式业务' | '隔离测试'
}

export function loadCollaborationConfig(config: AppConfig): CollaborationConfig | undefined {
  if (!config.SUPPLIER_COLLABORATION_ENV || !config.SUPPLIER_COLLABORATION_KEY_ID || !config.SUPPLIER_COLLABORATION_SECRET) {
    return undefined
  }
  return {
    env: config.SUPPLIER_COLLABORATION_ENV,
    keyId: config.SUPPLIER_COLLABORATION_KEY_ID,
    secret: config.SUPPLIER_COLLABORATION_SECRET,
    targetBaseUrl: config.SUPPLIER_COLLABORATION_BASE_URL,
    dataScope: config.SUPPLIER_COLLABORATION_DATA_SCOPE,
  }
}

export function collectCollaborationAttachmentRefs(
  row: LaborQueryRow,
  related: RelatedQuoteSnapshot | null | undefined,
  supplierNoteImages: ContractExportImageRef[] = [],
): Array<{ attachmentId: string; category: '产品' | 'CAD' | '包装' | 'LOGO' | '供应商备注'; ref: ContractExportImageRef }> {
  const skipLabor = row.skip_labor_confirmation === true
  const kindMap = {
    product: '产品',
    cad: 'CAD',
    packaging: '包装',
    logo: 'LOGO',
  } as const
  const mainRefs = skipLabor
    ? toPurchaseExportRecord(row, related, '', supplierNoteImages).cadImages
    : toContractExportRecord(row, related, '', supplierNoteImages).cadImages
  const result: Array<{ attachmentId: string; category: '产品' | 'CAD' | '包装' | 'LOGO' | '供应商备注'; ref: ContractExportImageRef }> = []
  const seen = new Set<string>()
  for (const ref of mainRefs) {
    const attachmentId = (ref.assetId || ref.fileToken || '').trim()
    if (!attachmentId || seen.has(attachmentId)) continue
    seen.add(attachmentId)
    result.push({
      attachmentId,
      category: ref.kind ? kindMap[ref.kind] : 'CAD',
      ref,
    })
  }
  for (const ref of supplierNoteImages) {
    const attachmentId = (ref.assetId || ref.fileToken || '').trim()
    if (!attachmentId || seen.has(attachmentId)) continue
    seen.add(attachmentId)
    result.push({ attachmentId, category: '供应商备注', ref })
  }
  return result
}

const MAX_COLLABORATION_ATTACHMENT_BYTES = 20_971_520

function detectCollaborationMimeType(
  contentType: string | undefined,
  filename: string | undefined,
  buffer: Buffer,
): CollaborationAttachment['实际类型'] | null {
  const ct = (contentType ?? '').toLowerCase()
  if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return 'image/jpeg'
  if (ct.includes('image/png')) return 'image/png'
  if (ct.includes('image/webp')) return 'image/webp'
  if (ct.includes('application/pdf')) return 'application/pdf'
  const lower = (filename ?? '').toLowerCase()
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (buffer.length >= 12) {
    if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg'
    if (buffer[0] === 0x89 && buffer[1] === 0x50) return 'image/png'
    if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
    if (buffer.toString('ascii', 0, 4) === '%PDF') return 'application/pdf'
  }
  return null
}

const ATTACHMENT_LOAD_CONCURRENCY = 4
const COLLABORATION_PUSH_TIMEOUT_MS = 15_000
const COLLABORATION_RECEIPT_TIMEOUT_MS = 10_000

async function mapConcurrent<T, R>(items: readonly T[], concurrency: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  if (!items.length) return []
  const results = new Array<R>(items.length)
  let cursor = 0
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index]!, index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return results
}

export async function resolveCollaborationAttachments(
  db: Pool | PoolClient,
  config: AppConfig | undefined,
  contractId: string,
  refs: ReturnType<typeof collectCollaborationAttachmentRefs>,
): Promise<{ attachments: CollaborationAttachment[]; attachmentsComplete: boolean }> {
  if (!refs.length) return { attachments: [], attachmentsComplete: true }
  if (!config) return { attachments: [], attachmentsComplete: false }
  const slice = refs.slice(0, 30)
  const resolved = await mapConcurrent(slice, ATTACHMENT_LOAD_CONCURRENCY, async (item): Promise<CollaborationAttachment | null> => {
    try {
      const loaded = await loadExportImage(db as Pool, config, item.ref)
      if (!loaded?.buffer?.length || loaded.buffer.byteLength > MAX_COLLABORATION_ATTACHMENT_BYTES) {
        return null
      }
      const mime = detectCollaborationMimeType(loaded.contentType, item.ref.name ?? loaded.name, loaded.buffer)
      if (!mime) {
        return null
      }
      return {
        附件编号: item.attachmentId.slice(0, 200),
        归属合同: contractId,
        分类: item.category,
        文件名: (item.ref.name || loaded.name || `${item.attachmentId}.bin`).slice(0, 200),
        实际类型: mime,
        字节数: loaded.buffer.byteLength,
        内容摘要: sha256Hex(loaded.buffer),
        资料版本: (item.ref.assetId || item.ref.fileToken || item.attachmentId).slice(0, 200),
        可见范围: '供应商可见',
      }
    } catch {
      return null
    }
  })
  const attachments: CollaborationAttachment[] = []
  let attachmentsComplete = refs.length <= 30
  for (const entry of resolved) {
    if (entry) attachments.push(entry)
    else attachmentsComplete = false
  }
  return { attachments, attachmentsComplete }
}

export function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex')
}

export function signCollaborationRequest(input: {
  env: '开发' | '测试' | '正式'
  method: 'GET' | 'POST'
  path: string
  timestamp: string
  eventId: string
  body: string
  keyId: string
  secret: string
}): Record<string, string> {
  const bodyHash = sha256Hex(input.method === 'GET' ? '' : input.body)
  const signing = ['1', input.env, input.method, input.path, input.timestamp, input.eventId, bodyHash].join('\n')
  const signature = crypto.createHmac('sha256', input.secret).update(signing).digest('hex')
  return {
    'content-type': 'application/json',
    'x-aibj-key-id': input.keyId,
    'x-aibj-timestamp': input.timestamp,
    'x-aibj-event-id': input.eventId,
    'x-aibj-signature': signature,
  }
}

export function verifyCollaborationSignature(
  request: Pick<FastifyRequest, 'headers' | 'method' | 'url'>,
  config: CollaborationConfig,
  eventId: string,
  rawBody = '',
): boolean {
  const keyId = String(request.headers['x-aibj-key-id'] ?? '')
  const timestamp = String(request.headers['x-aibj-timestamp'] ?? '')
  const headerEventId = String(request.headers['x-aibj-event-id'] ?? '')
  const signature = String(request.headers['x-aibj-signature'] ?? '')
  if (keyId !== config.keyId || headerEventId !== eventId || !/^\d+$/.test(timestamp)) return false
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false
  if (!/^[a-f0-9]{64}$/.test(signature)) return false
  const bodyHash = sha256Hex(request.method.toUpperCase() === 'GET' ? '' : rawBody)
  const signing = ['1', config.env, request.method.toUpperCase(), request.url, timestamp, eventId, bodyHash].join('\n')
  const expected = crypto.createHmac('sha256', config.secret).update(signing).digest()
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'))
}

type ContractSnapshotDbRow = LaborQueryRow & {
  supplier_code: string | null
  purchaser_union_id: string | null
  purchaser_name: string | null
  deleted_at: Date | string | null
  updated_at: Date | string | null
  test_record_owner_union_id: string | null
  collaboration_production: unknown
  collaboration_follower_identity: string | null
  collaboration_has_production: boolean
}

export const collaborationProductionJoin = `LEFT JOIN LATERAL (
  SELECT po.id, po.payload, po.supplier_code, po.deleted_at, po.handler_union_id
  FROM production_orders po
  WHERE (pq.production_order_id IS NOT NULL AND pq.production_order_id = po.id
    AND (NULLIF(pq.production_record_id,'') IS NULL OR po.feishu_record_id = pq.production_record_id))
    OR (pq.production_order_id IS NULL AND po.feishu_record_id = NULLIF(pq.production_record_id,''))
  ORDER BY po.id
  LIMIT 1
) collaboration_source ON true`

export const collaborationScopeSql = `CASE WHEN ${purchaserTrainingBatchSql('pq')}
  AND ${purchaserTrainingBatchSql('collaboration_source')}
  AND c.deleted_at IS NULL
  AND collaboration_source.deleted_at IS NULL
  AND collaboration_source.id = pq.production_order_id
  AND collaboration_source.supplier_code = pq.supplier_code
  AND c.supplier_code = pq.supplier_code
  AND pq.supplier_code IN ('SUP-02989','SUP-02990','SUP-02991','SUP-02992','SUP-02993','SUP-02994','SUP-02995','SUP-02996','SUP-02997')
  AND EXISTS (
    SELECT 1 FROM reference_records training_supplier
     WHERE training_supplier.category = '供应商花名册' AND training_supplier.deleted_at IS NULL
       AND training_supplier.supplier_code = pq.supplier_code
       AND BTRIM(COALESCE(training_supplier.payload #>> '{fields,采购员,0}', training_supplier.payload #>> '{fields,采购员}')) = pq.purchaser_union_id
       AND BTRIM(c.supplier_name) = BTRIM(training_supplier.payload #>> '{fields,供应商名称}')
       AND BTRIM(COALESCE(NULLIF(pq.payload #>> '{fields,修改供应商}', ''), pq.supplier_name)) = BTRIM(c.supplier_name)
  ) THEN '正式业务'
  WHEN aibj_is_test_record(to_jsonb(pq))
  OR aibj_is_test_record(jsonb_build_object('payload', collaboration_source.payload))
  THEN '隔离测试' ELSE '正式业务' END`

const collaborationFollowerSql = `CASE WHEN collaboration_source.deleted_at IS NULL THEN
  COALESCE(NULLIF(BTRIM(collaboration_source.handler_union_id),''), NULLIF(BTRIM(collaboration_source.payload->>'handlerId'),'')) END`

type SyncStateRow = {
  last_sync_seq: string | number
  last_snapshot_digest: string | null
  first_issued_at: Date | string | null
  first_lead_time_days: number | null
  first_due_date: Date | string | null
  first_date_basis: string | null
}

function formatDateValue(value: Date | string | null | undefined): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).slice(0, 10)
}

export async function loadCollaborationContractData(
  db: Pool | PoolClient,
  contractId: string,
  versioned = false,
) {
  const supplierCode = versioned ? 'COALESCE(c.supplier_code, approved.supplier_code)' : 'c.supplier_code'
  const result = await db.query<ContractSnapshotDbRow>(
    `SELECT ${contractSelect},
            ${supplierCode} AS supplier_code,
            c.deleted_at,
            c.updated_at,
            CASE WHEN (${collaborationScopeSql}) = '隔离测试' THEN '${TEST_RECORD_OWNER_UNION_ID}' END AS test_record_owner_union_id,
            CASE WHEN collaboration_source.deleted_at IS NULL THEN collaboration_source.payload END AS collaboration_production,
            ${collaborationFollowerSql} AS collaboration_follower_identity,
            (pq.production_order_id IS NOT NULL OR collaboration_source.id IS NOT NULL) AS collaboration_has_production,
            buyer.feishu_union_id AS purchaser_union_id,
            buyer.name AS purchaser_name,
            sup.payload #>> '{fields,货期}' AS configured_due_days
       FROM ${contractFromSql}
       ${contractBusinessIdJoinSql}
       ${relatedQuoteBusinessJoinSql}
       ${collaborationProductionJoin}
       ${versioned ? `LEFT JOIN supplier_collaboration_identity_approvals approved
         ON approved.contract_id = c.id AND approved.purchaser_union_id = pq.purchaser_union_id
         AND (pq.supplier_code IS NULL OR pq.supplier_code = approved.supplier_code)
         AND (collaboration_source.supplier_code IS NULL OR collaboration_source.supplier_code = approved.supplier_code)` : ''}
       LEFT JOIN reference_records sup
         ON sup.category = '供应商花名册'
        AND sup.supplier_code = ${supplierCode} AND sup.deleted_at IS NULL
       LEFT JOIN users buyer
         ON buyer.feishu_union_id = NULLIF(BTRIM(COALESCE(sup.payload #>> '{fields,采购员,0}', sup.payload #>> '{fields,采购员}', '')), '')
        AND buyer.is_active
        ${versioned ? 'AND buyer.feishu_union_id = pq.purchaser_union_id' : ''}
      WHERE c.id = $1
      LIMIT 1`,
    [contractId],
  )
  const row = result.rows[0] as (ContractSnapshotDbRow & { configured_due_days?: string | null }) | undefined
  if (!row) return null

  const relatedId = laborRelatedQuoteId(payloadFields(row.fields)) || row.production_order_quote_record_id
  const followerMode = row.skip_labor_confirmation === true ? 'purchase' : 'supplier-contract'
  const [relatedMap, notesMap, followerNames, syncResult] = await Promise.all([
    loadRelatedQuotes(db as Pool, relatedId ? [relatedId] : []),
    loadContractExportSupplierNotes(db as Pool, [row]),
    loadContractExportFollowerNames(db as Pool, [row], followerMode),
    db.query<SyncStateRow>('SELECT * FROM supplier_contract_sync_state WHERE contract_id = $1', [contractId]),
  ])
  const related = relatedId ? relatedMap.get(relatedId) ?? null : null
  const notes = notesMap.get(row.id)
  const syncState = syncResult.rows[0] ?? null
  const configuredDaysRaw = row.configured_due_days ? Number(String(row.configured_due_days).replace(/[^\d]/g, '')) : undefined
  const configuredDueDays = configuredDaysRaw && Number.isInteger(configuredDaysRaw) ? configuredDaysRaw : undefined

  return {
    row,
    related,
    notes,
    followerNames,
    syncState,
    configuredDueDays,
  }
}

export async function enqueueSupplierCollaborationEvent(
  client: PoolClient,
  input: {
    contractId: string
    env: '开发' | '测试' | '正式'
    eventType: CollaborationEventPayload['事件类型']
    config?: AppConfig
    exportBatchId?: string
    purchaseBatchNo?: string | null
    issuedAt?: Date
    force?: boolean
    warnings?: string[]
    actorId?: string
    imageApprovals?: CollaborationImageApproval[]
    forcePendingImages?: boolean
    forceNoImages?: boolean
  },
) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`collab:${input.contractId}`])
  const versioned = input.config?.SUPPLIER_COLLABORATION_SNAPSHOT_V2 === 'true'
  const loaded = await loadCollaborationContractData(client, input.contractId, versioned)
  if (!loaded) return null

  const { row, related, notes, followerNames, syncState, configuredDueDays } = loaded
  const effectiveSupplier = (payloadFieldText(payloadFields(row.fields).修改供应商) || row.supplier_name || '').trim()
  const now = input.issuedAt ?? new Date()
  const isNormal = row.skip_labor_confirmation !== true
  const preserveHistoricalDates = versioned && (Boolean(syncState) || input.eventType !== '首次下发')
  const firstIssuedAt = syncState?.first_issued_at ? new Date(syncState.first_issued_at) : preserveHistoricalDates ? null : now
  const firstLeadDays = syncState?.first_lead_time_days ?? (isNormal && !preserveHistoricalDates ? supplierDueDays(effectiveSupplier, configuredDueDays) : null)
  const firstDueDate = formatDateValue(syncState?.first_due_date)
    ?? (isNormal && !preserveHistoricalDates && firstIssuedAt && firstLeadDays != null ? supplierDueDate(firstIssuedAt, effectiveSupplier, firstLeadDays) : null)
  const firstDateBasis = syncState?.first_date_basis
    ?? (preserveHistoricalDates ? '历史首次下发资料缺少可核对依据，保留未知' : isNormal ? '首次成功下发北京自然日加供应商货期' : '跳过工费确认模板交货时间留空')

  const attachmentRefs = collectCollaborationAttachmentRefs(row, related, notes?.images ?? [])
  const scope: CollaborationEventPayload['数据范围'] = row.test_record_owner_union_id ? '隔离测试' : '正式业务'
  if (input.config?.SUPPLIER_COLLABORATION_DATA_SCOPE && input.config.SUPPLIER_COLLABORATION_DATA_SCOPE !== scope) return null
  if (versioned && (!row.supplier_code || !row.purchaser_union_id || !row.purchaser_name)) {
    if (input.actorId) throw new Error('collaboration_supplier_identity_unavailable')
    return null
  }
  const previous = versioned && syncState?.last_sync_seq
    ? (await client.query<{ snapshot: CollaborationEventPayload['合同快照'] }>(
      `SELECT payload->'合同快照' AS snapshot FROM supplier_collaboration_outbox WHERE contract_id=$1 AND sync_seq=$2`,
      [row.id, syncState.last_sync_seq],
    )).rows[0]?.snapshot
    : undefined
  const latestIssuedExport = await client.query<{ purchase_batch_no: string | null }>(
    `SELECT e.purchase_batch_no
       FROM contract_export_items i
       JOIN contract_export_records e ON e.id = i.export_id
      WHERE i.contract_id = $1 AND i.next_status = '已下发'
      ORDER BY e.exported_at DESC, e.created_at DESC, e.id DESC, i.id DESC
      LIMIT 1`,
    [row.id],
  )
  const purchaseBatchNo = input.purchaseBatchNo !== undefined
    ? input.purchaseBatchNo
    : latestIssuedExport.rows.length ? latestIssuedExport.rows[0]!.purchase_batch_no : previous?.采购批次号 ?? null
  const imageData = input.forceNoImages
    ? {
      attachments: [] as CollaborationAttachment[],
      imageColumns: { 产品图: '不提供', 最终确认图片: '不提供' } as CollaborationImageColumns,
      attachmentsComplete: true,
    }
    : versioned && input.config
    ? await versionCollaborationImages(client, input.config, {
      contractId: row.id, supplierCode: row.supplier_code, scope, production: row.collaboration_production, contract: row,
      previous: previous?.图片栏状态, approvals: input.imageApprovals, actorId: input.actorId,
      forcePending: input.forcePendingImages,
      otherRefs: attachmentRefs.filter(item => item.category === '供应商备注' || item.category === '包装' || item.category === 'LOGO'),
    })
    : await resolveCollaborationAttachments(client, input.config, row.id, attachmentRefs)

  const snapshot = buildCollaborationContractSnapshot({
    row,
    related,
    supplierNotes: notes?.text ?? '',
    supplierNoteImages: notes?.images ?? [],
    followerNames,
    configuredDueDays,
    firstIssuedAt,
    firstDueDate,
    firstLeadTimeDays: firstLeadDays,
    firstDateBasis,
    preserveHistoricalDates,
    exportBatchId: input.exportBatchId ?? '',
    purchaseBatchNo,
    ...imageData,
    previousOrderType: previous?.订单类型,
    warnings: input.warnings,
  })
  const digest = collaborationDigest(snapshot)
  if (!input.force && syncState?.last_snapshot_digest === digest) {
    return { skipped: true as const, syncSeq: Number(syncState.last_sync_seq), digest }
  }

  const nextSeq = Number(syncState?.last_sync_seq ?? 0) + 1
  const eventId = `aibj-${input.contractId}-${nextSeq}-${crypto.randomUUID().slice(0, 8)}`
  const dataScope = scope
  const payload: CollaborationEventPayload = {
    协议版本: 1,
    事件编号: eventId,
    事件类型: input.eventType,
    来源系统: 'AIBJ',
    运行环境: input.env,
    数据范围: dataScope,
    合同永久编号: row.id,
    同步序号: nextSeq,
    事件发生时间: now.toISOString(),
    内容摘要: digest,
    合同快照: snapshot,
  }

  await client.query(
    `INSERT INTO supplier_contract_sync_state (
       contract_id, last_sync_seq, last_snapshot_digest,
       first_issued_at, first_lead_time_days, first_due_date, first_date_basis, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (contract_id) DO UPDATE SET
       last_sync_seq = EXCLUDED.last_sync_seq,
       last_snapshot_digest = EXCLUDED.last_snapshot_digest,
       first_issued_at = COALESCE(supplier_contract_sync_state.first_issued_at, EXCLUDED.first_issued_at),
       first_lead_time_days = COALESCE(supplier_contract_sync_state.first_lead_time_days, EXCLUDED.first_lead_time_days),
       first_due_date = COALESCE(supplier_contract_sync_state.first_due_date, EXCLUDED.first_due_date),
       first_date_basis = COALESCE(supplier_contract_sync_state.first_date_basis, EXCLUDED.first_date_basis),
       updated_at = now()`,
    [row.id, nextSeq, digest, firstIssuedAt, firstLeadDays, firstDueDate, firstDateBasis],
  )

  await client.query(
    `INSERT INTO supplier_collaboration_outbox (
       id, event_id, contract_id, sync_seq, event_type, data_scope, snapshot_digest, payload
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [crypto.randomUUID(), eventId, row.id, nextSeq, input.eventType, dataScope, digest, JSON.stringify(payload)],
  )

  return { skipped: false as const, eventId, syncSeq: nextSeq, digest, payload }
}

export async function enqueueCollaborationFollowerUpdates(pool: Pool, config: CollaborationConfig) {
  if (!config.targetBaseUrl || !config.dataScope) return
  const matching = `SELECT c.id, last_event.payload, candidate.identity
    FROM supplier_contract_sync_state state
    JOIN supplier_collaboration_outbox last_event ON last_event.contract_id=state.contract_id AND last_event.sync_seq=state.last_sync_seq
    JOIN supplier_contracts c ON c.id=state.contract_id
    JOIN production_quotes pq ON pq.id=c.production_quote_id
    ${collaborationProductionJoin}
    CROSS JOIN LATERAL (SELECT substring((${collaborationFollowerSql}) FROM '^on_[A-Za-z0-9_-]{1,197}$') AS identity) candidate
    WHERE last_event.data_scope=$1 AND last_event.payload->>'运行环境'=$2
      AND last_event.status='sent' AND (${collaborationScopeSql})=$1
      AND (pq.production_order_id IS NOT NULL OR collaboration_source.id IS NOT NULL)
      AND (last_event.payload #>> '{合同快照,跟单员飞书统一身份}') IS DISTINCT FROM candidate.identity`
  const scope = [config.dataScope,config.env]
  const pending = await pool.query<{id:string}>(`${matching} ORDER BY c.id LIMIT 50`,scope)
  for (const {id} of pending.rows) {
    await withTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`collab:${id}`])
      const {rows:[current]} = await client.query<{payload:CollaborationEventPayload;identity:string|null}>(`${matching} AND c.id=$3`,[...scope,id])
      if (current) {
        const snapshot = {...current.payload.合同快照,跟单员飞书统一身份:current.identity}
        const next = current.payload.同步序号 + 1
        const eventId = `aibj-${id}-${next}-${crypto.randomUUID().slice(0, 8)}`
        const digest = collaborationDigest(snapshot)
        const payload: CollaborationEventPayload = {...current.payload,事件编号:eventId,事件类型:'负责关系变化',
          事件发生时间:new Date().toISOString(),同步序号:next,内容摘要:digest,合同快照:snapshot}
        await client.query('UPDATE supplier_contract_sync_state SET last_sync_seq=$2,last_snapshot_digest=$3,updated_at=now() WHERE contract_id=$1',[id,next,digest])
        await client.query(`INSERT INTO supplier_collaboration_outbox(id,event_id,contract_id,sync_seq,event_type,data_scope,snapshot_digest,payload)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,[crypto.randomUUID(),eventId,id,next,payload.事件类型,config.dataScope,digest,JSON.stringify(payload)])
      }
    })
  }
}

export async function enqueueContractCollaborationIfEnabled(
  client: PoolClient,
  config: AppConfig,
  input: {
    contractId: string
    eventType: CollaborationEventPayload['事件类型']
    exportBatchId?: string
    purchaseBatchNo?: string | null
    issuedAt?: Date
    actorId?: string
    imageApprovals?: CollaborationImageApproval[]
    forcePendingImages?: boolean
    forceNoImages?: boolean
  },
) {
  if (!config.SUPPLIER_COLLABORATION_ENV) return null
  return enqueueSupplierCollaborationEvent(client, {
    contractId: input.contractId,
    env: config.SUPPLIER_COLLABORATION_ENV,
    eventType: input.eventType,
    config,
    exportBatchId: input.exportBatchId,
    purchaseBatchNo: input.purchaseBatchNo,
    issuedAt: input.issuedAt,
    actorId: input.actorId,
    imageApprovals: input.imageApprovals,
    forcePendingImages: input.forcePendingImages,
    forceNoImages: input.forceNoImages,
  })
}

export async function enqueueIssuedContractsForQuoteIfEnabled(
  client: PoolClient,
  config: Partial<AppConfig> | undefined,
  productionQuoteId: string,
  eventType: CollaborationEventPayload['事件类型'],
) {
  if (!config?.SUPPLIER_COLLABORATION_ENV) return
  const issued = await client.query<{ contract_id: string }>(
    `SELECT c.id AS contract_id
       FROM supplier_contracts c
       JOIN supplier_contract_sync_state s ON s.contract_id = c.id
      WHERE c.production_quote_id = $1`,
    [productionQuoteId],
  )
  for (const item of issued.rows) {
    await enqueueSupplierCollaborationEvent(client, {
      contractId: item.contract_id,
      env: config.SUPPLIER_COLLABORATION_ENV,
      eventType,
      config: config as AppConfig,
    })
  }
}

export async function enqueueIssuedContractsForSupplierIfEnabled(
  client: PoolClient,
  config: AppConfig | undefined,
  supplierCode: string,
  eventType: CollaborationEventPayload['事件类型'] = '负责关系变化',
) {
  if (!config?.SUPPLIER_COLLABORATION_ENV || !supplierCode.trim()) return
  const issued = await client.query<{ contract_id: string }>(
    `SELECT c.id AS contract_id
       FROM supplier_contracts c
       JOIN supplier_contract_sync_state s ON s.contract_id = c.id
      WHERE c.supplier_code = $1`,
    [supplierCode.trim()],
  )
  for (const item of issued.rows) {
    await enqueueSupplierCollaborationEvent(client, {
      contractId: item.contract_id,
      env: config.SUPPLIER_COLLABORATION_ENV,
      eventType,
      config,
    })
  }
}

function collaborationRetryDelaySeconds(attempts: number): number {
  const base = Math.min(3600, Math.pow(2, Math.min(attempts, 8)) * 15)
  const jitter = 0.85 + Math.random() * 0.3
  return Math.max(15, Math.min(3600, Math.round(base * jitter)))
}

async function tryRecoverCollaborationReceipt(
  config: CollaborationConfig,
  fetchImpl: typeof fetch,
  eventId: string,
): Promise<{ 接收凭证: string; 业务处理状态?: string } | null> {
  if (!config.targetBaseUrl) return null
  const path = `/api/integrations/aibj/receipts/${encodeURIComponent(eventId)}`
  const headers = signCollaborationRequest({
    env: config.env,
    method: 'GET',
    path,
    timestamp: String(Math.floor(Date.now() / 1000)),
    eventId,
    body: '',
    keyId: config.keyId,
    secret: config.secret,
  })
  try {
    const response = await fetchImpl(`${config.targetBaseUrl.replace(/\/$/, '')}${path}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(COLLABORATION_RECEIPT_TIMEOUT_MS),
      redirect: 'error',
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    const receipt = (await response.json()) as { 接收凭证?: unknown; 业务处理状态?: unknown } | null
    if (!receipt || typeof receipt.接收凭证 !== 'string' || !receipt.接收凭证.trim()) return null
    return {
      接收凭证: receipt.接收凭证,
      业务处理状态: typeof receipt.业务处理状态 === 'string' ? receipt.业务处理状态 : undefined,
    }
  } catch {
    return null
  }
}

export async function dispatchSupplierCollaborationOutbox(
  pool: Pool,
  config: CollaborationConfig,
  fetchImpl: typeof fetch = fetch,
  limit = 20,
) {
  if (!config.targetBaseUrl) return { processed: 0, sent: 0, failed: 0 }
  const pending = await pool.query<{
    id: string
    event_id: string
    payload: CollaborationEventPayload
    attempts: number
  }>(
    `WITH claimed AS (
       SELECT current_event.id
         FROM supplier_collaboration_outbox current_event
        WHERE current_event.status IN ('pending', 'failed')
          AND current_event.payload->>'运行环境' = $2
          AND ($3::text IS NULL OR current_event.data_scope = $3)
          AND current_event.next_attempt_at <= now()
          AND NOT EXISTS (
            SELECT 1 FROM supplier_collaboration_outbox earlier
             WHERE earlier.contract_id = current_event.contract_id AND earlier.sync_seq < current_event.sync_seq
               AND earlier.payload->>'运行环境' = current_event.payload->>'运行环境'
               AND earlier.data_scope = current_event.data_scope AND earlier.receipt_id IS NULL AND earlier.status <> 'sent'
          )
        ORDER BY current_event.created_at ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED
     )
     UPDATE supplier_collaboration_outbox o
        SET next_attempt_at = now() + interval '60 seconds', updated_at = now()
       FROM claimed
      WHERE o.id = claimed.id
     RETURNING o.id, o.event_id, o.payload, o.attempts`,
    [limit, config.env, config.dataScope ?? null],
  )
  let sent = 0
  let failed = 0
  for (const item of pending.rows) {
    const body = JSON.stringify(item.payload)
    const path = '/api/integrations/aibj/contract-events'
    const headers = signCollaborationRequest({
      env: config.env,
      method: 'POST',
      path,
      timestamp: String(Math.floor(Date.now() / 1000)),
      eventId: item.event_id,
      body,
      keyId: config.keyId,
      secret: config.secret,
    })
    try {
      const response = await fetchImpl(`${config.targetBaseUrl.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(COLLABORATION_PUSH_TIMEOUT_MS),
        redirect: 'error',
      })
      if (response.ok) {
        const receipt = (await response.json()) as { 接收凭证?: unknown; 业务处理状态?: unknown } | null
        if (!receipt || typeof receipt.接收凭证 !== 'string' || !receipt.接收凭证.trim()) {
          throw new Error('collaboration_receipt_missing')
        }
        await pool.query(
          `UPDATE supplier_collaboration_outbox
              SET status = 'sent', receipt_id = $2, business_status = $3, sent_at = now(), updated_at = now(), last_error = NULL
            WHERE id = $1 AND status IN ('pending', 'failed')`,
          [item.id, receipt.接收凭证, typeof receipt.业务处理状态 === 'string' ? receipt.业务处理状态 : null],
        )
        sent += 1
      } else {
        const errText = await response.text()
        const recovered = response.status >= 500
          ? await tryRecoverCollaborationReceipt(config, fetchImpl, item.event_id)
          : null
        if (recovered) {
          await pool.query(
            `UPDATE supplier_collaboration_outbox
                SET status = 'sent', receipt_id = $2, business_status = $3, sent_at = now(), updated_at = now(), last_error = NULL
              WHERE id = $1 AND status IN ('pending', 'failed')`,
            [item.id, recovered.接收凭证, recovered.业务处理状态 ?? null],
          )
          sent += 1
        } else {
          const attempts = item.attempts + 1
          const nextStatus = response.status === 400 || response.status === 401 || response.status === 403 || response.status === 409 ? 'dead' : 'failed'
          await pool.query(
            `UPDATE supplier_collaboration_outbox
                SET status = $2, attempts = $3, last_error = $4,
                    next_attempt_at = now() + make_interval(secs => $5), updated_at = now()
              WHERE id = $1 AND status IN ('pending', 'failed')`,
            [item.id, nextStatus, attempts, `${response.status}:${errText.slice(0, 500)}`, collaborationRetryDelaySeconds(attempts)],
          )
          failed += 1
        }
      }
    } catch (error) {
      const recovered = await tryRecoverCollaborationReceipt(config, fetchImpl, item.event_id)
      if (recovered) {
        await pool.query(
          `UPDATE supplier_collaboration_outbox
              SET status = 'sent', receipt_id = $2, business_status = $3, sent_at = now(), updated_at = now(), last_error = NULL
            WHERE id = $1 AND status IN ('pending', 'failed')`,
          [item.id, recovered.接收凭证, recovered.业务处理状态 ?? null],
        )
        sent += 1
      } else {
        const attempts = item.attempts + 1
        await pool.query(
          `UPDATE supplier_collaboration_outbox
              SET status = 'failed', attempts = $2, last_error = $3,
                  next_attempt_at = now() + make_interval(secs => $4), updated_at = now()
            WHERE id = $1 AND status IN ('pending', 'failed')`,
          [item.id, attempts, error instanceof Error ? error.message.slice(0, 500) : 'network_error', collaborationRetryDelaySeconds(attempts)],
        )
        failed += 1
      }
    }
  }
  return { processed: pending.rows.length, sent, failed }
}
