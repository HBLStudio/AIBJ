import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Pool } from 'pg'
import { applyLaborAction } from './labor-actions.js'
import { loadVisibleContractRow } from './contract-access.js'
import { mapContractList } from './labor-workspace-map.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { testRecordListSql } from './test-record-scope.js'

// Invoke directly with tsx --test: the normal runner deliberately clears this URL.
// Never import load-env or fall back to DATABASE_URL.
const connectionString = process.env.TEST_DATABASE_URL
const isolated = { skip: !connectionString }
const tables = [
  'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts',
  'users', 'roles', 'role_assignments', 'permission_policies', 'audit_logs',
  'labor_save_records', 'labor_comments', 'quotes', 'quote_calculations', 'business_record_ids',
  'contract_save_records', 'contract_export_records', 'contract_export_items',
]

async function fixture(t: TestContext, options: {
  contractStatus?: string | null
  amount?: string | null
  price?: string | null
  plateFee?: string | null
  deletion?: unknown
  testOwner?: boolean
} = {}) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1', '显式测试模式才可连接')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) && /test/i.test(target.pathname),
    '仅允许本机独立测试库，禁止回落正式连接')
  const pool = new Pool({ connectionString, max: 1, statement_timeout: 10000 })
  t.after(() => pool.end())
  // Copy migrated columns, defaults, constraints and indexes. LIKE does not copy
  // triggers or FKs: this suite exercises the real approval SQL/transactions and
  // readers; it does not claim to retest production propagation triggers.
  for (const table of tables) await pool.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING ALL)`)
  await pool.query('SET search_path TO pg_temp, public')
  const actorId = randomUUID(), buyerId = randomUUID(), roleId = randomUUID()
  const quoteId = randomUUID(), laborId = randomUUID()
  const buyerUnionId = options.testOwner ? TEST_RECORD_OWNER_UNION_ID : 'approved-test-buyer'
  await pool.query('INSERT INTO users(id,feishu_union_id,name) VALUES($1,$2,$3),($4,$5,$6)',
    [actorId, 'approved-test-boss', '测试审核人', buyerId, buyerUnionId, '测试采购员'])
  await pool.query("INSERT INTO roles(id,code,name) VALUES($1,'boss','测试老板')", [roleId])
  await pool.query('INSERT INTO role_assignments(user_id,role_id) VALUES($1,$2)', [actorId, roleId])
  await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
    VALUES('labor','boss','workspace.access','allow',true),('labor','boss','labor.approve','allow',true)`)
  const payload = {
    source: { origin: 'legacy_labor_import', legacy_record_id: 'isolated-legacy' },
    fields: { SKU: '完整SKU-隔离01', 数量: 2, 生产要求: '当前已保存要求\n下一行',
      最终价格: '999', 最终版费: '888', 合同导出时间: null },
    ...(options.deletion === undefined ? {} : { contractWorkspaceDeletion: options.deletion }),
    ...(options.testOwner ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}),
  }
  await pool.query(`INSERT INTO production_quotes
    (id,source_base_token,source_table_id,feishu_record_id,labor_status,contract_status,
     supplier_name,purchaser_union_id,effective_quoter_union_id,payload,sync_status)
    VALUES($1,'isolated-legacy','isolated-legacy','','老板审核',$2,'自营黄铜',$3,'quoter',$4,'synced')`,
  [quoteId, options.contractStatus === undefined ? '未下发' : options.contractStatus, buyerUnionId, payload])
  await pool.query(`INSERT INTO labor_fee_confirmations
    (id,production_quote_id,status,version,final_amount,final_price,final_plate_fee,snapshot,legacy_labor_id,sync_status)
    VALUES($1,$2,'老板审核',7,$3,$4,$5,$6,'isolated-legacy','synced')`,
  [laborId, quoteId, options.amount ?? null, options.price === undefined ? '21.500' : options.price,
    options.plateFee ?? null, { fields: { 生产要求: '旧快照不应覆盖当前资料' } }])
  const row = { id: laborId, production_quote_id: quoteId, fields: { 生产要求: '等待前的旧要求' },
    final_amount: '777', purchaser_union_id: 'stale-buyer' } as LaborQueryRow
  return {
    pool, quoteId, laborId, buyerId, buyerUnionId,
    approve: (unionId = 'approved-test-boss') => applyLaborAction(pool, row,
      { userId: actorId, unionId, name: '测试审核人' }, 'approve', ''),
    contracts: async () => (await pool.query('SELECT * FROM supplier_contracts ORDER BY id')).rows,
    snapshot: async () => (await pool.query(`SELECT
      (SELECT to_jsonb(pq) FROM production_quotes pq WHERE id=$1) AS quote,
      (SELECT to_jsonb(l) FROM labor_fee_confirmations l WHERE id=$2) AS labor,
      (SELECT jsonb_agg(a ORDER BY id) FROM audit_logs a) AS audits,
      (SELECT jsonb_agg(s ORDER BY id) FROM labor_save_records s) AS saves,
      (SELECT jsonb_agg(c ORDER BY id) FROM supplier_contracts c) AS contracts`, [quoteId, laborId])).rows[0],
  }
}

for (const contractStatus of ['未下发', null]) {
  test(`PostgreSQL approval creates missing legacy contract with ${contractStatus} state and reads linked final price`, isolated, async t => {
    const f = await fixture(t, { contractStatus })
    await f.approve()
    const [contract] = await f.contracts()
    assert.ok(contract, '审核成功必须建合同')
    assert.equal(contract.owner_id, f.buyerId)
    assert.equal(contract.final_amount, null)
    assert.equal(contract.version, '1')
    assert.equal(contract.status, '未下发')
    const state = await f.snapshot()
    assert.equal(state.quote.final_amount, null)
    assert.equal(state.labor.final_amount, null)
    assert.equal(state.labor.final_price, 21.5)
    assert.equal(state.labor.final_plate_fee, null)
    assert.deepEqual(contract.payload, state.quote.payload)
    assert.equal(contract.payload.fields.合同导出时间, null)
    assert.equal(state.audits.length, 1)
    assert.equal(state.saves.length, 1)
    const visible = await loadVisibleContractRow(f.pool, contract.id, new Set(['super_admin']), 'approved-test-boss')
    assert.ok(visible)
    assert.equal(visible.final_price, '21.500')
    assert.equal(visible.final_amount, null)
    assert.equal(mapContractList(visible).finalAmount, 21.5)
    await assert.rejects(f.approve(), /invalid_labor_action/)
    assert.equal((await f.contracts()).length, 1)
  })
}

for (const value of ['0.000', null]) {
  test(`PostgreSQL approval keeps saved amount and price ${value} without historical fallback`, isolated, async t => {
    const f = await fixture(t, { amount: value, price: value, plateFee: value })
    await f.approve()
    const [contract] = await f.contracts()
    assert.equal(contract.final_amount === null ? null : Number(contract.final_amount), value === null ? null : 0)
    const visible = await loadVisibleContractRow(f.pool, contract.id, new Set(['super_admin']), 'approved-test-boss')
    assert.ok(visible)
    assert.equal(visible.final_price, value)
    assert.equal(visible.final_plate_fee === null ? null : Number(visible.final_plate_fee), value === null ? null : 0)
    assert.equal((await f.snapshot()).quote.final_amount, null)
  })
}

for (const contractStatus of ['未下发', '已下发']) {
  test(`PostgreSQL existing contract ${contractStatus} preserves all saved business data`, isolated, async t => {
    const f = await fixture(t, { contractStatus })
    await f.pool.query(`INSERT INTO supplier_contracts
      (production_quote_id,status,supplier_name,owner_id,final_amount,version,payload,sync_status)
      VALUES($1,'未下发','历史供应商',$2,99.12,12,$3,'synced')`,
    [f.quoteId, randomUUID(), { fields: { 备注: '合同人工维护', 合同导出时间: 1790812800000 } }])
    const before = await f.contracts()
    await f.approve()
    assert.deepEqual(await f.contracts(), [{ ...before[0], status: contractStatus === '已下发' ? '已变更' : '未下发' }])
  })
}

for (const protection of ['deleted', 'marker'] as const) {
  test(`PostgreSQL approval respects ${protection} contract deletion protection`, isolated, async t => {
    const f = await fixture(t, { deletion: protection === 'marker' ? { batchId: 'reviewed' } : undefined })
    if (protection === 'deleted') {
      await f.pool.query(`INSERT INTO supplier_contracts(production_quote_id,status,supplier_name,payload,deleted_at)
        VALUES($1,'未下发','已清理供应商','{}',now())`, [f.quoteId])
    }
    const before = await f.contracts()
    await f.approve()
    assert.deepEqual(await f.contracts(), before)
    assert.equal((await f.snapshot()).labor.status, '审核通过')
  })
}

test('PostgreSQL test source preserves exact linkage and reader isolation', isolated, async t => {
  const f = await fixture(t, { testOwner: true })
  const before = await f.snapshot()
  await assert.rejects(f.approve(), /labor_not_found/)
  assert.deepEqual(await f.snapshot(), before)
  await f.approve(TEST_RECORD_OWNER_UNION_ID)
  const [contract] = await f.contracts()
  assert.equal(contract.owner_id, f.buyerId)
  assert.equal(await loadVisibleContractRow(f.pool, contract.id, new Set(['super_admin']), 'another-admin'), null)
  assert.ok(await loadVisibleContractRow(f.pool, contract.id, new Set(['super_admin']), TEST_RECORD_OWNER_UNION_ID))
  const regular = await f.pool.query(`SELECT c.id FROM supplier_contracts c
    JOIN production_quotes pq ON pq.id=c.production_quote_id WHERE ${testRecordListSql('pq')}`)
  const ownTest = await f.pool.query(`SELECT c.id FROM supplier_contracts c
    JOIN production_quotes pq ON pq.id=c.production_quote_id WHERE ${testRecordListSql('pq', 'test')}`)
  assert.equal(regular.rowCount, 0)
  assert.equal(ownTest.rowCount, 1)
})

test('PostgreSQL current policy revocation leaves approval and history unchanged', isolated, async t => {
  const f = await fixture(t)
  await f.pool.query("UPDATE permission_policies SET effect='deny' WHERE action_key='labor.approve'")
  const before = await f.snapshot()
  await assert.rejects(f.approve(), /labor_action_forbidden/)
  assert.deepEqual(await f.snapshot(), before)
})

test('PostgreSQL deleted-production-source approval rejects without changing labor, version, audit or contracts', isolated, async t => {
  const f = await fixture(t)
  await f.pool.query('UPDATE production_quotes SET deleted_at=now() WHERE id=$1', [f.quoteId])
  const before = await f.snapshot()
  await assert.rejects(f.approve(), /invalid_labor_action/)
  assert.deepEqual(await f.snapshot(), before)
})

test('PostgreSQL contract insert constraint failure rolls back the real approval transaction', isolated, async t => {
  const f = await fixture(t)
  await f.pool.query('ALTER TABLE supplier_contracts ADD CONSTRAINT reject_test_contract CHECK (false)')
  const before = await f.snapshot()
  await assert.rejects(f.approve(), /reject_test_contract/)
  assert.deepEqual(await f.snapshot(), before)
  await f.pool.query('ALTER TABLE supplier_contracts DROP CONSTRAINT reject_test_contract')
  await f.approve()
  assert.equal((await f.contracts()).length, 1)
})

test('PostgreSQL downstream save failure also rolls back the newly created contract', isolated, async t => {
  const f = await fixture(t)
  await f.pool.query('ALTER TABLE labor_save_records ADD CONSTRAINT reject_test_save CHECK (false)')
  const before = await f.snapshot()
  await assert.rejects(f.approve(), /reject_test_save/)
  assert.deepEqual(await f.snapshot(), before)
})
