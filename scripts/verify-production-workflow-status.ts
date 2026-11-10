import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Client } from 'pg'
import { PRODUCTION_WORKFLOW_STATUSES } from '../shared/production-order-workflow.js'
import { applyProductionContractExportStatus } from '../api/src/production-order-updates.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
const passed: string[] = []

async function expectConstraintFailure(name: string, action: () => Promise<unknown>) {
  await client.query('SAVEPOINT expected_error')
  try {
    await assert.rejects(action, (error: unknown) => error instanceof Error
      && 'code' in error && error.code === '23514'
      && 'constraint' in error && error.constraint === 'production_orders_workflow_status_check')
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT expected_error')
    await client.query('RELEASE SAVEPOINT expected_error')
  }
  passed.push(name)
}

async function status(id: string) {
  const result = await client.query<{ workflow_status: string }>('SELECT workflow_status FROM production_orders WHERE id = $1', [id])
  return result.rows[0]?.workflow_status
}

async function insertOrder(input: { type?: string; needsMold?: boolean; workflow?: string; deleted?: boolean; remote?: string } = {}) {
  const id = randomUUID()
  await client.query(
    'INSERT INTO production_orders (id, feishu_record_id, order_type, payload, workflow_status, deleted_at) VALUES ($1, $2, $3, $4, $5, $6)',
    [id, input.remote ?? null, input.type ?? '大货', JSON.stringify({ needsMold: input.needsMold ?? true }),
      input.workflow ?? '待合同下单', input.deleted ? new Date() : null],
  )
  return id
}

try {
  await client.connect()
  await client.query('BEGIN')
  await client.query('SET LOCAL search_path TO pg_temp, pg_catalog')
  await client.query("SET LOCAL statement_timeout = '10s'")
  await client.query("SET LOCAL lock_timeout = '2s'")
  await client.query('CREATE TEMP TABLE production_orders (' +
    'id uuid PRIMARY KEY, feishu_record_id text, order_type text, payload jsonb NOT NULL, ' +
    'workflow_status text NOT NULL, deleted_at timestamptz) ON COMMIT DROP')
  const namespace = await client.query<{ temporary: boolean }>(
    "SELECT relnamespace = pg_my_temp_schema() AS temporary FROM pg_class WHERE oid = 'production_orders'::regclass",
  )
  assert.equal(namespace.rows[0]?.temporary, true)
  await client.query(await readFile(new URL('../db/migrations/095_production_assignment_status.sql', import.meta.url), 'utf8'))
  const batch: string[] = []
  for (let index = 0; index < 15; index += 1) batch.push(await insertOrder({ needsMold: index === 14 }))
  await expectConstraintFailure('old constraint reproduces failure on the fifteenth contract', async () => {
    for (const id of batch) await applyProductionContractExportStatus(client, id)
  })
  assert.ok((await client.query('SELECT workflow_status FROM production_orders')).rows.every((row) => row.workflow_status === '待合同下单'))
  passed.push('failed batch rolls back the fourteen earlier status changes')
  const legacy = await insertOrder({ workflow: '待寄回样品' })
  const migration = await readFile(new URL('../db/migrations/120_production_mold_confirmation_status.sql', import.meta.url), 'utf8')
  await client.query(migration)
  assert.equal(await status(legacy), '待寄回样品')
  passed.push('migration preserves existing legacy sample-return records')
  for (const workflow of PRODUCTION_WORKFLOW_STATUSES) {
    const id = await insertOrder({ workflow })
    assert.equal(await status(id), workflow)
    passed.push('current workflow accepted: ' + workflow)
  }
  for (const id of batch) await applyProductionContractExportStatus(client, id)
  for (const [index, id] of batch.entries()) {
    assert.equal(await status(id), index === 14 ? '待提交模具影像' : '待提交样品图')
  }
  passed.push('all fifteen contract status updates succeed with the actual production SQL')
  await client.query(migration)
  passed.push('migration can be replayed with mold-media records already present')
  for (const workflow of ['工费确认中', '待合同下单', '待确认供应商']) {
    const id = await insertOrder({ workflow })
    await applyProductionContractExportStatus(client, id)
    assert.equal(await status(id), '待提交模具影像')
    passed.push('mold export advances from ' + workflow)
  }
  for (const type of ['样品', '大货']) {
    const id = await insertOrder({ type, needsMold: false })
    await applyProductionContractExportStatus(client, id)
    assert.equal(await status(id), '待提交样品图')
    passed.push(type + ' without mold retains the sample-image branch')
  }
  for (const workflow of ['已完成', '已作废', '待确认作废', '待提交模具影像']) {
    const id = await insertOrder({ workflow })
    await applyProductionContractExportStatus(client, id)
    assert.equal(await status(id), workflow)
    passed.push('export does not advance protected/current state: ' + workflow)
  }
  const deleted = await insertOrder({ deleted: true })
  await applyProductionContractExportStatus(client, deleted)
  assert.equal(await status(deleted), '待合同下单')
  passed.push('deleted orders are not advanced')
  const remote = 'rec_workflow_probe'
  const remoteId = await insertOrder({ remote })
  await applyProductionContractExportStatus(client, remote)
  assert.equal(await status(remoteId), '待提交模具影像')
  passed.push('Feishu record identifier resolves the same state transition')
  for (const invalid of ['', 'not-a-production-status']) {
    await expectConstraintFailure('invalid workflow remains rejected: ' + JSON.stringify(invalid), () => insertOrder({ workflow: invalid }))
  }
} finally {
  try {
    await client.query('ROLLBACK')
  } finally {
    await client.end()
  }
}
console.log(JSON.stringify({ ok: true, cases: passed.length, passed, scope: 'pg_temp only; transaction rolled back' }, null, 2))
