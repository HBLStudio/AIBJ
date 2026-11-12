import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { productionPushedAtSql, productionPushTimeJoinsSql } from '../api/src/production-pushed-at.js'

test('maintenance backs up, really rolls back, commits only completed-node audit corrections and repeats safely', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  const schema = 'assignment_backfill_' + randomUUID().replaceAll('-', '')
  url.searchParams.set('options', '-c search_path='+schema)
  const admin = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  const client = new Client({ connectionString: url.href })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  const directory = path.resolve('.tmp', schema)
  await mkdir(directory, { recursive: true })
  const run = () => new Promise<{code: number | null; output: string}>((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/backfill-production-assignment-time.ts', '--complete', path.join(directory, 'inventory.json')], {
      windowsHide: true, env: { ...process.env, DATABASE_URL: url.href, ASSIGNMENT_TIME_BACKFILL_DIR: directory }, stdio: ['ignore','pipe','pipe'],
    })
    let output = ''
    child.stdout.on('data', data => { output += data.toString() })
    child.stderr.on('data', data => { output += data.toString() })
    child.on('error', reject)
    child.on('close', code => resolve({ code, output }))
  })
  try {
    await client.connect()
    await client.query(`CREATE TABLE production_orders(id uuid PRIMARY KEY,created_at timestamptz,updated_at timestamptz,workflow_status text,create_method text,payload jsonb,handler_union_id text,deleted_at timestamptz);
      CREATE TABLE audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),entity_id uuid,entity_type text,action text,source text,actor_id uuid,before_value jsonb,after_value jsonb,created_at timestamptz DEFAULT now());
      CREATE TABLE production_quotes(id uuid,production_order_id uuid);
      CREATE TABLE labor_fee_confirmations(id uuid,production_quote_id uuid);
      CREATE TABLE supplier_contracts(id uuid,production_quote_id uuid);`)
    const ids = { complete: randomUUID(), pending: randomUUID(), voidPassed: randomUUID(), voidPending: randomUUID(), existing: randomUUID() }
    for (const [kind,id] of Object.entries(ids)) {
      await client.query(`INSERT INTO production_orders VALUES($1,'2026-11-01T01:02:03.123456+08:00','2026-11-10','${kind.startsWith('void')?'已作废':kind==='pending'?'待指派跟单员':'待确认供应商'}','manual','{}',$2,NULL)`, [id,kind==='complete'?null:'selected-person'])
      await client.query("INSERT INTO audit_logs(entity_id,entity_type,action,source,before_value,after_value) VALUES($1,'production_order','production_order.create_manual','web','{}','{}')",[id])
    }
    await client.query("INSERT INTO audit_logs(entity_id,entity_type,action,source,before_value,after_value) VALUES($1,'production_order','production_order.void','web',$2,'{}')",[ids.voidPassed,{status:'待确认供应商'}])
    await client.query("INSERT INTO audit_logs(entity_id,entity_type,action,source,before_value,after_value,created_at) VALUES($1,'production_order','production_order.confirm_order','web',$2,$3,'2026-11-10')",[ids.existing,{status:'待指派跟单员'},{workflow_status:'待提交CAD',handler_union_id:'person'}])
    const records = (await client.query(`SELECT to_jsonb(po) AS original,po.id::text AS business_id,${productionPushedAtSql}::text AS assigned_at,
      (SELECT jsonb_agg(to_jsonb(a) ORDER BY created_at,id) FROM audit_logs a WHERE a.entity_id=po.id) AS history
      FROM production_orders po ${productionPushTimeJoinsSql}`)).rows
    await writeFile(path.join(directory,'inventory.json'), JSON.stringify({at:new Date(Date.now()-1000).toISOString(),release:'isolated-test',rows:records}))
    const beforeOrders = (await client.query('SELECT to_jsonb(po) FROM production_orders po ORDER BY id')).rows
    const beforeAudits = (await client.query('SELECT to_jsonb(a) FROM audit_logs a ORDER BY id')).rows
    const result = await run()
    assert.equal(result.code,0,result.output)
    const summary = JSON.parse(result.output)
    assert.equal(summary.filled,2)
    assert.equal(summary.rollbackRehearsal,true)
    assert.equal(summary.independentVerification,true)
    const backup = JSON.parse(await readFile(path.join(summary.directory,'before.json'),'utf8'))
    assert.equal(backup.targets.length,2)
    assert.equal(JSON.parse(await readFile(path.join(summary.directory,'rehearsal.json'),'utf8')).rolledBackAndIndependentlyVerified,true)
    assert.deepEqual((await client.query('SELECT to_jsonb(po) FROM production_orders po ORDER BY id')).rows,beforeOrders)
    const originalIds=beforeAudits.map(row=>row.to_jsonb.id)
    assert.deepEqual((await client.query('SELECT to_jsonb(a) FROM audit_logs a WHERE id=ANY($1::uuid[]) ORDER BY id',[originalIds])).rows,beforeAudits)
    const auditCount=Number((await client.query('SELECT count(*) FROM audit_logs')).rows[0].count)
    const repeat=await run()
    assert.equal(repeat.code,0,repeat.output)
    assert.equal(JSON.parse(repeat.output).filled,0)
    assert.equal(Number((await client.query('SELECT count(*) FROM audit_logs')).rows[0].count),auditCount)
  } finally {
    await client.end()
    await admin.query(`DROP SCHEMA ${schema} CASCADE`)
    await admin.end()
  }
})
