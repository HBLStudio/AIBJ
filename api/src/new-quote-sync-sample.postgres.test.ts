import assert from 'node:assert/strict'
import test from 'node:test'
import { inboundSampleFixture } from '../test-helpers/new-quote-sync-sample.js'
import { owner, postgresOnly, uuid } from '../test-helpers/labor-transfer-scope.js'
import { syncNewQuoteFromFeishu } from './new-quote-sync.js'

test('actual inbound sample matching uses the inserted target scope after direct and roster responsibility triggers', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  await f.pool.query(`INSERT INTO reference_records(id,category,payload) VALUES($1,'供应商花名册',$2)`,
    [uuid(650), { fields: { 供应商名称: '本人采购供应商', 采购员: owner } }])
  for (const [index, extra, marked, price, amount, plate] of [
    [0, {}, false, 11, 21, 3],
    [1, { 报价员: [{ id: owner }] }, true, 99, 109, 9],
    [2, { 采购员: [{ id: owner }] }, true, 99, 109, 9],
    [3, { 供应商: '本人采购供应商' }, true, 99, 109, 9],
    [4, { 报价员: [], 备份报价员: [{ id: owner }] }, true, 99, 109, 9],
  ] as const) {
    const id = await f.sync(`recInbound${index}`, f.fields(extra))
    const row = await f.state(id)
    assert.equal(row.payload.testRecordOwnerUnionId, marked ? owner : undefined)
    assert.equal(row.payload.source.design_sample_match?.production_quote_id, uuid(marked ? 105 : 104))
    assert.equal(Number(row.final_price), price)
    assert.equal(Number(row.final_amount), amount)
    assert.equal(Number(row.labor_amount), amount)
    assert.equal(Number(row.contract_amount), amount)
    assert.equal(Number(row.final_plate_fee), plate)
    assert.equal(row.supplier_name, marked ? '测试样品供应商' : '正式样品供应商')
    assert.equal(row.contract_supplier, row.supplier_name)
    assert.equal(row.snapshot.fields.工费, row.payload.fields.工费)
    assert.equal(row.contract_payload.fields.工费, row.payload.fields.工费)
    assert.deepEqual(row.payload.fields.数量, [40])
    assert.equal(row.payload.fields.下单数量, 40)
    assert.equal(row.detail_rows[0].id, `sample-${marked ? 105 : 104}`)
  }
})

test('actual inbound delayed formulas use linked production fallback while inheriting the persisted test scope', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  await f.pool.query(`INSERT INTO production_orders(id,feishu_record_id,sku,order_type,salesperson_union_id,payload)
    VALUES($1,'recInboundProduction','SAMPLE-MATCH','大货','on_transfer_design',$2)`,
  [uuid(651), { material: 'S925', testRecordOwnerUnionId: owner }])
  const fields = f.fields({ SKU: [], 业务员: [], 订单类型: [], 材质: [], 关联生产单: ['recInboundProduction'] })
  const id = await f.sync('recInboundDelayed', fields)
  const row = await f.state(id)
  assert.equal(row.payload.testRecordOwnerUnionId, owner)
  assert.equal(row.payload.source.design_sample_match?.production_quote_id, uuid(105))
  assert.equal(Number(row.final_price), 99)
  assert.deepEqual(row.payload.fields.订单类型, [])
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM jobs')).rows[0].n, 1)
})

test('actual inbound rolls back only the sample copy when its supplier would change the final target scope', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  await f.pool.query(`INSERT INTO reference_records(id,category,payload) VALUES($1,'供应商花名册',$2)`,
    [uuid(652), { fields: { 供应商名称: '正式样品供应商', 采购员: owner } }])
  const id = await f.sync('recInboundSupplierFlip', f.fields())
  const row = await f.state(id)
  assert.equal(row.payload.source.design_sample_match, undefined)
  assert.equal(row.payload.testRecordOwnerUnionId, undefined)
  assert.equal(row.supplier_name, '入站供应商')
  assert.equal(row.contract_supplier, '入站供应商')
  assert.equal(Number(row.final_amount), 7)
  assert.equal(row.final_price, null)
  assert.equal(row.final_plate_fee, null)
  assert.equal(row.detail_rows, null)
})

test('actual inbound without a same-scope sample keeps incoming zero and explicit clears', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  await f.pool.query('UPDATE production_quotes SET deleted_at=now() WHERE id=$1', [uuid(105)])
  const id = await f.sync('recInboundNoSample', f.fields({ 报价员: [{ id: owner }], 工费: 0, 修改供应商: '' }))
  const row = await f.state(id)
  assert.equal(row.payload.testRecordOwnerUnionId, owner)
  assert.equal(row.payload.source.design_sample_match, undefined)
  assert.equal(Number(row.final_amount), 0)
  assert.equal(Number(row.labor_amount), 0)
  assert.equal(row.payload.fields.修改供应商, '')
  assert.equal(row.final_price, null)
})

test('actual inbound keeps copied sample edits and pending local amounts across echoes and duplicate revisions', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  const incoming = f.fields()
  const id = await f.sync('recInboundEcho', incoming, '10')
  const first = await f.state(id)
  assert.equal(Number(first.final_price), 11)
  const changed = { ...first.payload, fields: { ...first.payload.fields, 工费: 18, 款式: '人工编辑款式', 修改供应商: '人工编辑供应商' } }
  await f.pool.query(`UPDATE production_quotes SET payload=$2,supplier_name='人工编辑供应商',final_amount=26,sync_status='pending' WHERE id=$1`, [id, changed])
  await f.pool.query(`UPDATE labor_fee_confirmations SET final_price=18,final_plate_fee=0,sync_status='pending' WHERE production_quote_id=$1`, [id])
  await f.pool.query(`UPDATE labor_detail_sets SET rows='[{"id":"manual-detail"}]' WHERE labor_fee_confirmation_id=$1`, [first.labor_id])
  await f.sync('recInboundEcho', f.fields({ 工费: 100 }), '11')
  const saved = await f.state(id)
  assert.equal(saved.payload.fields.工费, 18)
  assert.equal(saved.payload.fields.款式, '人工编辑款式')
  assert.equal(saved.payload.fields.修改供应商, '人工编辑供应商')
  assert.equal(saved.supplier_name, '人工编辑供应商')
  assert.equal(Number(saved.final_amount), 26)
  assert.equal(Number(saved.final_price), 18)
  assert.equal(Number(saved.final_plate_fee), 0)
  assert.equal(saved.detail_rows[0].id, 'manual-detail')
  assert.deepEqual(saved.payload.source.design_sample_match, first.payload.source.design_sample_match)
  assert.equal(await f.sync('recInboundEcho', f.fields({ 工费: 999 }), '11'), id)
  assert.deepEqual(await f.state(id), saved)
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM feishu_record_links')).rows[0].n, 1)
})

test('actual inbound rechecks a sample whose range changes during a real source row lock wait', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  const blocker = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await f.mark('production_quotes', uuid(104), blocker)
    const pending = f.sync('recInboundLockedSample', f.fields())
    await f.waitForLock()
    await blocker.query('COMMIT')
    const row = await f.state(await pending)
    assert.equal(row.payload.source.design_sample_match, undefined)
    assert.equal(Number(row.final_amount), 7)
    assert.equal(row.final_price, null)
    assert.equal(row.detail_rows, null)
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('actual inbound rolls back the full chain on downstream failure and retries once without duplicate sample details', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  await f.pool.query(`ALTER TABLE supplier_contracts ADD CONSTRAINT reject_sample_supplier CHECK(supplier_name <> '正式样品供应商')`)
  await assert.rejects(f.sync('recInboundRetry', f.fields()), /reject_sample_supplier/)
  assert.equal((await f.pool.query(`SELECT count(*)::int AS n FROM production_quotes WHERE feishu_record_id='recInboundRetry'`)).rows[0].n, 0)
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM feishu_record_links')).rows[0].n, 0)
  await f.pool.query('ALTER TABLE supplier_contracts DROP CONSTRAINT reject_sample_supplier')
  const id = await f.sync('recInboundRetry', f.fields())
  assert.equal(await f.sync('recInboundRetry', f.fields()), id)
  assert.equal(Number((await f.state(id)).final_price), 11)
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM labor_detail_sets WHERE labor_fee_confirmation_id=$1', [(await f.state(id)).labor_id])).rows[0].n, 1)
  const reads = f.requests.length
  await syncNewQuoteFromFeishu(f.pool, f.config, 'recInboundRetry', '2', 'deleted')
  assert.equal(f.requests.length, reads)
  assert.ok((await f.pool.query('SELECT deleted_at FROM production_quotes WHERE id=$1', [id])).rows[0].deleted_at)
})

test('actual inbound preserves zero sample amounts and fees without substituting incoming nonzero values', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  await f.pool.query(`UPDATE labor_fee_confirmations SET final_amount=0,final_price=0,final_plate_fee=0 WHERE id=$1`, [uuid(204)])
  const id = await f.sync('recInboundZeroSample', f.fields({ 工费: 777, 给供应商的版费: 888 }))
  const row = await f.state(id)
  assert.equal(Number(row.final_amount), 0)
  assert.equal(Number(row.final_price), 0)
  assert.equal(Number(row.final_plate_fee), 0)
  assert.equal(Number(row.labor_amount), 0)
  assert.equal(Number(row.contract_amount), 0)
  assert.equal(row.payload.source.design_sample_match?.production_quote_id, uuid(104))
})

test('actual inbound never rematches an existing increase copy and keeps its existing field and amount priorities', postgresOnly, async t => {
  const f = await inboundSampleFixture(t)
  const id = await f.sync('recInboundIncrease', f.fields({ SKU: 'NO-SAMPLE' }), '1')
  const first = await f.state(id)
  const payload = { ...first.payload, fields: { ...first.payload.fields, SKU: 'SAMPLE-MATCH', 工费: 18, 修改供应商: '涨价保留供应商' } }
  await f.pool.query(`UPDATE production_quotes SET source_production_quote_id=$2,payload=$3,supplier_name='涨价保留供应商',
    final_amount=26 WHERE id=$1`, [id, uuid(104), payload])
  await f.pool.query(`UPDATE labor_fee_confirmations SET final_price=18,final_plate_fee=0 WHERE production_quote_id=$1`, [id])
  await f.sync('recInboundIncrease', f.fields({ 工费: 20, 修改供应商: '', 供应商: '' }), '2')
  const row = await f.state(id)
  assert.equal(row.payload.source.design_sample_match, undefined)
  assert.equal(row.payload.fields.工费, 20)
  assert.equal(row.supplier_name, '涨价保留供应商')
  assert.equal(Number(row.final_amount), 20)
  assert.equal(Number(row.final_price), 18)
  assert.equal(Number(row.final_plate_fee), 0)
  assert.equal(row.detail_rows, null)
})
