import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'

const mode = process.argv[2]
assert.ok(['--dry-run', '--rehearse', '--apply', '--verify'].includes(mode), '请选择 --dry-run、--rehearse、--apply 或 --verify')
assert.ok(process.env.DATABASE_URL, 'DATABASE_URL is required')

const batchId = 'local-labor-merge-20261113'
const targetBusinessIds = ['SC202611060031', 'SC202611060032']
const directory = path.resolve('data/maintenance/local-labor-merge-20261113-v1')
const beforeFile = path.join(directory, 'before.json')
const manifestFile = path.join(directory, 'manifest.json')
const appliedFile = path.join(directory, 'applied.json')
const options = {
  connectionString: process.env.DATABASE_URL,
  application_name: `${batchId}-${mode?.slice(2)}`,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 60_000,
}
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const same = (left: unknown, right: unknown, message: string) => assert.deepEqual(left, right, message)
const maintenanceScriptSha256 = digest(await readFile(new URL(import.meta.url)))

type JsonRow = Record<string, unknown>
type Chain = {
  id: string
  created_at: string
  contract_status: string | null
  labor_status: string | null
  payload: unknown
  labor: JsonRow | null
  contract: JsonRow | null
  active_labor_count: number
  active_contract_count: number
}
type TargetOrder = {
  id: string
  business_id: string
  order_type: string | null
  workflow_status: string | null
  feishu_record_id: string | null
  chains: Chain[]
}
type Backup = {
  batchId: string
  createdAt: string
  maintenanceScriptSha256: string
  targetBusinessIds: string[]
  database: JsonRow
  release: unknown
  plans: TargetOrder[]
  related: Record<string, JsonRow[]>
}

async function saveExclusive(filename: string, value: unknown) {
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
  return (await client.query<{ original: JsonRow }>(
    `SELECT to_jsonb(r) AS original FROM ${table} r WHERE ${where} ORDER BY to_jsonb(r)::text`,
    values,
  )).rows.map((row) => row.original)
}

async function loadPlans(client: Client): Promise<TargetOrder[]> {
  const orders = (await client.query<{
    id: string
    business_id: string
    order_type: string | null
    workflow_status: string | null
    feishu_record_id: string | null
  }>(
    `SELECT po.id, bri.business_id, po.order_type, po.workflow_status, po.feishu_record_id
       FROM business_record_ids bri
       JOIN production_orders po ON po.id = bri.record_id
      WHERE bri.module = 'production'
        AND bri.business_id = ANY($1::text[])
        AND po.deleted_at IS NULL
      ORDER BY bri.business_id, po.id`,
    [targetBusinessIds],
  )).rows
  assert.equal(orders.length, targetBusinessIds.length, '目标生产单必须各有且仅有一条有效本地业务编号')
  assert.deepEqual(orders.map((row) => row.business_id).sort(), [...targetBusinessIds].sort())

  const plans: TargetOrder[] = []
  for (const order of orders) {
    const chains = (await client.query<Chain>(
      `SELECT pq.id, pq.created_at::text, pq.contract_status, pq.labor_status, pq.payload,
              COALESCE((
                SELECT COUNT(*)::int
                  FROM labor_fee_confirmations l
                 WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL
              ), 0) AS active_labor_count,
              COALESCE((
                SELECT COUNT(*)::int
                  FROM supplier_contracts c
                 WHERE c.production_quote_id = pq.id AND c.deleted_at IS NULL
              ), 0) AS active_contract_count,
              (
                SELECT to_jsonb(l)
                  FROM labor_fee_confirmations l
                 WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL
                 ORDER BY l.created_at ASC, l.id ASC
                 LIMIT 1
              ) AS labor,
              (
                SELECT to_jsonb(c)
                  FROM supplier_contracts c
                 WHERE c.production_quote_id = pq.id AND c.deleted_at IS NULL
                 ORDER BY c.created_at ASC, c.id ASC
                 LIMIT 1
              ) AS contract
         FROM production_quotes pq
        WHERE pq.production_order_id = $1
          AND pq.deleted_at IS NULL
          AND pq.source_base_token = 'local'
          AND pq.source_table_id = 'production_orders'
          AND pq.feishu_record_id IS NULL
        ORDER BY pq.created_at ASC, pq.id ASC`,
      [order.id],
    )).rows
    for (const chain of chains) {
      assert.ok(chain.active_labor_count <= 1, `${order.business_id} 的一条工费报价存在多条有效工费确认记录`)
      assert.ok(chain.active_contract_count <= 1, `${order.business_id} 的一条工费报价存在多条有效合同记录`)
    }
    plans.push({ ...order, chains })
  }
  return plans
}

async function collectBackup(client: Client, plans: TargetOrder[]): Promise<Backup> {
  const orderIds = plans.map((plan) => plan.id)
  const quoteIds = (await client.query<{ id: string }>(
    'SELECT id FROM production_quotes WHERE production_order_id = ANY($1::uuid[]) ORDER BY id',
    [orderIds],
  )).rows.map((row) => row.id)
  const laborIds = (await client.query<{ id: string }>(
    'SELECT id FROM labor_fee_confirmations WHERE production_quote_id = ANY($1::uuid[]) ORDER BY id',
    [quoteIds],
  )).rows.map((row) => row.id)
  const contractIds = (await client.query<{ id: string }>(
    'SELECT id FROM supplier_contracts WHERE production_quote_id = ANY($1::uuid[]) ORDER BY id',
    [quoteIds],
  )).rows.map((row) => row.id)
  const commentIds = (await client.query<{ id: string }>(
    'SELECT id FROM production_order_comments WHERE production_order_id = ANY($1::uuid[]) ORDER BY id',
    [orderIds],
  )).rows.map((row) => row.id)
  const laborCommentIds = (await client.query<{ id: string }>(
    'SELECT id FROM labor_comments WHERE labor_fee_confirmation_id = ANY($1::uuid[]) ORDER BY id',
    [laborIds],
  )).rows.map((row) => row.id)
  const exportIds = (await client.query<{ export_id: string }>(
    'SELECT DISTINCT export_id FROM contract_export_items WHERE contract_id = ANY($1::uuid[])',
    [contractIds],
  )).rows.map((row) => row.export_id)
  const entityIds = [...new Set([...orderIds, ...quoteIds, ...laborIds, ...contractIds])]
  const related: Record<string, JsonRow[]> = {}
  related.production_orders = await readRows(client, 'production_orders', 'id = ANY($1::uuid[])', [orderIds])
  related.production_quotes = await readRows(client, 'production_quotes', 'production_order_id = ANY($1::uuid[])', [orderIds])
  related.labor_fee_confirmations = await readRows(client, 'labor_fee_confirmations', 'production_quote_id = ANY($1::uuid[])', [quoteIds])
  related.labor_detail_sets = await readRows(client, 'labor_detail_sets', 'labor_fee_confirmation_id = ANY($1::uuid[])', [laborIds])
  related.labor_save_records = await readRows(client, 'labor_save_records', 'labor_fee_confirmation_id = ANY($1::uuid[])', [laborIds])
  related.labor_comments = await readRows(client, 'labor_comments', 'labor_fee_confirmation_id = ANY($1::uuid[])', [laborIds])
  related.labor_comment_attachments = await readRows(client, 'labor_comment_attachments', 'comment_id = ANY($1::uuid[])', [laborCommentIds])
  related.labor_comment_mentions = await readRows(client, 'labor_comment_mentions', 'comment_id = ANY($1::uuid[])', [laborCommentIds])
  related.supplier_contracts = await readRows(client, 'supplier_contracts', 'production_quote_id = ANY($1::uuid[])', [quoteIds])
  related.contract_save_records = await readRows(client, 'contract_save_records', 'supplier_contract_id = ANY($1::uuid[])', [contractIds])
  related.contract_export_items = await readRows(client, 'contract_export_items', 'contract_id = ANY($1::uuid[])', [contractIds])
  related.contract_export_records = await readRows(client, 'contract_export_records', 'id = ANY($1::uuid[])', [exportIds])
  related.production_order_comments = await readRows(client, 'production_order_comments', 'production_order_id = ANY($1::uuid[])', [orderIds])
  related.production_order_comment_attachments = await readRows(client, 'production_order_comment_attachments', 'comment_id = ANY($1::uuid[])', [commentIds])
  related.production_order_comment_mentions = await readRows(client, 'production_order_comment_mentions', 'comment_id = ANY($1::uuid[])', [commentIds])
  related.production_order_links = await readRows(client, 'production_order_links',
    'quote_id = ANY($1::uuid[]) OR labor_fee_confirmation_id = ANY($2::uuid[]) OR supplier_contract_id = ANY($3::uuid[])',
    [quoteIds, laborIds, contractIds])
  related.audit_logs = await readRows(client, 'audit_logs', 'entity_id = ANY($1::uuid[])', [entityIds])

  const database = (await client.query(
    `SELECT current_database() AS database, inet_server_port() AS port,
            current_schema() AS schema, now()::text AS checked_at`,
  )).rows[0] ?? {}
  let release: unknown = null
  try { release = JSON.parse(await readFile(path.resolve('deploy/state.json'), 'utf8')) } catch { /* local checkout may not have release state */ }
  return {
    batchId,
    createdAt: new Date().toISOString(),
    maintenanceScriptSha256,
    targetBusinessIds: [...targetBusinessIds],
    database,
    release,
    plans,
    related,
  }
}

function chainIds(plan: TargetOrder) {
  return {
    primary: plan.chains[0]?.id ?? null,
    duplicates: plan.chains.slice(1).map((chain) => chain.id),
  }
}

function assertExpectedPlan(plans: TargetOrder[]) {
  for (const plan of plans) {
    assert.ok(plan.chains.length >= 1, `${plan.business_id} 没有有效本地工费链，停止维护`)
    const duplicate = chainIds(plan).duplicates
    if (!duplicate.length) continue
    for (const chain of plan.chains) {
      assert.equal(chain.active_labor_count, chain.labor ? 1 : 0)
      assert.equal(chain.active_contract_count, chain.contract ? 1 : 0)
    }
  }
}

async function verifyState(client: Client, backup: Backup, applied: boolean) {
  const currentPlans = await loadPlans(client)
  const beforeByBusiness = new Map(backup.plans.map((plan) => [plan.business_id, plan]))
  for (const current of currentPlans) {
    const before = beforeByBusiness.get(current.business_id)
    assert.ok(before, `未找到 ${current.business_id} 的备份计划`)
    const beforeIds = chainIds(before)
    const currentIds = chainIds(current)
    if (applied && beforeIds.duplicates.length) {
      assert.equal(currentIds.primary, beforeIds.primary, `${current.business_id} 主工费报价发生变化`)
      assert.deepEqual(currentIds.duplicates, [], `${current.business_id} 仍存在有效重复工费链`)
      assert.equal(current.chains.length, 1, `${current.business_id} 有效工费链不是一条`)
      const duplicateRows = (await client.query<{ id: string; deleted_at: string | null }>(
        'SELECT id, deleted_at::text FROM production_quotes WHERE id = ANY($1::uuid[])',
        [beforeIds.duplicates],
      )).rows
      assert.equal(duplicateRows.length, beforeIds.duplicates.length)
      assert.ok(duplicateRows.every((row) => row.deleted_at), `${current.business_id} 的重复工费报价未软删除`)
      const audit = await client.query(
        `SELECT 1 FROM audit_logs
          WHERE action = 'local_labor.merge'
            AND entity_type = 'production_order'
            AND entity_id = $1
            AND after_value->>'batchId' = $2
          LIMIT 1`,
        [current.id, backup.batchId],
      )
      assert.equal(audit.rowCount, 1, `${current.business_id} 缺少合并审计`)
    } else {
      same(currentIds, beforeIds, `${current.business_id} 回滚后有效链发生变化`)
    }
  }
  if (applied) {
    for (const [table, rows] of Object.entries(backup.related)) {
      if (!['production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts', 'audit_logs'].includes(table)) continue
      if (table === 'production_quotes') {
        const current = await readRows(client, table, 'production_order_id = ANY($1::uuid[])', [backup.plans.map((plan) => plan.id)])
        const before = rows.filter((row) => backup.plans.some((plan) => plan.id === row.production_order_id))
        assert.equal(current.length, before.length, '工费报价历史行数变化')
      }
    }
  }
}

async function independentVerify(backup: Backup, applied: boolean) {
  const independent = new Client({ ...options, application_name: `${batchId}-independent-${applied ? 'after' : 'rollback'}` })
  try {
    await independent.connect()
    await independent.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await verifyState(independent, backup, applied)
    await independent.query('ROLLBACK')
  } finally {
    await independent.end()
  }
}

async function mergePlans(client: Client, plans: TargetOrder[]) {
  const merged: Array<{ businessId: string; primaryQuoteId: string; duplicateQuoteIds: string[] }> = []
  for (const plan of plans) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [plan.id])
    await client.query('SELECT id FROM production_orders WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [plan.id])
    const current = (await loadPlans(client)).find((item) => item.id === plan.id)
    assert.ok(current, `${plan.business_id} 在锁定后不存在`)
    assertExpectedPlan([current])
    const primary = current.chains[0]
    const duplicates = current.chains.slice(1)
    if (!duplicates.length) continue
    for (const duplicate of duplicates) {
      if (duplicate.labor) {
        await client.query(
          `UPDATE labor_fee_confirmations
              SET deleted_at = now()
            WHERE id = $1 AND deleted_at IS NULL`,
          [duplicate.labor.id],
        )
      }
      if (duplicate.contract) {
        await client.query(
          `UPDATE supplier_contracts
              SET deleted_at = now()
            WHERE id = $1 AND deleted_at IS NULL`,
          [duplicate.contract.id],
        )
      }
      await client.query(
        `UPDATE production_quotes
            SET deleted_at = now()
          WHERE id = $1 AND deleted_at IS NULL`,
        [duplicate.id],
      )
    }
    await client.query(
      `INSERT INTO audit_logs
        (id, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, 'local_labor.merge', 'production_order', $2, $3, $4, 'maintenance')`,
      [
        randomUUID(),
        plan.id,
        {
          batchId,
          businessId: plan.business_id,
          primaryQuoteId: primary.id,
          duplicateQuoteIds: duplicates.map((row) => row.id),
          duplicateLaborIds: duplicates.map((row) => row.labor?.id).filter(Boolean),
          duplicateContractIds: duplicates.map((row) => row.contract?.id).filter(Boolean),
        },
        {
          batchId,
          currentQuoteId: primary.id,
          mergedAt: new Date().toISOString(),
          reason: '同一生产单本地工费链合并，保留最早工费作为当前链',
        },
      ],
    )
    merged.push({ businessId: plan.business_id, primaryQuoteId: primary.id, duplicateQuoteIds: duplicates.map((row) => row.id) })
  }
  return merged
}

const client = new Client(options)
try {
  await mkdir(directory, { recursive: true })
  await client.connect()
  if (mode === '--dry-run') {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const plans = await loadPlans(client)
    assertExpectedPlan(plans)
    const backup = await collectBackup(client, plans)
    await client.query('ROLLBACK')
    const before = JSON.stringify(backup, null, 2)
    await saveExclusive(beforeFile, backup)
    await saveExclusive(manifestFile, {
      batchId,
      beforeSha256: digest(before),
      maintenanceScriptSha256,
      targetBusinessIds,
      plans: plans.map((plan) => ({ businessId: plan.business_id, orderId: plan.id, ...chainIds(plan) })),
    })
    console.log(JSON.stringify({
      mode,
      directory,
      targets: plans.map((plan) => ({ businessId: plan.business_id, orderId: plan.id, ...chainIds(plan) })),
      backupSha256: digest(before),
      message: '只读预览完成；未修改生产单、工费、合同或审计资料。',
    }, null, 2))
  } else {
    const backup = JSON.parse(await readFile(beforeFile, 'utf8')) as Backup
    assert.equal(backup.batchId, batchId)
    assert.equal(backup.maintenanceScriptSha256, maintenanceScriptSha256, '维护脚本已变化，请重新生成备份计划')
    const beforeSha256 = digest(await readFile(beforeFile))
    if (mode === '--verify') {
      await independentVerify(backup, true)
      console.log(JSON.stringify({ mode, verified: true, independent: true, beforeSha256, directory }, null, 2))
    } else {
      if (mode === '--apply') {
        const rehearsals = (await readdir(directory))
          .filter((name) => /^rehearsal-\d+\.json$/.test(name))
          .sort()
        assert.ok(rehearsals.length, '正式提交前必须先完成当前备份的回滚演练')
        const rehearsal = JSON.parse(await readFile(path.join(directory, rehearsals[rehearsals.length - 1]!), 'utf8')) as {
          beforeSha256?: string
          maintenanceScriptSha256?: string
          rolledBack?: boolean
        }
        assert.equal(rehearsal.beforeSha256, beforeSha256, '回滚演练不是当前备份')
        assert.equal(rehearsal.maintenanceScriptSha256, maintenanceScriptSha256, '维护脚本已变化，请重新演练')
        assert.equal(rehearsal.rolledBack, true, '回滚演练未完成')
      }
      await client.query(`BEGIN ISOLATION LEVEL SERIALIZABLE`)
      try {
        await client.query("SET LOCAL lock_timeout = '5s'")
        await client.query("SET LOCAL statement_timeout = '60s'")
        assert.equal((await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended('aibj.schema_migrations', 0)) AS locked")).rows[0]?.locked, true)
        const plans = await loadPlans(client)
        same(plans.map((plan) => ({ businessId: plan.business_id, orderId: plan.id, ...chainIds(plan) })),
          backup.plans.map((plan) => ({ businessId: plan.business_id, orderId: plan.id, ...chainIds(plan) })),
          '锁定后目标工费链发生变化，请重新 dry-run')
        const merged = await mergePlans(client, plans)
        await verifyState(client, backup, true)
        if (mode === '--rehearse') await client.query('ROLLBACK')
        else await client.query('COMMIT')
        const result = {
          mode,
          batchId,
          beforeSha256,
          maintenanceScriptSha256,
          merged,
          rolledBack: mode === '--rehearse',
          directory,
        }
        if (mode === '--rehearse') {
          await independentVerify(backup, false)
          await saveExclusive(path.join(directory, `rehearsal-${Date.now()}.json`), result)
        } else {
          await independentVerify(backup, true)
          await saveExclusive(appliedFile, result)
        }
        console.log(JSON.stringify(result, null, 2))
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      }
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message.slice(0, 2_000) : '维护失败')
  process.exitCode = 1
} finally {
  await client.end()
}
