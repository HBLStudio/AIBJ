import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Client } from 'pg'
import { approvedContractRepairPeople, approvedContractRepairTargets } from './approved-labor-contract-repair.js'

const connectionString = process.env.TEST_DATABASE_URL
test('fixed six-contract maintenance executes backup, stale-data rejection, real rollback, apply and independent verification', { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['localhost', '127.0.0.1'].includes(target.hostname) && /test/i.test(target.pathname))
  const databaseName = `aibj_approved_repair_test_${randomUUID().replaceAll('-', '')}`
  const isolatedUrl = new URL(connectionString!)
  isolatedUrl.pathname = `/${databaseName}`
  const admin = new Client({ connectionString, statement_timeout: 15000 })
  await admin.connect()
  await admin.query(`CREATE DATABASE "${databaseName}"`)
  const client = new Client({ connectionString: isolatedUrl.href, statement_timeout: 15000 })
  let directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-contract-repair-test-'))
  const purchaser = randomUUID()
  const quoter = randomUUID()
  const roster = randomUUID()
  const sourceIds = approvedContractRepairTargets.map(() => randomUUID())
  const laborIds = approvedContractRepairTargets.map(() => randomUUID())
  let contractIds: string[] = []
  const children = new Set<ChildProcess>()
  const batchId = 'approved-labor-contracts-20261116-v1'
  function startCommand(args: string[], ok = true) {
    const completed = new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', ...args], {
        cwd: path.resolve('.'), windowsHide: true,
        env: { ...process.env, AIBJ_TEST_MODE: '1', DATABASE_URL: isolatedUrl.href,
          AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS: '1', AIBJ_REPAIR_TEST_DIRECTORY: directory },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      children.add(child)
      let output = ''
      child.stdout.on('data', data => { output += String(data) })
      child.stderr.on('data', data => { output += String(data) })
      child.on('error', reject)
      child.on('close', code => { children.delete(child); resolve({ code, output }) })
    })
    let settled = false
    const result = completed.then(result => {
      settled = true
      if (ok) assert.equal(result.code, 0, result.output)
      else assert.notEqual(result.code, 0, result.output)
      return result.output
    })
    // Concurrent assertions may fail before awaiting the child; retain its
    // result without emitting an unrelated unhandled-rejection failure.
    void result.catch(() => undefined)
    return { result, settled: () => settled }
  }
  const command = (args: string[], ok = true) => startCommand(args, ok).result
  const run = (mode: string, ok = true) => command(['scripts/repair-approved-labor-contracts-20261116.ts', mode], ok)
  async function waitForLock(queryFragment: string, blocker: number, pending: ReturnType<typeof startCommand>) {
    const deadline = Date.now() + 4500
    while (Date.now() < deadline) {
      const activity = await admin.query<{ query: string; wait_event: string; blockers: number[] }>(
        `SELECT query, wait_event, pg_blocking_pids(pid) AS blockers FROM pg_stat_activity
          WHERE datname=$1 AND application_name=$2 AND state='active'
            AND wait_event_type='Lock' AND query LIKE $3`,
        [databaseName, batchId, `%${queryFragment}%`])
      const row = activity.rows.find(row => row.blockers.includes(blocker))
      if (row) {
        assert.equal(pending.settled(), false, '维护程序必须仍在等待实际数据库锁')
        return row
      }
      assert.equal(pending.settled(), false, '维护程序未等待指定业务锁便结束')
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    assert.fail(`未观察到维护程序等待锁：${queryFragment}`)
  }
  function failure(output: string) {
    const line = output.trim().split(/\r?\n/).at(-1)!
    return JSON.parse(line) as { committed: boolean; commitOutcome: string; error: string }
  }
  try {
    await command(['scripts/migrate.ts'])
    await client.connect()
    const occupied = await client.query("SELECT record_id FROM business_record_ids WHERE business_id = ANY($1::text[])", [approvedContractRepairTargets.map(row => row.businessId)])
    assert.equal(occupied.rowCount, 0, '独立测试范围已被占用')
    await client.query(`INSERT INTO users (id, feishu_union_id, name) VALUES ($1, $2, '耿春兰'), ($3, $4, '黎有妹')`,
      [purchaser, approvedContractRepairPeople.purchaser, quoter, approvedContractRepairPeople.quoter])
    await client.query(`INSERT INTO reference_records (id, category, feishu_record_id, payload)
      VALUES ($1, '供应商花名册', $3, $2)`, [roster, { fields: { 供应商名称: '  自营黄铜  ', 采购员: approvedContractRepairPeople.purchaser } }, `repair-test-${roster}`])
    for (const [index, row] of approvedContractRepairTargets.entries()) {
      const payload = { source: { origin: 'legacy_labor_import', legacy_record_id: row.legacyId },
        fields: { SKU: row.sku, 数量: [row.quantity], 生产要求: '保留原生产要求', 工费: null, 合同状态: '未下发',
          老板已确认的时间: 1793594449599 } }
      await client.query(`INSERT INTO production_quotes
        (id, source_base_token, source_table_id, feishu_record_id, status, labor_status, contract_status,
         effective_quoter_union_id, purchaser_union_id, supplier_name, payload, sync_status)
        VALUES ($1, $2, 'legacy-table', '', '审核通过', '审核通过', '未下发', $3, $4, '自营黄铜', $5, 'synced')`,
      [sourceIds[index], `legacy-labor-import:${row.legacyId}`, approvedContractRepairPeople.quoter, approvedContractRepairPeople.purchaser, payload])
      await client.query(`INSERT INTO business_record_ids (module, record_id, business_date, serial, business_id)
        VALUES ('labor', $1, '2026-10-21', $2, $3)`, [laborIds[index], Number(row.businessId.slice(-4)), row.businessId])
      await client.query(`INSERT INTO labor_fee_confirmations
        (id, production_quote_id, legacy_labor_id, status, owner_id, final_price, snapshot, sync_status)
        VALUES ($1, $2, $3, '审核通过', $4, $5, $6, 'synced')`,
      [laborIds[index], sourceIds[index], row.legacyId, quoter, row.price, { fields: payload.fields }])
      await client.query('INSERT INTO labor_detail_sets (labor_fee_confirmation_id, rows) VALUES ($1, $2)',
        [laborIds[index], JSON.stringify([{ name: '原明细', total: 0 }])])
    }
    const counterBefore = (await client.query("SELECT * FROM business_record_id_counters WHERE module = 'contract' ORDER BY business_date")).rows
    await run('--dry-run')
    const backup = JSON.parse(await readFile(path.join(directory, 'before.json'), 'utf8'))
    assert.equal(backup.rows.length, 6)
    assert.deepEqual(backup.related.roster.map((row: { id: string; payload: unknown }) => ({ id: row.id, payload: row.payload })),
      [{ id: roster, payload: { fields: { 供应商名称: '  自营黄铜  ', 采购员: approvedContractRepairPeople.purchaser } } }],
      '真实触发器会匹配首尾空格供应商，备份必须包含同一花名册原文')
    assert.ok(backup.rows.every((row: { production: { purchaser_union_id: string; payload: { fields: { 采购员: unknown[] } } } }) =>
      row.production.purchaser_union_id === approvedContractRepairPeople.purchaser
        && row.production.payload.fields.采购员.length === 1), '实际花名册触发器须匹配含空格供应商名')
    await client.query('UPDATE labor_fee_confirmations SET final_price=99 WHERE id=$1', [laborIds[0]])
    await run('--rehearse', false)
    assert.equal((await client.query('SELECT id FROM supplier_contracts WHERE production_quote_id=ANY($1::uuid[])', [sourceIds])).rowCount, 0)
    await client.query('UPDATE labor_fee_confirmations SET final_price=$2 WHERE id=$1', [laborIds[0], approvedContractRepairTargets[0].price])
    directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-contract-repair-test-'))
    await run('--dry-run')
    await run('--apply', false)
    const blocker = (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid
    await t.test('padded roster supplier is SHARE-locked before any production row lock', async () => {
      await client.query('BEGIN')
      try {
        await client.query('SELECT id FROM reference_records WHERE id=$1 FOR UPDATE', [roster])
        const pending = startCommand(['scripts/repair-approved-labor-contracts-20261116.ts', '--rehearse'])
        const activity = await waitForLock('SELECT id FROM reference_records', blocker, pending)
        assert.match(activity.query, /FOR SHARE/)
        assert.equal((await client.query('SELECT id FROM production_quotes WHERE id=ANY($1::uuid[]) FOR UPDATE NOWAIT',
          [sourceIds])).rowCount, 6, '花名册预锁等待期间不应提前占用生产报价锁')
        await client.query('ROLLBACK')
        await pending.result
      } finally { await client.query('ROLLBACK') }
    })
    assert.equal((await client.query('SELECT id FROM supplier_contracts WHERE production_quote_id=ANY($1::uuid[])', [sourceIds])).rowCount, 0)
    assert.deepEqual((await client.query("SELECT * FROM business_record_id_counters WHERE module='contract' ORDER BY business_date")).rows, counterBefore)
    const copiedTree = await mkdtemp(path.join(os.tmpdir(), 'aibj-contract-repair-source-'))
    try {
      // Keep relative module resolution identical while changing only private
      // copies. The shared checkout and the actual rehearsal files stay intact.
      for (const source of ['scripts', 'api/src', 'shared']) {
        await cp(path.resolve(source), path.join(copiedTree, source), {
          recursive: true, filter: source => !/\.test\.[cm]?[jt]sx?$/.test(source),
        })
      }
      await cp(path.resolve('package.json'), path.join(copiedTree, 'package.json'))
      await symlink(path.resolve('node_modules'), path.join(copiedTree, 'node_modules'), 'junction')
      const copiedScript = path.join(copiedTree, 'scripts/repair-approved-labor-contracts-20261116.ts')
      await command([copiedScript, '--dry-run'])
      const rehearsal = await readFile(path.join(directory, 'rehearsal.json'), 'utf8')
      for (const dependency of ['api/src/contract-save-records.ts', 'shared/test-records.ts']) {
        await t.test(`rehearsal rejects a changed real dependency: ${dependency}`, async () => {
          const copiedDependency = path.join(copiedTree, dependency)
          const original = await readFile(copiedDependency, 'utf8')
          try {
            await writeFile(copiedDependency, `${original}\n// Private dependency-change regression probe.\n`)
            const output = await command([copiedScript, '--apply'], false)
            const error = failure(output)
            assert.match(error.error, /维护程序变化，禁止复用旧演练/)
            assert.equal(error.commitOutcome, '未提交')
            assert.equal((await client.query('SELECT id FROM supplier_contracts WHERE production_quote_id=ANY($1::uuid[])',
              [sourceIds])).rowCount, 0)
            assert.equal(await readFile(path.join(directory, 'rehearsal.json'), 'utf8'), rehearsal)
          } finally { await writeFile(copiedDependency, original) }
        })
      }
    } finally {
      // Remove only the mkdtemp tree; unlink the junction without traversing it.
      assert.equal(path.dirname(copiedTree), path.resolve(os.tmpdir()))
      await rm(path.join(copiedTree, 'node_modules'), { recursive: true, force: true })
      await rm(copiedTree, { recursive: true, force: true })
    }
    await run('--apply')
    contractIds = (await client.query<{ id: string }>('SELECT id FROM supplier_contracts WHERE production_quote_id=ANY($1::uuid[])', [sourceIds])).rows.map(row => row.id)
    assert.equal(contractIds.length, 6)
    await run('--verify')
    await t.test('verify waits for the same batch advisory lock and succeeds after release', async () => {
      await client.query('BEGIN')
      try {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [batchId])
        const pending = startCommand(['scripts/repair-approved-labor-contracts-20261116.ts', '--verify'])
        const activity = await waitForLock('pg_advisory_xact_lock', blocker, pending)
        assert.equal(activity.wait_event.toLowerCase(), 'advisory')
        await client.query('ROLLBACK')
        const report = JSON.parse((await pending.result).trim().split(/\r?\n/).at(-1)!)
        assert.equal(report.verified, true)
        assert.equal(report.independent, true)
        assert.equal(report.committed, true)
      } finally { await client.query('ROLLBACK') }
    })
    await t.test('verify real five-second lock timeout with commit intent reports unresolved outcome', async () => {
      const intent = JSON.parse(await readFile(path.join(directory, 'commit-intent.json'), 'utf8'))
      assert.equal(intent.created.length, 6, '必须使用实际已产生的提交意图')
      await client.query('BEGIN')
      try {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [batchId])
        const startedAt = Date.now()
        const pending = startCommand(['scripts/repair-approved-labor-contracts-20261116.ts', '--verify'], false)
        await waitForLock('pg_advisory_xact_lock', blocker, pending)
        const error = failure(await pending.result)
        assert.ok(Date.now() - startedAt >= 5000, '必须真实等待数据库五秒超时，不能模拟异常')
        assert.equal(error.committed, false)
        assert.match(error.error, /lock timeout/i)
        assert.equal(error.commitOutcome, '提交结果待核对，禁止自动重放')
        assert.notEqual(error.commitOutcome, '未提交')
      } finally { await client.query('ROLLBACK') }
      await run('--verify')
    })
    await run('--apply', false)
    assert.equal((await client.query('SELECT id FROM supplier_contracts WHERE production_quote_id=ANY($1::uuid[])', [sourceIds])).rowCount, 6)
    const saved = (await client.query(`SELECT pq.payload, l.final_price, l.final_plate_fee, c.owner_id, c.status, c.final_amount
      FROM supplier_contracts c JOIN production_quotes pq ON pq.id=c.production_quote_id
      JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id
      WHERE pq.id=ANY($1::uuid[]) ORDER BY l.final_price`, [sourceIds])).rows
    assert.ok(saved.every(row => row.owner_id === purchaser && row.status === '未下发' && row.final_plate_fee === null && row.final_amount === null))
  } finally {
    for (const child of children) child.kill()
    await client.end()
    assert.match(databaseName, /^aibj_approved_repair_test_[a-f0-9]+$/)
    try { await admin.query(`DROP DATABASE "${databaseName}"`) } finally { await admin.end() }
  }
})
