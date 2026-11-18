import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { insertContractSaveRecord } from '../api/src/contract-save-records.js'
import { insertLaborSaveRecord } from '../api/src/labor-save-records.js'

const mode = process.argv[2]
assert.ok(['--dry-run', '--rehearse', '--apply', '--verify'].includes(mode), '请选择 --dry-run、--rehearse、--apply 或 --verify')
assert.ok(process.env.DATABASE_URL, 'DATABASE_URL is required')

const batchId = 'labor-update-history-repair-20261118-v2'
const targetBusinessIds = ['GF202611090020', 'GF202611090021'] as const
const targetSkus = new Map([
  ['GF202611090020', 'GHN427-14K-15.5'],
  ['GF202611090021', 'GHN427-14K-6.15'],
])
const directory = path.resolve('data/maintenance', batchId)
const beforeFile = path.join(directory, 'before.json')
const rehearsalFile = path.join(directory, 'rehearsal.json')
const commitIntentFile = path.join(directory, 'commit-intent.json')
const appliedFile = path.join(directory, 'applied.json')
const options = {
  connectionString: process.env.DATABASE_URL,
  application_name: `${batchId}-${mode?.slice(2)}`,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 60_000,
}
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const maintenanceScriptSha256 = digest(await readFile(new URL(import.meta.url)))
type JsonObject = Record<string, unknown>

type Target = {
  businessId: string
  laborId: string
  quoteId: string
  orderId: string
  contractId: string
  sku: string
  laborStatus: string | null
  laborVersion: string
  quoteStatus: string | null
  quoteLaborStatus: string | null
  quoteContractStatus: string | null
  laborType: string | null
  workflowStatus: string | null
  laborFeishuRecordId: string | null
  quoteFeishuRecordId: string | null
  orderFeishuRecordId: string | null
  sourceBaseToken: string | null
  sourceTableId: string | null
  activeContractCount: number
  exportItemCount: number
  purchaseCompletedAt: unknown
  contractExportedAt: unknown
  updateLaborAt: string
  updateLaborBeforeContractStatus: string | null
  approvalAfterUpdateCount: number
}

type Backup = {
  batchId: string
  createdAt: string
  maintenanceScriptSha256: string
  targetBusinessIds: string[]
  database: JsonObject
  release: unknown
  targets: Target[]
  related: Record<string, JsonObject[]>
}

function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {}
}

function fieldsOf(payload: unknown): JsonObject {
  return asObject(asObject(payload).fields)
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

async function writeExclusive(filename: string, value: unknown) {
  const handle = await open(filename, 'wx')
  try {
    await handle.writeFile(JSON.stringify(value, null, 2))
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function readRows(client: Client, table: string, where: string, values: unknown[]) {
  assert.match(table, /^[a-z_]+$/)
  return (await client.query<{ row: JsonObject }>(
    `SELECT to_jsonb(r) AS row FROM ${table} r WHERE ${where} ORDER BY to_jsonb(r)::text`,
    values,
  )).rows.map((row) => row.row)
}

async function loadTargets(client: Client): Promise<Target[]> {
  const rows = (await client.query<Target>(
    `SELECT b.business_id AS "businessId",
            l.id AS "laborId",
            l.production_quote_id AS "quoteId",
            pq.production_order_id AS "orderId",
            c.id AS "contractId",
            COALESCE(l.snapshot #>> '{fields,SKU}', pq.payload #>> '{fields,SKU}') AS sku,
            l.status AS "laborStatus",
            l.version::text AS "laborVersion",
            pq.status AS "quoteStatus",
            pq.labor_status AS "quoteLaborStatus",
            pq.contract_status AS "quoteContractStatus",
            pq.labor_type AS "laborType",
            po.workflow_status AS "workflowStatus",
            l.feishu_record_id AS "laborFeishuRecordId",
            pq.feishu_record_id AS "quoteFeishuRecordId",
            po.feishu_record_id AS "orderFeishuRecordId",
            pq.source_base_token AS "sourceBaseToken",
            pq.source_table_id AS "sourceTableId",
            (SELECT COUNT(*)::int
               FROM supplier_contracts active_c
              WHERE active_c.production_quote_id = pq.id
                AND active_c.deleted_at IS NULL) AS "activeContractCount",
            (SELECT COUNT(*)::int
               FROM contract_export_items export_item
              WHERE export_item.production_quote_id = pq.id) AS "exportItemCount",
            po.payload #>> '{fields,采购下单完成的时间}' AS "purchaseCompletedAt",
            pq.payload #>> '{fields,合同导出时间}' AS "contractExportedAt",
            update_audit.created_at::text AS "updateLaborAt",
            update_audit.before_value->>'contractStatus' AS "updateLaborBeforeContractStatus",
            (SELECT COUNT(*)::int
               FROM audit_logs later_approve
              WHERE later_approve.entity_type = 'labor_fee_confirmation'
                AND later_approve.entity_id = l.id
                AND later_approve.action = 'labor.approve'
                AND later_approve.created_at > update_audit.created_at) AS "approvalAfterUpdateCount"
       FROM business_record_ids b
       JOIN labor_fee_confirmations l ON l.id = b.record_id
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       JOIN production_orders po ON po.id = pq.production_order_id
       JOIN LATERAL (
         SELECT a.created_at, a.before_value
           FROM audit_logs a
          WHERE a.entity_type = 'labor_fee_confirmation'
            AND a.entity_id = l.id
            AND a.action = 'labor.update_labor'
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 1
       ) update_audit ON true
       LEFT JOIN LATERAL (
         SELECT active_c.id
           FROM supplier_contracts active_c
          WHERE active_c.production_quote_id = pq.id
            AND active_c.deleted_at IS NULL
          ORDER BY active_c.created_at, active_c.id
          LIMIT 1
       ) c ON true
      WHERE b.module = 'labor'
        AND b.business_id = ANY($1::text[])
        AND l.deleted_at IS NULL
        AND pq.deleted_at IS NULL
        AND po.deleted_at IS NULL
      ORDER BY b.business_id`,
    [targetBusinessIds],
  )).rows

  assert.equal(rows.length, targetBusinessIds.length, '目标工费记录必须各有且仅有一条有效业务记录')
  assert.deepEqual(rows.map((row) => row.businessId).sort(), [...targetBusinessIds].sort())
  for (const row of rows) {
    assert.equal(row.sku, targetSkus.get(row.businessId), `${row.businessId} 的 SKU 与截图范围不一致`)
    assert.ok(row.contractId, `${row.businessId} 缺少当前合同`)
    assert.equal(row.activeContractCount, 1, `${row.businessId} 当前有效合同不是一条`)
    assert.equal(row.sourceBaseToken, 'local', `${row.businessId} 不是本地生产链`)
    assert.equal(row.sourceTableId, 'production_orders', `${row.businessId} 来源表不是生产数据`)
    assert.equal(row.laborFeishuRecordId, null, `${row.businessId} 存在工费外部记录，不允许本地维护`)
    assert.equal(row.quoteFeishuRecordId, null, `${row.businessId} 存在报价外部记录，不允许本地维护`)
    assert.equal(row.orderFeishuRecordId, null, `${row.businessId} 存在生产外部记录，不允许本地维护`)
    assert.equal(row.laborType, '更新工费', `${row.businessId} 不是更新工费链`)
    assert.equal(row.quoteContractStatus, '已下发', `${row.businessId} 当前合同状态已变化，停止维护`)
    assert.equal(row.approvalAfterUpdateCount, 0, `${row.businessId} 更新工费后已经重新审核，不能按未审核修正`)
    assert.equal(row.updateLaborBeforeContractStatus, '已下发', `${row.businessId} 更新工费历史不是已下发合同`)
    assert.ok(row.purchaseCompletedAt != null, `${row.businessId} 已经没有采购下单时间，停止重复修正`)
    assert.ok(row.contractExportedAt != null, `${row.businessId} 已经没有合同导出时间，停止重复修正`)
  }
  return rows
}

async function collectBackup(client: Client, targets: Target[]): Promise<Backup> {
  const laborIds = targets.map((target) => target.laborId)
  const quoteIds = targets.map((target) => target.quoteId)
  const orderIds = targets.map((target) => target.orderId)
  const contractIds = targets.map((target) => target.contractId)
  const entityIds = [...laborIds, ...quoteIds, ...orderIds, ...contractIds]
  const exportIds = (await client.query<{ export_id: string }>(
    'SELECT DISTINCT export_id FROM contract_export_items WHERE contract_id = ANY($1::uuid[])',
    [contractIds],
  )).rows.map((row) => row.export_id)
  const related: Record<string, JsonObject[]> = {}
  related.business_record_ids = await readRows(client, 'business_record_ids', 'record_id = ANY($1::uuid[])', [entityIds])
  related.production_orders = await readRows(client, 'production_orders', 'id = ANY($1::uuid[])', [orderIds])
  related.production_quotes = await readRows(client, 'production_quotes', 'id = ANY($1::uuid[])', [quoteIds])
  related.labor_fee_confirmations = await readRows(client, 'labor_fee_confirmations', 'id = ANY($1::uuid[])', [laborIds])
  related.supplier_contracts = await readRows(client, 'supplier_contracts', 'id = ANY($1::uuid[])', [contractIds])
  related.labor_save_records = await readRows(client, 'labor_save_records', 'labor_fee_confirmation_id = ANY($1::uuid[])', [laborIds])
  related.contract_save_records = await readRows(client, 'contract_save_records', 'supplier_contract_id = ANY($1::uuid[])', [contractIds])
  related.contract_export_items = await readRows(client, 'contract_export_items', 'contract_id = ANY($1::uuid[])', [contractIds])
  related.contract_export_records = await readRows(client, 'contract_export_records', 'id = ANY($1::uuid[])', [exportIds])
  related.audit_logs = await readRows(client, 'audit_logs', 'entity_id = ANY($1::uuid[])', [entityIds])
  related.outbox_messages = await readRows(
    client,
    'outbox_messages',
    `aggregate_id = ANY($1::uuid[]) AND status IN ('pending', 'running', 'retrying')`,
    [entityIds],
  )
  assert.equal(related.outbox_messages.length, 0, '目标记录存在未完成外发任务，停止维护')
  const database = (await client.query(
    `SELECT current_database() AS database,
            inet_server_addr()::text AS address,
            inet_server_port() AS port,
            current_schema() AS schema`,
  )).rows[0] as JsonObject
  let release: unknown = null
  try {
    release = JSON.parse(await readFile(path.resolve('deploy/state.json'), 'utf8'))
  } catch {
    // The release file is evidence only; a missing local file must not block the DB safety checks.
  }
  return {
    batchId,
    createdAt: new Date().toISOString(),
    maintenanceScriptSha256,
    targetBusinessIds: [...targetBusinessIds],
    database,
    release,
    targets: clone(targets),
    related,
  }
}

function rowsById(rows: JsonObject[]) {
  return new Map(rows.map((row) => [String(row.id), row]))
}

function expectedQuotePayload(before: JsonObject) {
  const payload = clone(asObject(before.payload))
  const fields = fieldsOf(payload)
  return {
    ...payload,
    fields: {
      ...fields,
      确认工费状态: '报价处理',
      工费类型: '更新工费',
      合同状态: '已撤回',
      合同导出时间: null,
    },
  }
}

function expectedOrderPayload(before: JsonObject) {
  const payload = clone(asObject(before.payload))
  const fields = fieldsOf(payload)
  return {
    ...payload,
    fields: {
      ...fields,
      采购下单完成的时间: null,
    },
  }
}

async function assertBackupDatabase(client: Client, backup: Backup) {
  const current = (await client.query(
    `SELECT current_database() AS database,
            inet_server_addr()::text AS address,
            inet_server_port() AS port,
            current_schema() AS schema`,
  )).rows[0] as JsonObject
  assert.deepEqual(current, backup.database, '连接数据库与备份不一致')
}

async function assertCurrentBefore(client: Client, backup: Backup) {
  const currentTargets = await loadTargets(client)
  assert.deepEqual(currentTargets, backup.targets, '锁定后目标业务状态已变化，停止写入')
  const currentRelated = await collectBackup(client, currentTargets)
  assert.deepEqual(currentRelated.related, backup.related, '锁定后关联资料已变化，停止写入')
}

async function assertApplied(client: Client, backup: Backup) {
  const currentTargets = await loadTargetsForVerification(client, backup)
  assert.equal(currentTargets.length, targetBusinessIds.length)
  const beforeQuotes = rowsById(backup.related.production_quotes)
  const beforeLabor = rowsById(backup.related.labor_fee_confirmations)
  const beforeContracts = rowsById(backup.related.supplier_contracts)
  const beforeOrders = rowsById(backup.related.production_orders)

  for (const current of currentTargets) {
    const before = backup.targets.find((target) => target.businessId === current.businessId)
    assert.ok(before, `缺少 ${current.businessId} 的备份目标`)
    assert.equal(current.laborStatus, '报价处理')
    assert.equal(current.quoteStatus, '报价处理')
    assert.equal(current.quoteLaborStatus, '报价处理')
    assert.equal(current.quoteContractStatus, '已撤回')
    assert.equal(current.laborType, '更新工费')
    assert.equal(current.workflowStatus, '工费确认中')
    assert.equal(current.purchaseCompletedAt, null)
    assert.equal(current.contractExportedAt, null)
    assert.equal(Number(current.laborVersion), Number(before.laborVersion) + 1)
    assert.equal(current.activeContractCount, 1)
    assert.equal(current.exportItemCount, before.exportItemCount)

    const quote = (await client.query<{ row: JsonObject }>(
      'SELECT to_jsonb(pq) AS row FROM production_quotes pq WHERE pq.id = $1',
      [current.quoteId],
    )).rows[0]?.row
    const labor = (await client.query<{ row: JsonObject }>(
      'SELECT to_jsonb(l) AS row FROM labor_fee_confirmations l WHERE l.id = $1',
      [current.laborId],
    )).rows[0]?.row
    const contract = (await client.query<{ row: JsonObject }>(
      'SELECT to_jsonb(c) AS row FROM supplier_contracts c WHERE c.id = $1',
      [current.contractId],
    )).rows[0]?.row
    const order = (await client.query<{ row: JsonObject }>(
      'SELECT to_jsonb(po) AS row FROM production_orders po WHERE po.id = $1',
      [current.orderId],
    )).rows[0]?.row
    assert.ok(quote && labor && contract && order)

    const expectedQuote = beforeQuotes.get(current.quoteId)
    const expectedLabor = beforeLabor.get(current.laborId)
    const expectedContract = beforeContracts.get(current.contractId)
    const expectedOrder = beforeOrders.get(current.orderId)
    assert.ok(expectedQuote && expectedLabor && expectedContract && expectedOrder)
    assert.equal(quote.status, '报价处理')
    assert.equal(quote.labor_status, '报价处理')
    assert.equal(quote.contract_status, '已撤回')
    assert.equal(quote.labor_type, '更新工费')
    assert.deepEqual(quote.payload, expectedQuotePayload(expectedQuote))
    assert.equal(labor.status, '报价处理')
    assert.equal(Number(labor.version), Number(expectedLabor.version) + 1)
    assert.deepEqual(labor.snapshot, expectedLabor.snapshot)
    assert.equal(contract.status, '已撤回')
    assert.deepEqual(contract.payload, expectedContract.payload)
    assert.equal(order.workflow_status, '工费确认中')
    assert.deepEqual(order.payload, expectedOrderPayload(expectedOrder))
  }

  const batchAudits = (await client.query<{ action: string; entity_type: string; entity_id: string }>(
    `SELECT action, entity_type, entity_id
       FROM audit_logs
      WHERE after_value->>'batchId' = $1
      ORDER BY entity_type, entity_id, action`,
    [batchId],
  )).rows
  assert.equal(batchAudits.length, targetBusinessIds.length * 4, '维护审计数量不正确')
  assert.equal(new Set(batchAudits.map((row) => `${row.entity_type}:${row.entity_id}:${row.action}`)).size, batchAudits.length)

  const saveCounts = await client.query<{ labor: string; contracts: string }>(
    `SELECT
       (SELECT COUNT(*)::text FROM labor_save_records WHERE action = 'labor.history_repair.update_labor' AND labor_fee_confirmation_id = ANY($1::uuid[])) AS labor,
       (SELECT COUNT(*)::text FROM contract_save_records WHERE action = 'contract.history_repair.update_labor' AND supplier_contract_id = ANY($2::uuid[])) AS contracts`,
    [backup.targets.map((target) => target.laborId), backup.targets.map((target) => target.contractId)],
  )
  assert.equal(Number(saveCounts.rows[0]?.labor), targetBusinessIds.length)
  assert.equal(Number(saveCounts.rows[0]?.contracts), targetBusinessIds.length)

  const exports = await readRows(client, 'contract_export_items', 'contract_id = ANY($1::uuid[])', [backup.targets.map((target) => target.contractId)])
  assert.deepEqual(exports, backup.related.contract_export_items, '合同导出归档被修改')
  const exportFiles = await readRows(client, 'contract_export_records', 'id = ANY($1::uuid[])',
    [backup.related.contract_export_records.map((row) => String(row.id))])
  assert.deepEqual(exportFiles, backup.related.contract_export_records, '合同导出文件归档被修改')
}

async function loadTargetsForVerification(client: Client, backup: Backup) {
  const rows = (await client.query<Target>(
    `SELECT b.business_id AS "businessId",
            l.id AS "laborId",
            l.production_quote_id AS "quoteId",
            pq.production_order_id AS "orderId",
            c.id AS "contractId",
            COALESCE(l.snapshot #>> '{fields,SKU}', pq.payload #>> '{fields,SKU}') AS sku,
            l.status AS "laborStatus",
            l.version::text AS "laborVersion",
            pq.status AS "quoteStatus",
            pq.labor_status AS "quoteLaborStatus",
            pq.contract_status AS "quoteContractStatus",
            pq.labor_type AS "laborType",
            po.workflow_status AS "workflowStatus",
            l.feishu_record_id AS "laborFeishuRecordId",
            pq.feishu_record_id AS "quoteFeishuRecordId",
            po.feishu_record_id AS "orderFeishuRecordId",
            pq.source_base_token AS "sourceBaseToken",
            pq.source_table_id AS "sourceTableId",
            (SELECT COUNT(*)::int FROM supplier_contracts active_c
              WHERE active_c.production_quote_id = pq.id AND active_c.deleted_at IS NULL) AS "activeContractCount",
            (SELECT COUNT(*)::int FROM contract_export_items export_item
              WHERE export_item.production_quote_id = pq.id) AS "exportItemCount",
            po.payload #>> '{fields,采购下单完成的时间}' AS "purchaseCompletedAt",
            pq.payload #>> '{fields,合同导出时间}' AS "contractExportedAt",
            '' AS "updateLaborAt",
            NULL::text AS "updateLaborBeforeContractStatus",
            0::int AS "approvalAfterUpdateCount"
       FROM business_record_ids b
       JOIN labor_fee_confirmations l ON l.id = b.record_id
       JOIN production_quotes pq ON pq.id = l.production_quote_id
       JOIN production_orders po ON po.id = pq.production_order_id
       LEFT JOIN LATERAL (
         SELECT active_c.id
           FROM supplier_contracts active_c
          WHERE active_c.production_quote_id = pq.id AND active_c.deleted_at IS NULL
          ORDER BY active_c.created_at, active_c.id
          LIMIT 1
       ) c ON true
      WHERE b.module = 'labor'
        AND b.business_id = ANY($1::text[])
        AND l.deleted_at IS NULL
        AND pq.deleted_at IS NULL
        AND po.deleted_at IS NULL
      ORDER BY b.business_id`,
    [backup.targetBusinessIds],
  )).rows
  assert.deepEqual(rows.map((row) => row.businessId), [...backup.targetBusinessIds].sort(), '修正后目标业务范围变化')
  return rows
}

async function assertRolledBack(client: Client, backup: Backup) {
  const currentTargets = await loadTargets(client)
  assert.deepEqual(currentTargets, backup.targets, '演练回滚后目标状态变化')
  const currentRelated = await collectBackup(client, currentTargets)
  assert.deepEqual(currentRelated.related, backup.related, '演练回滚后关联资料变化')
  const batchAuditCount = await client.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM audit_logs WHERE after_value->>'batchId' = $1`,
    [batchId],
  )
  assert.equal(batchAuditCount.rows[0]?.count, '0', '演练回滚后仍有维护审计')
}

async function assertNoBatchIntent() {
  assert.ok(!await fileExists(commitIntentFile), '存在提交意图文件，先执行 --verify，禁止自动重放')
}

async function fileExists(filename: string) {
  try {
    await readFile(filename)
    return true
  } catch {
    return false
  }
}

async function repair(client: Client, backup: Backup) {
  const current = await loadTargetsForVerification(client, backup)
  const beforeQuotes = rowsById(backup.related.production_quotes)
  const beforeLabor = rowsById(backup.related.labor_fee_confirmations)
  const beforeContracts = rowsById(backup.related.supplier_contracts)
  const beforeOrders = rowsById(backup.related.production_orders)
  for (const target of current) {
    const beforeQuote = beforeQuotes.get(target.quoteId)
    const beforeLaborRow = beforeLabor.get(target.laborId)
    const beforeContract = beforeContracts.get(target.contractId)
    const beforeOrder = beforeOrders.get(target.orderId)
    assert.ok(beforeQuote && beforeLaborRow && beforeContract && beforeOrder)
    const nextQuotePayload = expectedQuotePayload(beforeQuote)
    const nextOrderPayload = expectedOrderPayload(beforeOrder)
    const nextLaborVersion = Number(beforeLaborRow.version) + 1

    await client.query(
      `UPDATE production_quotes
          SET status = '报价处理',
              labor_status = '报价处理',
              labor_type = '更新工费',
              contract_status = '已撤回',
              payload = $2::jsonb
        WHERE id = $1`,
      [target.quoteId, JSON.stringify(nextQuotePayload)],
    )
    await client.query(
      `UPDATE labor_fee_confirmations
          SET status = '报价处理',
              version = version + 1
        WHERE id = $1`,
      [target.laborId],
    )
    await client.query(
      `UPDATE supplier_contracts
          SET status = '已撤回'
        WHERE id = $1`,
      [target.contractId],
    )
    await client.query(
      `UPDATE production_orders
          SET workflow_status = '工费确认中',
              payload = $2::jsonb
        WHERE id = $1`,
      [target.orderId, JSON.stringify(nextOrderPayload)],
    )

    const reason = '按用户确认的更新工费业务链修正历史状态：重新审核通过前为撤回工费审核，生产流程回到工费确认中；保留合同导出归档和全部历史操作'
    const auditValues = [
      {
        action: 'labor.history_repair.update_labor',
        entityType: 'labor_fee_confirmation',
        entityId: target.laborId,
        before: { status: beforeLaborRow.status, version: beforeLaborRow.version, contractStatus: target.quoteContractStatus, laborType: target.laborType },
        after: { status: '报价处理', version: nextLaborVersion, contractStatus: '已撤回', laborType: '更新工费', batchId, reason },
      },
      {
        action: 'production_quote.history_repair.update_labor',
        entityType: 'production_quote',
        entityId: target.quoteId,
        before: { status: beforeQuote.status, laborStatus: beforeQuote.labor_status, contractStatus: beforeQuote.contract_status, payload: beforeQuote.payload },
        after: { status: '报价处理', laborStatus: '报价处理', contractStatus: '已撤回', payload: nextQuotePayload, batchId, reason },
      },
      {
        action: 'supplier_contract.history_repair.update_labor',
        entityType: 'supplier_contract',
        entityId: target.contractId,
        before: { status: beforeContract.status, payload: beforeContract.payload },
        after: { status: '已撤回', payload: beforeContract.payload, batchId, reason },
      },
      {
        action: 'production_order.history_repair.update_labor',
        entityType: 'production_order',
        entityId: target.orderId,
        before: { workflowStatus: beforeOrder.workflow_status, payload: beforeOrder.payload },
        after: { workflowStatus: '工费确认中', payload: nextOrderPayload, batchId, reason },
      },
    ]
    for (const audit of auditValues) {
      await client.query(
        `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, before_value, after_value, source)
         VALUES ($1, NULL, $2, $3, $4, $5::jsonb, $6::jsonb, 'maintenance')`,
        [randomUUID(), audit.action, audit.entityType, audit.entityId, audit.before, audit.after],
      )
    }
    await insertLaborSaveRecord(client, {
      laborId: target.laborId,
      actorId: null,
      action: 'labor.history_repair.update_labor',
      beforeValue: { status: beforeLaborRow.status, version: beforeLaborRow.version, fields: fieldsOf(beforeQuote.payload) },
      afterValue: { status: '报价处理', version: nextLaborVersion, fields: fieldsOf(nextQuotePayload), batchId, reason },
    })
    await insertContractSaveRecord(client, {
      contractId: target.contractId,
      actorId: null,
      action: 'contract.history_repair.update_labor',
      beforeValue: { status: beforeContract.status, payload: beforeContract.payload },
      afterValue: { status: '已撤回', payload: beforeContract.payload, batchId, reason },
    })
  }
}

async function independentVerify(backup: Backup, applied: boolean) {
  const client = new Client({ ...options, application_name: `${batchId}-independent-${applied ? 'applied' : 'rollback'}` })
  try {
    await client.connect()
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await assertBackupDatabase(client, backup)
    if (applied) await assertApplied(client, backup)
    else await assertRolledBack(client, backup)
    await client.query('ROLLBACK')
  } finally {
    await client.end()
  }
}

const client = new Client(options)
let committing = false
let committed = false
try {
  await mkdir(directory, { recursive: true })
  await client.connect()

  if (mode === '--dry-run') {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const targets = await loadTargets(client)
    const backup = await collectBackup(client, targets)
    await client.query('ROLLBACK')
    if (await fileExists(beforeFile)) {
      const previous = JSON.parse((await readFile(beforeFile)).toString('utf8')) as Backup
      assert.equal(previous.maintenanceScriptSha256, maintenanceScriptSha256, '维护程序已变化，请建立新批次')
      assert.deepEqual(previous, backup, '资料已变化，不能复用旧备份')
    } else {
      await writeExclusive(beforeFile, backup)
    }
    console.log(JSON.stringify({
      mode,
      targets: targets.map((target) => ({ businessId: target.businessId, sku: target.sku, laborStatus: target.laborStatus, contractStatus: target.quoteContractStatus, workflowStatus: target.workflowStatus })),
      intended: { laborStatus: '报价处理', contractStatus: '已撤回', workflowStatus: '工费确认中', clearContractExportedAt: true, clearPurchaseCompletedAt: true },
      backup: beforeFile,
      writes: 0,
    }))
  } else {
    assert.ok(await fileExists(beforeFile), '请先执行 --dry-run 建立完整备份')
    const backup = JSON.parse((await readFile(beforeFile)).toString('utf8')) as Backup
    assert.equal(backup.batchId, batchId)
    assert.equal(backup.maintenanceScriptSha256, maintenanceScriptSha256, '维护程序已变化，禁止复用旧备份')
    await assertBackupDatabase(client, backup)

    if (mode === '--verify') {
      await independentVerify(backup, true)
      console.log(JSON.stringify({ mode, verified: true, independent: true, backup: beforeFile, applied: appliedFile }))
    } else {
      await assertNoBatchIntent()
      if (mode === '--apply') {
        assert.ok(await fileExists(rehearsalFile), '正式写入前必须先完成真实回滚演练')
        const rehearsal = JSON.parse((await readFile(rehearsalFile)).toString('utf8')) as { backupSha256: string; maintenanceScriptSha256: string; rolledBack: boolean; independentVerified: boolean }
        assert.equal(rehearsal.backupSha256, digest(await readFile(beforeFile)))
        assert.equal(rehearsal.maintenanceScriptSha256, maintenanceScriptSha256)
        assert.equal(rehearsal.rolledBack, true)
        assert.equal(rehearsal.independentVerified, true)
      }
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE')
      await client.query("SET LOCAL lock_timeout = '5s'")
      await client.query("SET LOCAL statement_timeout = '60s'")
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [batchId])
      await client.query('SELECT id FROM production_orders WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [backup.targets.map((target) => target.orderId)])
      await client.query('SELECT id FROM production_quotes WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [backup.targets.map((target) => target.quoteId)])
      await client.query('SELECT id FROM labor_fee_confirmations WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [backup.targets.map((target) => target.laborId)])
      await client.query('SELECT id FROM supplier_contracts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [backup.targets.map((target) => target.contractId)])
      await assertCurrentBefore(client, backup)
      await repair(client, backup)
      await assertApplied(client, backup)
      const backupSha256 = digest(await readFile(beforeFile))
      if (mode === '--rehearse') {
        await client.query('ROLLBACK')
        await independentVerify(backup, false)
        await writeExclusive(rehearsalFile, {
          at: new Date().toISOString(),
          backupSha256,
          maintenanceScriptSha256,
          rolledBack: true,
          independentVerified: true,
          targets: backup.targetBusinessIds,
        })
        console.log(JSON.stringify({ mode, verified: true, rolledBack: true, independent: true, backup: beforeFile, rehearsal: rehearsalFile }))
      } else {
        await writeExclusive(commitIntentFile, {
          at: new Date().toISOString(),
          backupSha256,
          maintenanceScriptSha256,
          targets: backup.targetBusinessIds,
        })
        committing = true
        await client.query('COMMIT')
        committed = true
        await independentVerify(backup, true)
        await writeExclusive(appliedFile, {
          at: new Date().toISOString(),
          backupSha256,
          maintenanceScriptSha256,
          committed: true,
          independentlyVerified: true,
          targets: backup.targetBusinessIds,
        })
        console.log(JSON.stringify({ mode, verified: true, committed: true, independent: true, backup: beforeFile, applied: appliedFile }))
      }
    }
  }
} catch (error) {
  if (!committing) await client.query('ROLLBACK').catch(() => undefined)
  const unresolvedCommit = committing || await fileExists(commitIntentFile)
  console.error(JSON.stringify({
    mode,
    committed,
    commitOutcome: committed ? '已提交，请保留现场核对' : unresolvedCommit ? '提交结果待核对，禁止自动重放' : '未提交',
    error: error instanceof Error ? error.message : String(error),
  }))
  process.exitCode = 1
} finally {
  await client.end()
}
