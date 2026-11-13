import assert from 'node:assert/strict'
import test from 'node:test'
import { ensureLocalLaborRecord } from './local-labor-record.js'
import { findLatestDesignSampleLabor } from './design-sample-labor-match.js'
import { owner, other, postgresOnly, transferFixture, uuid } from '../test-helpers/labor-transfer-scope.js'

test('actual related-quote candidates and submissions isolate formal/test scopes and another administrator', postgresOnly, async t => {
  const f = await transferFixture(t)
  for (const [target, person, expected] of [[200, owner, 'rec-transfer-0'], [202, owner, 'rec-transfer-1'], [200, other, 'rec-transfer-0']] as const) {
    const response = await f.request(`${uuid(target)}/related-quote-candidates`, person)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().total, 1)
    assert.deepEqual(response.json().candidates.map((row: { recordId: string }) => row.recordId), [expected])
  }
  assert.equal((await f.request(`${uuid(202)}/related-quote-candidates`, other)).statusCode, 404)
  for (const [target, source] of [[200, 1], [202, 0]] as const) {
    const response = await f.request(`${uuid(target)}/related-quote`, owner, { quoteRecordId: `rec-transfer-${source}` })
    assert.equal(response.statusCode, 409, response.body)
  }
  const forbidden = await f.request(`${uuid(200)}/related-quote`, other, { quoteRecordId: 'rec-transfer-1' })
  assert.equal(forbidden.statusCode, 404, forbidden.body)
  for (const [target, person, source] of [[200, other, 0], [202, owner, 1]] as const) {
    const response = await f.request(`${uuid(target)}/related-quote`, person, { quoteRecordId: `rec-transfer-${source}` })
    assert.equal(response.statusCode, 200, response.body)
    const saved = await f.pool.query('SELECT payload FROM production_quotes WHERE id=$1', [uuid(target - 100)])
    assert.equal(saved.rows[0].payload.fields.关联报价ID, `rec-transfer-${source}`)
  }
})

test('actual labor sync candidates, previews, apply and batch preview require a single scope', postgresOnly, async t => {
  const f = await transferFixture(t)
  for (const [target, person, expected] of [[200, owner, [201]], [202, owner, [203]], [200, other, [201]]] as const) {
    const response = await f.request(`${uuid(target)}/sync-candidates?query=TRANSFER`, person)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().total, 1)
    assert.deepEqual(response.json().candidates.map((row: { localId: string }) => row.localId), expected.map(uuid))
  }
  for (const action of ['sync-preview', 'sync-apply']) {
    for (const [target, source] of [[200, 203], [202, 201]] as const) {
      const response = await f.request(`${uuid(target)}/${action}`, owner, { sourceRecordId: uuid(source) })
      assert.equal(response.statusCode, 409, response.body)
    }
    assert.equal((await f.request(`${uuid(200)}/${action}`, other, { sourceRecordId: uuid(203) })).statusCode, 404)
    for (const [target, source] of [[200, 201], [202, 203]] as const) {
      const response = await f.request(`${uuid(target)}/${action}`, owner, { sourceRecordId: uuid(source) })
      assert.equal(response.statusCode, 200, response.body)
    }
  }
  const mixed = await f.request('batch-sync/preview', owner, { recordIds: [uuid(200), uuid(202)] })
  assert.equal(mixed.statusCode, 409, mixed.body)
})

test('source marking committed during a real association lock wait prevents a cross-scope link', postgresOnly, async t => {
  const f = await transferFixture(t)
  const blocker = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await f.mark('quotes', uuid(300), blocker)
    const pending = Promise.resolve(f.request(`${uuid(200)}/related-quote`, owner, { quoteRecordId: 'rec-transfer-0' }))
    await f.waitForLock()
    await blocker.query('COMMIT')
    const response = await pending
    assert.equal(response.statusCode, 409, response.body)
    assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM labor_save_records')).rows[0].n, 0)
    assert.equal((await f.pool.query('SELECT payload FROM production_quotes WHERE id=$1', [uuid(100)])).rows[0].payload.fields.关联报价ID, undefined)
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('source marking committed during a real sync lock wait prevents all target writes', postgresOnly, async t => {
  const f = await transferFixture(t)
  const before = (await f.pool.query('SELECT payload FROM production_quotes WHERE id=$1', [uuid(100)])).rows[0].payload
  const blocker = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await f.mark('production_quotes', uuid(101), blocker)
    const pending = Promise.resolve(f.request(`${uuid(200)}/sync-apply`, owner, { sourceRecordId: uuid(201) }))
    await f.waitForLock()
    await blocker.query('COMMIT')
    const response = await pending
    assert.equal(response.statusCode, 409, response.body)
    assert.deepEqual((await f.pool.query('SELECT payload FROM production_quotes WHERE id=$1', [uuid(100)])).rows[0].payload, before)
    assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM labor_save_records')).rows[0].n, 0)
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('reader/editor roles do not grant job writes or another quoter assignment during scoped transfers', postgresOnly, async t => {
  const f = await transferFixture(t)
  for (const role of ['workspace_reader', 'workspace_editor']) {
    await f.assign(other, [role])
    assert.equal((await f.request(`${uuid(200)}/related-quote-candidates`, other)).statusCode, 403)
    assert.equal((await f.request(`${uuid(200)}/sync-preview`, other, { sourceRecordId: uuid(201) })).statusCode, 403)
    await f.assign(other, ['quoter', role])
    assert.equal((await f.request(`${uuid(200)}/related-quote-candidates`, other)).statusCode, 404)
    assert.equal((await f.request(`${uuid(200)}/sync-apply`, other, { sourceRecordId: uuid(201) })).statusCode, 404)
  }
})

test('automatic sample matching copies the matching scope into real local labor and contract rows', postgresOnly, async t => {
  const f = await transferFixture(t)
  await f.installBusinessTriggers()
  for (const [index, marked, expectedPrice] of [[0, false, '11.0000'], [1, true, '99.0000']] as const) {
    const payload = { material: 'S925', style: '吊坠', ...(marked ? { testRecordOwnerUnionId: owner } : {}) }
    await f.pool.query(`INSERT INTO production_orders(id,payload,salesperson_union_id,order_type) VALUES($1,$2,'on_transfer_design','大货')`, [uuid(400 + index), payload])
    const client = await f.pool.connect()
    try {
      await client.query('BEGIN')
      const result = await ensureLocalLaborRecord(client, {
        order: { id: uuid(400 + index), sku: 'SAMPLE-MATCH', orderType: '大货', handlerUnionId: null, salespersonUnionId: 'on_transfer_design', payload },
        supplierName: '正式供应商', quoterUnionId: 'on_transfer_worker', purchaserUnionId: null, purchaserName: null, needLaborConfirmation: true,
      })
      await client.query('COMMIT')
      const saved = (await f.pool.query(`SELECT pq.payload,l.final_price FROM production_quotes pq
        JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id WHERE pq.id=$1`, [result.productionQuoteId])).rows[0]
      assert.equal(Number(saved.final_price), Number(expectedPrice))
      assert.equal(saved.payload.source.design_sample_match.production_quote_id, uuid(marked ? 105 : 104))
      assert.equal(saved.payload.testRecordOwnerUnionId, marked ? owner : undefined)
    } finally { await client.query('ROLLBACK'); client.release() }
  }
})

test('sample scope changed while its real row lock is held is rechecked before copying', postgresOnly, async t => {
  const f = await transferFixture(t)
  await f.pool.query('UPDATE labor_fee_confirmations SET updated_at=now()+interval \'1 day\' WHERE id=$1', [uuid(204)])
  const blocker = await f.pool.connect()
  const reader = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await f.mark('production_quotes', uuid(104), blocker)
    await reader.query('BEGIN')
    const pending = findLatestDesignSampleLabor(reader, { sku: 'SAMPLE-MATCH', salespersonUnionId: 'on_transfer_design', orderType: '大货', material: 'S925', recordScope: 'regular' })
    await f.waitForLock()
    await blocker.query('COMMIT')
    assert.equal(await pending, null)
    await reader.query('COMMIT')
  } finally {
    await blocker.query('ROLLBACK'); await reader.query('ROLLBACK')
    blocker.release(); reader.release()
  }
})

test('authorized bookmarked labor details report the actual production quote scope without marked business fields', postgresOnly, async t => {
  const f = await transferFixture(t)
  for (const [target, person, status, scope] of [[200, owner, 200, 'regular'], [202, owner, 200, 'test'], [200, other, 200, 'regular'], [202, other, 404, undefined]] as const) {
    const response = await f.request(uuid(target), person)
    assert.equal(response.statusCode, status, response.body)
    assert.equal(response.json().recordScope, scope)
  }
})

test('detail-row sync source cannot bypass transfer isolation through copied notes', postgresOnly, async t => {
  const f = await transferFixture(t)
  const response = await f.app.inject({
    method: 'PUT', url: `/api/labor-fee-confirmations/${uuid(200)}/detail-rows`,
    headers: { cookie: `test_session=${owner}` }, payload: { rows: [], syncSourceRecordId: uuid(203) },
  })
  assert.equal(response.statusCode, 409, response.body)
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM labor_save_records')).rows[0].n, 0)
})

test('detail-row note transfer keeps job source visibility when an assigned quoter also has editor access', postgresOnly, async t => {
  const f = await transferFixture(t)
  await f.assign('on_transfer_worker', ['quoter', 'workspace_editor'])
  await f.pool.query('UPDATE production_quotes SET effective_quoter_union_id=$2 WHERE id=$1', [uuid(101), other])
  const response = await f.app.inject({
    method: 'PUT', url: `/api/labor-fee-confirmations/${uuid(200)}/detail-rows`,
    headers: { cookie: 'test_session=on_transfer_worker' }, payload: { rows: [], syncSourceRecordId: uuid(201) },
  })
  assert.equal(response.statusCode, 404, response.body)
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM labor_save_records')).rows[0].n, 0)
})

test('detail-row note transfer rechecks source marking after a real lock wait', postgresOnly, async t => {
  const f = await transferFixture(t)
  const before = (await f.pool.query('SELECT payload FROM production_quotes WHERE id=$1', [uuid(100)])).rows[0].payload
  const blocker = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await f.mark('production_quotes', uuid(101), blocker)
    const pending = Promise.resolve(f.app.inject({
      method: 'PUT', url: `/api/labor-fee-confirmations/${uuid(200)}/detail-rows`,
      headers: { cookie: `test_session=${owner}` }, payload: { rows: [], syncSourceRecordId: uuid(201) },
    }))
    await f.waitForLock()
    await blocker.query('COMMIT')
    const response = await pending
    assert.equal(response.statusCode, 409, response.body)
    assert.deepEqual((await f.pool.query('SELECT payload FROM production_quotes WHERE id=$1', [uuid(100)])).rows[0].payload, before)
    assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM labor_save_records')).rows[0].n, 0)
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('detail-row notes keep same-scope success and reject hidden tests for another administrator', postgresOnly, async t => {
  const f = await transferFixture(t)
  for (const [target, source, person, status] of [
    [200, 201, other, 200], [202, 203, owner, 200], [200, 203, other, 404], [202, 203, other, 404],
  ] as const) {
    const response = await f.app.inject({
      method: 'PUT', url: `/api/labor-fee-confirmations/${uuid(target)}/detail-rows`,
      headers: { cookie: `test_session=${person}` }, payload: { rows: [], syncSourceRecordId: uuid(source) },
    })
    assert.equal(response.statusCode, status, response.body)
  }
})

test('detail-row notes recheck job source visibility after reassignment during a real lock wait', postgresOnly, async t => {
  const f = await transferFixture(t)
  await f.assign('on_transfer_worker', ['quoter', 'workspace_editor'])
  const blocker = await f.pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('UPDATE production_quotes SET effective_quoter_union_id=$2 WHERE id=$1', [uuid(101), other])
    const pending = Promise.resolve(f.app.inject({
      method: 'PUT', url: `/api/labor-fee-confirmations/${uuid(200)}/detail-rows`,
      headers: { cookie: 'test_session=on_transfer_worker' }, payload: { rows: [], syncSourceRecordId: uuid(201) },
    }))
    await f.waitForLock()
    await blocker.query('COMMIT')
    const response = await pending
    assert.equal(response.statusCode, 404, response.body)
    assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM labor_save_records')).rows[0].n, 0)
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('a job role replaced by editor access during a transfer lock wait cannot finish the transfer', postgresOnly, async t => {
  for (const action of ['related-quote', 'sync-apply', 'detail-rows']) {
    const f = await transferFixture(t)
    const blocker = await f.pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query(action === 'related-quote' ? 'SELECT id FROM quotes WHERE id=$1 FOR UPDATE'
        : 'SELECT id FROM production_quotes WHERE id=$1 FOR UPDATE', [uuid(action === 'related-quote' ? 300 : 101)])
      const pending = Promise.resolve(action === 'detail-rows' ? f.app.inject({
        method: 'PUT', url: `/api/labor-fee-confirmations/${uuid(200)}/detail-rows`,
        headers: { cookie: `test_session=${other}` }, payload: { rows: [], syncSourceRecordId: uuid(201) },
      }) : f.request(`${uuid(200)}/${action}`, other,
        action === 'related-quote' ? { quoteRecordId: 'rec-transfer-0' } : { sourceRecordId: uuid(201) }))
      await f.waitForLock()
      await f.assign(other, ['workspace_editor'])
      await blocker.query('COMMIT')
      const response = await pending
      assert.equal(response.statusCode, 409, `${action}: ${response.body}`)
      assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM labor_save_records')).rows[0].n, 0)
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  }
})

test('actual responsible people and roster triggers choose test samples from the final newly inserted target scope', postgresOnly, async t => {
  const f = await transferFixture(t)
  await f.installBusinessTriggers()
  await f.pool.query(`INSERT INTO reference_records(id,category,payload) VALUES($1,'供应商花名册',$2)`,
    [uuid(600), { fields: { 供应商名称: '测试采购供应商', 采购员: owner } }])
  for (const [index, quoter, purchaser, supplier] of [
    [0, owner, null, '普通供应商'], [1, 'on_transfer_worker', owner, '普通供应商'],
    [2, 'on_transfer_worker', null, '测试采购供应商'],
  ] as const) {
    const payload = { material: 'S925', style: '吊坠' }
    await f.pool.query(`INSERT INTO production_orders(id,payload,salesperson_union_id,order_type)
      VALUES($1,$2,'on_transfer_design','大货')`, [uuid(410 + index), payload])
    const client = await f.pool.connect()
    try {
      await client.query('BEGIN')
      const result = await ensureLocalLaborRecord(client, {
        order: { id: uuid(410 + index), sku: 'SAMPLE-MATCH', orderType: '大货', handlerUnionId: null, salespersonUnionId: 'on_transfer_design', payload },
        supplierName: supplier, quoterUnionId: quoter, purchaserUnionId: purchaser, purchaserName: null, needLaborConfirmation: true,
      })
      await client.query('COMMIT')
      const row = (await f.pool.query(`SELECT pq.payload,l.final_price FROM production_quotes pq JOIN labor_fee_confirmations l
        ON l.production_quote_id=pq.id WHERE pq.id=$1`, [result.productionQuoteId])).rows[0]
      assert.equal(row.payload.testRecordOwnerUnionId, owner)
      assert.equal(row.payload.source.design_sample_match.production_quote_id, uuid(105))
      assert.equal(Number(row.final_price), 99)
    } finally { await client.query('ROLLBACK'); client.release() }
  }
})

test('a copied supplier that changes the final target scope rolls back the sample copy and keeps normal creation prices empty', postgresOnly, async t => {
  const f = await transferFixture(t)
  await f.installBusinessTriggers()
  await f.pool.query(`INSERT INTO reference_records(id,category,payload) VALUES($1,'供应商花名册',$2)`,
    [uuid(601), { fields: { 供应商名称: '样品测试采购供应商', 采购员: owner } }])
  await f.pool.query(`UPDATE production_quotes SET payload=jsonb_set(payload,'{fields,供应商}',$2::jsonb)
    WHERE id=$1`, [uuid(104), JSON.stringify('样品测试采购供应商')])
  const payload = { material: 'S925', style: '吊坠' }
  await f.pool.query(`INSERT INTO production_orders(id,payload,salesperson_union_id,order_type)
    VALUES($1,$2,'on_transfer_design','大货')`, [uuid(420), payload])
  const client = await f.pool.connect()
  try {
    await client.query('BEGIN')
    const result = await ensureLocalLaborRecord(client, {
      order: { id: uuid(420), sku: 'SAMPLE-MATCH', orderType: '大货', handlerUnionId: null, salespersonUnionId: 'on_transfer_design', payload },
      supplierName: '普通供应商', quoterUnionId: 'on_transfer_worker', purchaserUnionId: null, purchaserName: null, needLaborConfirmation: true,
    })
    await client.query('COMMIT')
    const row = (await f.pool.query(`SELECT pq.payload,pq.supplier_name,l.final_price FROM production_quotes pq
      JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id WHERE pq.id=$1`, [result.productionQuoteId])).rows[0]
    assert.equal(row.payload.source.design_sample_match, undefined)
    assert.equal(row.payload.testRecordOwnerUnionId, undefined)
    assert.equal(row.supplier_name, '普通供应商')
    assert.equal(row.final_price, null)
  } finally { await client.query('ROLLBACK'); client.release() }
})

test('no matching sample in the final target scope creates normally without copied prices or provenance', postgresOnly, async t => {
  const f = await transferFixture(t)
  await f.installBusinessTriggers()
  await f.pool.query('UPDATE production_quotes SET deleted_at=now() WHERE id=$1', [uuid(105)])
  const payload = { material: 'S925', style: '吊坠' }
  await f.pool.query(`INSERT INTO production_orders(id,payload,salesperson_union_id,order_type)
    VALUES($1,$2,'on_transfer_design','大货')`, [uuid(421), payload])
  const client = await f.pool.connect()
  try {
    await client.query('BEGIN')
    const result = await ensureLocalLaborRecord(client, {
      order: { id: uuid(421), sku: 'SAMPLE-MATCH', orderType: '大货', handlerUnionId: null, salespersonUnionId: 'on_transfer_design', payload },
      supplierName: '普通供应商', quoterUnionId: owner, purchaserUnionId: null, purchaserName: null, needLaborConfirmation: true,
    })
    await client.query('COMMIT')
    const row = (await f.pool.query(`SELECT pq.payload,l.final_price FROM production_quotes pq
      JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id WHERE pq.id=$1`, [result.productionQuoteId])).rows[0]
    assert.equal(row.payload.testRecordOwnerUnionId, owner)
    assert.equal(row.payload.source.design_sample_match, undefined)
    assert.equal(row.final_price, null)
  } finally { await client.query('ROLLBACK'); client.release() }
})
