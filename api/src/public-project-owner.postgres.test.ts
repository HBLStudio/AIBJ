import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { Pool } from 'pg'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { isTestRecord, TEST_RECORD_OWNER_UNION_ID as privateOwner } from '../../shared/test-records.js'
import { testRecordListSql, canAccessTestRecord } from './test-record-scope.js'
import { testRecordNotificationDeliverySql } from './test-record-notification-delivery.js'
import { quoteSyncSourceSnapshot, assertQuoteSyncSourceRange } from './quote-test-record-scope.js'

const connectionString = process.env.TEST_DATABASE_URL ?? (process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined)
const token = 'isolated-project-token-00000000000000'
const paths = { quote: '/api/public/v2/quotes', labor: '/api/public/v2/labor-fee-confirmations/design-dev-orders' }

test('migrated project creation: real routes, ownership, isolation, replay and provenance', { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname) && /^\/aibj_ci_[0-9a-f]{16}$/.test(target.pathname), 'only the disposable cluster is eligible')
  const pool = new Pool({ connectionString, max: 8, statement_timeout: 10000 })
  t.after(() => pool.end())
  const people = [privateOwner, 'on_project_owner_b', 'on_project_quoter', 'on_project_inactive', 'on_project_ungranted']
  for (const id of people) await pool.query('INSERT INTO users(name,feishu_union_id,is_active) VALUES($1,$2,$3)', [id === privateOwner ? '接口操作者兼负责人甲' : id, id, id !== 'on_project_inactive'])
  await pool.query(`INSERT INTO role_assignments(user_id,role_id,is_active)
    SELECT u.id,r.id,true FROM users u CROSS JOIN roles r WHERE (u.feishu_union_id=$1 AND r.code IN ('sales','design_dev','super_admin'))
      OR (u.feishu_union_id='on_project_quoter' AND r.code='design_dev')`, [privateOwner])
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: process.env.BUSINESS_DATA_DIR,
    PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'jewelry-ai', token, unionId: privateOwner }]),
    PUBLIC_PROJECT_OWNER_GRANTS: JSON.stringify([{ app: 'jewelry-ai', owners: [privateOwner, 'on_project_owner_b', 'on_project_inactive', 'on_project_unknown']
      .map(ownerUnionId => ({ ownerUnionId, laborQuoterUnionId: 'on_project_quoter' })) }]) })
  let afterCommit: (() => Promise<void>) | null = null
  const requestPool = { query: pool.query.bind(pool), connect: async () => {
    const client = await pool.connect()
    return { release: () => client.release(), query: async (sql: string, values?: unknown[]) => {
      const result = await client.query(sql, values)
      if (sql === 'COMMIT' && afterCommit) {
        const hook = afterCommit
        afterCommit = null
        await hook()
      }
      return result
    } }
  } } as unknown as Pool
  const app = await buildApp(config, requestPool)
  t.after(() => app.close())
  let serial = 0
  const quoteProduct = { sku: 'GSE20-TEST', description: '隔离业务', material: 'S925', style: '耳圈', customer: '隔离客户', imageFields: ['product'], cadImageFields: ['cad'] }
  async function post(kind: 'quote' | 'labor', options: { key?: string; owner?: string; scope?: string; context?: unknown; extras?: Array<[string, string]>;
    business?: Record<string, unknown>; image?: Uint8Array; legacy?: boolean; noContext?: boolean; noCad?: boolean } = {}) {
    const form = new FormData()
    if (!options.noContext) form.append('context', JSON.stringify(options.context ?? { contractVersion: 'project-owner-v1', ownerUnionId: options.owner ?? privateOwner,
      recordScope: options.scope ?? 'regular', sourceProjectId: 'isolated-project' }))
    const business = options.business ?? (kind === 'quote'
      ? { ...quoteProduct, cadImageFields: options.noCad ? [] : quoteProduct.cadImageFields }
      : { sku: 'HT20-TEST', orderType: '样品', productionRequirements: '隔离要求', orderQuantity: '0', unitPrice: '0', imageFields: ['product'], cadImageFields: ['cad'] })
    form.append(kind === 'quote' ? 'products' : 'orders', JSON.stringify([business]))
    for (const [name, value] of options.extras ?? []) form.append(name, value)
    for (const field of options.noCad ? ['product'] : ['product', 'cad']) form.append(field, new Blob([options.image ?? new Uint8Array(makePng(field === 'cad' ? 66 : 64, 64))], { type: 'image/png' }), `${field}.png`)
    const request = new Request('http://localhost', { method: 'POST', body: form })
    return app.inject({ method: 'POST', url: options.legacy ? paths[kind].replace('/v2', '') : paths[kind], headers: {
      authorization: `Bearer ${token}`, 'idempotency-key': options.key ?? `isolated-${++serial}`, 'content-type': request.headers.get('content-type')!,
    }, payload: Buffer.from(await request.arrayBuffer()) })
  }
  const counts = async () => (await pool.query(`SELECT (SELECT count(*) FROM quotes) q,(SELECT count(*) FROM production_quotes) pq,
    (SELECT count(*) FROM labor_fee_confirmations) l,(SELECT count(*) FROM public_business_creations) c,(SELECT count(*) FROM file_assets) f`)).rows[0]
  const saved: Record<string, { id: string; row: Record<string, unknown> }> = {}
  await t.test('both owners persist through both chains; actual quoter and actor remain separate', async () => {
    for (const kind of ['quote', 'labor'] as const) for (const owner of [privateOwner, 'on_project_owner_b']) {
      const key = `${kind}-${owner}`
      const response = await post(kind, { owner, key, noCad: kind === 'quote' && owner !== privateOwner })
      assert.equal(response.statusCode, 200, response.body)
      const receipt = response.json()
      assert.equal(receipt.contractVersion, 'project-owner-v1')
      assert.equal(receipt.records[0].ownerUnionId, owner)
      assert.equal(receipt.records[0].recordScope, 'regular')
      const id = receipt.records[0][kind === 'quote' ? 'localId' : 'orderId']
      const row = (await pool.query(kind === 'quote' ? 'SELECT * FROM quotes WHERE id=$1'
        : 'SELECT pq.*,l.owner_id,l.final_price FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id WHERE l.id=$1', [id])).rows[0]
      assert.equal(row.payload.fields.业务员[0].id, owner)
      assert.equal(isTestRecord(row), false)
      assert.ok(canAccessTestRecord(row, 'on_project_owner_b'))
      assert.equal(row.payload.testRecordOwnerUnionId, undefined)
      if (kind === 'labor') {
        assert.equal(row.effective_quoter_union_id, 'on_project_quoter')
        assert.equal(row.payload.fields.报价员[0].id, 'on_project_quoter')
        assert.equal(Number(row.final_price), 0)
        assert.equal(row.payload.fields.下单数量, 0)
        assert.equal(row.owner_id, (await pool.query("SELECT id FROM users WHERE feishu_union_id='on_project_quoter'")).rows[0].id)
      } else assert.equal(row.owner_id, (await pool.query('SELECT id FROM users WHERE feishu_union_id=$1', [owner])).rows[0].id)
      const registry = (await pool.query('SELECT * FROM public_business_creations WHERE entity_type=$1 AND idempotency_key=$2', [kind, key])).rows[0]
      assert.equal(registry.actor_union_id, privateOwner)
      assert.equal(registry.owner_union_id, owner)
      assert.equal(row.payload.trustedRegularCreation.creationId, registry.id)
      const audit = (await pool.query('SELECT actor_id FROM audit_logs WHERE entity_id=$1 AND action=$2', [id, kind === 'quote' ? 'quote.create' : 'labor.create'])).rows[0]
      assert.equal(audit.actor_id, (await pool.query('SELECT id FROM users WHERE feishu_union_id=$1', [privateOwner])).rows[0].id)
      saved[key] = { id, row }
    }
  })
  await t.test('quote CAD is authorized by the actual owner in v2 and by the credential identity in v1', async () => {
    const before = await counts()
    const wrongOwner = await post('quote', { owner: 'on_project_owner_b' })
    assert.equal(wrongOwner.statusCode, 403, wrongOwner.body)
    assert.equal(wrongOwner.json().error, 'quote_cad_upload_forbidden')
    const setDesignActive = (active: boolean) => pool.query(`UPDATE role_assignments ra SET is_active=$2 FROM users u, roles r
      WHERE ra.user_id=u.id AND ra.role_id=r.id AND u.feishu_union_id=$1 AND r.code='design_dev'`, [privateOwner, active])
    await setDesignActive(false)
    try {
      for (const options of [{}, { legacy: true, noContext: true }]) {
        const denied = await post('quote', options)
        assert.equal(denied.statusCode, 403, denied.body)
        assert.equal(denied.json().error, 'quote_cad_upload_forbidden')
      }
      assert.deepEqual(await counts(), before)
      const replay = await post('quote', { key: `quote-${privateOwner}` })
      assert.equal(replay.statusCode, 200, replay.body)
      assert.equal(replay.json().records[0].localId, saved[`quote-${privateOwner}`].id)
      assert.deepEqual(await counts(), before)
    } finally { await setDesignActive(true) }
    const legacy = await post('quote', { legacy: true, noContext: true })
    assert.equal(legacy.statusCode, 200, legacy.body)
    assert.equal(legacy.json().records[0].quote.cadImages[0].name, 'cad.png')
  })
  await t.test('Jewelry AI quote CAD reaches production and its final confirmation, with the original downloadable', async () => {
    const source = saved[`quote-${privateOwner}`]
    await pool.query("INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES('project-production-session',$1,'隔离人员',now()+interval '1 hour')", [privateOwner])
    await pool.query("UPDATE quotes SET status='approved' WHERE id=$1", [source.id])
    await pool.query('UPDATE users SET gray_enabled=true WHERE feishu_union_id=$1', [privateOwner])
    const headers = { cookie: `${config.AUTH_SESSION_COOKIE}=project-production-session` }
    const created = await (async () => {
      try {
        return await app.inject({ method: 'POST', url: `/api/quotes/${source.id}/production-orders`, headers,
          payload: { orderType: ['样品'], needsCadConfirmation: false, needsProductImages: false } })
      } finally { await pool.query('UPDATE users SET gray_enabled=false WHERE feishu_union_id=$1', [privateOwner]) }
    })()
    assert.ok([200, 201].includes(created.statusCode), created.body)
    const { orderId } = created.json()
    const order = (await pool.query('SELECT payload FROM production_orders WHERE id=$1', [orderId])).rows[0]
    const parent = source.row.payload as { fields: { CAD图: Array<{ asset_id: string }>; 产品图片: unknown[] } }
    assert.deepEqual(order.payload.cadImages, parent.fields.CAD图)
    assert.deepEqual(order.payload.finalConfirmationImages, parent.fields.CAD图)
    assert.notDeepEqual(order.payload.finalConfirmationImages, parent.fields.产品图片)
    const original = await app.inject({ url: `/api/production-workspace/${orderId}/images/${parent.fields.CAD图[0].asset_id}`, headers })
    assert.equal(original.statusCode, 200, original.body)
    assert.deepEqual(original.rawPayload, makePng(66, 64))
    const labor = saved['labor-on_project_owner_b']
    try {
      await pool.query('UPDATE production_quotes SET production_order_id=$2 WHERE id=$1', [labor.row.id, orderId])
      const laborUrl = `/api/labor-fee-confirmations/${labor.id}`
      const detail = await app.inject({ url: laborUrl, headers })
      assert.equal(detail.statusCode, 200, detail.body)
      assert.equal(detail.json().finalConfirmationImages[0].fileToken, parent.fields.CAD图[0].asset_id)
      const imageUrl = detail.json().finalConfirmationImages[0].url
      assert.deepEqual((await app.inject({ url: imageUrl, headers })).rawPayload, original.rawPayload)
      await pool.query("UPDATE production_orders SET payload=jsonb_set(payload,'{cadImages}','[]'::jsonb) WHERE id=$1", [orderId])
      const cleared = await app.inject({ url: laborUrl, headers })
      assert.equal(cleared.statusCode, 200, cleared.body)
      assert.deepEqual(cleared.json().finalConfirmationImages, [])
      assert.equal((await app.inject({ url: imageUrl, headers })).statusCode, 404)
    } finally {
      await pool.query('UPDATE production_quotes SET production_order_id=$2 WHERE id=$1', [labor.row.id, labor.row.production_order_id])
    }
  })
  await t.test('context, permissions and identity rejections have no saved business or files', async () => {
    for (const kind of ['quote', 'labor'] as const) {
      const before = await counts()
      for (const [options, status] of [[{ noContext: true }, 400], [{ context: {} }, 400], [{ scope: 'test' }, 400],
        [{ owner: 'on_project_ungranted' }, 403], [{ owner: 'on_project_unknown' }, 422], [{ owner: 'on_project_inactive' }, 422],
        [{ extras: [['context', '{}']] }, 400], [{ context: { contractVersion: 'old' } }, 400],
        [{ extras: [['unknown', 'value']] }, 400], [{ legacy: true }, 400]] as const) {
        const response = await post(kind, options as never)
        assert.equal(response.statusCode, status, response.body)
      }
      assert.deepEqual(await counts(), before)
    }
  })
  await t.test('same key concurrent/replayed requests return one actual result and conflicts add none', async () => {
    for (const kind of ['quote', 'labor'] as const) {
      const key = `concurrent-${kind}`
      const responses = await Promise.all([post(kind, { key }), post(kind, { key })])
      for (const response of responses) assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(responses[0].json().records, responses[1].json().records)
      const before = await counts()
      const replay = await post(kind, { key })
      assert.deepEqual(replay.json().records, responses[0].json().records)
      for (const options of [{ owner: 'on_project_owner_b' }, { image: new Uint8Array(makePng(65, 64)) },
        { business: kind === 'quote' ? { sku: 'GSE20-TEST', description: 'changed', material: 'S925', style: '耳圈', customer: '隔离客户', imageFields: ['product'], cadImageFields: ['cad'] }
          : { sku: 'HT20-TEST', orderType: '大货', orderQuantity: '1', imageFields: ['product'], cadImageFields: ['cad'] } },
        { context: { contractVersion: 'project-owner-v1', ownerUnionId: privateOwner, recordScope: 'regular', sourceProjectId: 'changed' } }]) {
        const conflict = await post(kind, { key, ...options })
        assert.equal(conflict.statusCode, 409, conflict.body)
      }
      assert.deepEqual(await counts(), before)
      const read = await app.inject({ url: `/api/public/v2/creation-receipts/${kind}`, headers: { authorization: `Bearer ${token}`, 'idempotency-key': key } })
      assert.equal(read.statusCode, 200, read.body)
      assert.deepEqual(read.json().records, responses[0].json().records)
      const missing = await app.inject({ url: `/api/public/v2/creation-receipts/${kind}`, headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'never-sent' } })
      assert.equal(missing.statusCode, 404)
      assert.deepEqual(await counts(), before, 'read-only lookup must not claim or create')
    }
  })
  await t.test('strict business and image references reject malformed requests before business writes', async () => {
    const before = await counts()
    for (const kind of ['quote', 'labor'] as const) {
      const base = kind === 'quote' ? { sku: 'GSE', description: '隔离', material: 'S925', style: '耳圈', customer: '隔离' }
        : { sku: 'HT', orderType: '样品' }
      for (const changes of [{ unknown: 'must reject', imageFields: ['product'], cadImageFields: ['cad'] },
        { imageFields: ['product', 'product'], cadImageFields: ['cad'] }, { imageFields: ['missing'], cadImageFields: ['cad'] },
        { imageFields: ['product'], cadImageFields: [] }]) {
        assert.equal((await post(kind, { business: { ...base, ...changes } })).statusCode, 400)
      }
    }
    assert.deepEqual(await counts(), before)
  })
  await t.test('legacy declarations cannot occupy the new application key namespace', async () => {
    for (const kind of ['quote', 'labor'] as const) {
      const key = `namespace-${kind}`
      const oldKey = `public-v2:${kind}:${createHash('sha256').update(JSON.stringify(['jewelry-ai', key])).digest('hex')}`
      const table = kind === 'quote' ? 'quote_creation_requests' : 'design_dev_order_requests'
      await pool.query(`INSERT INTO ${table}(idempotency_key,owner_union_id,request_fingerprint) VALUES($1,'legacy-owner','legacy-content')`, [oldKey])
      const response = await post(kind, { key })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal((await pool.query(`SELECT owner_union_id FROM ${table} WHERE idempotency_key=$1`, [oldKey])).rows[0].owner_union_id, 'legacy-owner')
    }
  })
  await t.test('post-commit revocation is reported as unconfirmed, never as a zero-write rejection', async () => {
    for (const kind of ['quote', 'labor'] as const) {
      afterCommit = async () => { await pool.query("UPDATE users SET is_active=false WHERE feishu_union_id='on_project_owner_b'") }
      try {
        const response = await post(kind, { owner: 'on_project_owner_b', key: `post-commit-revoke-${kind}`, noCad: kind === 'quote' })
        assert.equal(response.statusCode, 500, response.body)
        assert.equal(response.json().error, 'public_creation_result_unconfirmed')
        assert.equal((await pool.query('SELECT id FROM public_business_creations WHERE entity_type=$1 AND idempotency_key=$2', [kind, `post-commit-revoke-${kind}`])).rowCount, 1)
      } finally { afterCommit = null; await pool.query("UPDATE users SET is_active=true WHERE feishu_union_id='on_project_owner_b'") }
    }
  })
  await t.test('commit acknowledgement loss preserves registered files and same-key lookup recovers the actual result', async () => {
    for (const kind of ['quote', 'labor'] as const) {
      const key = `commit-lost-${kind}`
      afterCommit = async () => { throw new Error('simulated_commit_acknowledgement_lost') }
      const response = await post(kind, { key })
      assert.equal(response.statusCode, 500, response.body)
      const read = await app.inject({ url: `/api/public/v2/creation-receipts/${kind}`, headers: { authorization: `Bearer ${token}`, 'idempotency-key': key } })
      assert.equal(read.statusCode, 200, read.body)
      const root = (await pool.query(kind === 'quote'
        ? 'SELECT q.payload FROM quotes q JOIN public_business_creations c ON c.entity_id=q.id WHERE c.entity_type=$1 AND c.idempotency_key=$2'
        : 'SELECT pq.payload FROM production_quotes pq JOIN public_business_creations c ON c.entity_id=pq.id WHERE c.entity_type=$1 AND c.idempotency_key=$2', [kind, key])).rows[0]
      const fields = root.payload.fields
      for (const image of [...(fields.产品图片 ?? fields.产品图), ...fields.CAD图]) {
        const asset = (await pool.query('SELECT storage_path FROM file_assets WHERE id=$1', [image.asset_id])).rows[0]
        assert.ok((await fs.stat(path.resolve(config.BUSINESS_DATA_DIR, asset.storage_path))).size > 0)
      }
      const replay = await post(kind, { key })
      assert.equal(replay.statusCode, 200, replay.body)
      assert.deepEqual(replay.json().records, read.json().records)
    }
  })
  await t.test('normal synchronized person shapes keep the same persisted receipt owner', async () => {
    const source = saved['quote-on_project_owner_b']
    const original = source.row.payload
    try {
      for (const person of [[{ id: 'on_project_owner_b' }], [{ union_id: 'on_project_owner_b' }], { users: [{ id: 'on_project_owner_b' }] }]) {
        await pool.query("UPDATE quotes SET payload=jsonb_set(payload,'{fields,业务员}',$2::jsonb) WHERE id=$1", [source.id, JSON.stringify(person)])
        const read = await app.inject({ url: '/api/public/v2/creation-receipts/quote', headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'quote-on_project_owner_b' } })
        assert.equal(read.statusCode, 200, read.body)
        assert.equal(read.json().records[0].ownerUnionId, 'on_project_owner_b')
      }
    } finally { await pool.query('UPDATE quotes SET payload=$2 WHERE id=$1', [source.id, original]) }
  })
  await t.test('current authorization is checked again on replay and read-only lookup', async () => {
    const before = await counts()
    await pool.query("UPDATE users SET is_active=false WHERE feishu_union_id='on_project_owner_b'")
    try {
      for (const kind of ['quote', 'labor'] as const) {
        const response = await post(kind, { key: `${kind}-on_project_owner_b`, owner: 'on_project_owner_b' })
        assert.equal(response.statusCode, 422, response.body)
        const read = await app.inject({ url: `/api/public/v2/creation-receipts/${kind}`, headers: { authorization: `Bearer ${token}`, 'idempotency-key': `${kind}-on_project_owner_b` } })
        assert.equal(read.statusCode, 422, read.body)
      }
    } finally { await pool.query("UPDATE users SET is_active=true WHERE feishu_union_id='on_project_owner_b'") }
    assert.deepEqual(await counts(), before)
  })
  await t.test('revocation while waiting for the personnel lock prevents a new business write', async () => {
    const before = await counts()
    const lock = await pool.connect()
    await lock.query('BEGIN')
    await lock.query("SELECT id FROM users WHERE feishu_union_id='on_project_owner_b' FOR UPDATE")
    const waiting = post('quote', { owner: 'on_project_owner_b', key: 'revoke-in-flight' })
    // Wait for the real request to reach the user's share-lock; no fixed timing assumption.
    try {
      let blocked = false
      for (let attempt = 0; attempt < 100; attempt++) {
        await lock.query('SELECT pg_stat_clear_snapshot()')
        blocked = (await lock.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT id, feishu_union_id, name FROM users%'")).rowCount! > 0
        if (blocked) break
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      assert.ok(blocked, 'request must actually wait on the personnel lock')
      await lock.query("UPDATE users SET is_active=false WHERE feishu_union_id='on_project_owner_b'")
      await lock.query('COMMIT')
      const rejected = await waiting
      assert.equal(rejected.statusCode, 422, rejected.body)
    } finally {
      await lock.query('ROLLBACK')
      lock.release()
      await pool.query("UPDATE users SET is_active=true WHERE feishu_union_id='on_project_owner_b'")
      await waiting
    }
    assert.deepEqual(await counts(), before)
  })
  await t.test('ordinary spoof/copy remains private, old marks win, and late registry cannot change an old record', async () => {
    const source = saved[`quote-${privateOwner}`]
    assert.ok(source)
    const ordinary = (await pool.query('INSERT INTO quotes(owner_id,payload) SELECT owner_id,payload FROM quotes WHERE id=$1 RETURNING *', [source.id])).rows[0]
    assert.equal(isTestRecord(ordinary), true)
    assert.equal(ordinary.payload.trustedRegularCreation, undefined)
    await assert.rejects(pool.query(`INSERT INTO public_business_creations(id,app,contract_version,entity_type,entity_id,owner_union_id,actor_union_id,source_project_id,idempotency_key,request_fingerprint)
      VALUES($1,'jewelry-ai','project-owner-v1','quote',$2,$3,$3,'old','late','late')`, [randomUUID(), ordinary.id, privateOwner]), /requires_new_record/)
    const protectedRow = (await pool.query('UPDATE quotes SET payload=$2 WHERE id=$1 RETURNING *', [ordinary.id, source.row.payload])).rows[0]
    assert.equal(isTestRecord(protectedRow), true)
    assert.equal(protectedRow.payload.trustedRegularCreation, undefined)
    const register = (await pool.query('SELECT id FROM public_business_creations LIMIT 1')).rows[0].id
    await assert.rejects(pool.query('DELETE FROM public_business_creations WHERE id=$1', [register]), /immutable/)
  })
  await t.test('explicit downstream links inherit regular proof, test links retain priority, snapshots verify their live source', async () => {
    const source = saved[`quote-${privateOwner}`]
    const order = (await pool.query(`INSERT INTO production_orders(quote_id,quote_version,create_method,order_type,salesperson_union_id,payload)
      VALUES($1,1,'manual','样品',$2,'{}') RETURNING *`, [source.id, privateOwner])).rows[0]
    assert.equal(isTestRecord(order), false)
    const pq = (await pool.query(`INSERT INTO production_quotes(source_base_token,source_table_id,production_order_id,effective_quoter_union_id,payload)
      VALUES('isolated','isolated',$1,$2,'{}') RETURNING *`, [order.id, privateOwner])).rows[0]
    assert.equal(isTestRecord(pq), false)
    const fields = (source.row.payload as { fields: Record<string, unknown> }).fields
    const snapshot = quoteSyncSourceSnapshot(fields, 'regular', source.row)
    await assertQuoteSyncSourceRange(pool, { unionId: 'on_project_owner_b', source_quote_id: source.id, source_labor_id: null, source_fields: snapshot })
    await assert.rejects(assertQuoteSyncSourceRange(pool, { unionId: 'on_project_owner_b', source_quote_id: source.id, source_labor_id: null, source_fields: fields }), /scope_mismatch/)
    await pool.query('UPDATE quotes SET payload=payload || jsonb_build_object(\'testRecordOwnerUnionId\',$2::text) WHERE id=$1', [source.id, privateOwner])
    const markedOrder = (await pool.query('SELECT * FROM production_orders WHERE id=$1', [order.id])).rows[0]
    const markedPq = (await pool.query('SELECT * FROM production_quotes WHERE id=$1', [pq.id])).rows[0]
    assert.equal(isTestRecord(markedOrder), true)
    assert.equal(isTestRecord(markedPq), true)
    await assert.rejects(assertQuoteSyncSourceRange(pool, { unionId: 'on_project_owner_b', source_quote_id: source.id, source_labor_id: null, source_fields: snapshot }), /quote_not_found/)
  })
  await t.test('design owner quotes their own labor without changing the default reviewer for quotes', async () => {
    const owner = 'on_project_quoter'
    const reviewer = 'on_project_quote_reviewer'
    const key = 'design-owner-labor'
    const originalGrants = config.PUBLIC_PROJECT_OWNER_GRANTS!
    const grants = JSON.parse(originalGrants)
    await pool.query('INSERT INTO users(name,feishu_union_id,is_active) VALUES ($1,$1,true)', [reviewer])
    await pool.query(`INSERT INTO role_assignments(user_id,role_id,is_active)
      SELECT u.id,r.id,true FROM users u CROSS JOIN roles r WHERE u.feishu_union_id=$1 AND r.code='quoter'`, [reviewer])
    await pool.query('UPDATE users SET default_quoter_union_id=$1 WHERE feishu_union_id=$2', [reviewer, owner])
    const grant = { ownerUnionId: owner, laborQuoterUnionId: undefined as string | undefined }
    grants[0].owners.push(grant)
    try {
      config.PUBLIC_PROJECT_OWNER_GRANTS = JSON.stringify(grants)
      const quote = await post('quote', { owner, key: 'design-owner-quote' })
      assert.equal(quote.statusCode, 200, quote.body)
      const before = await counts()
      const blocked = await post('labor', { owner, key })
      assert.equal(blocked.statusCode, 403)
      assert.equal(blocked.json().error, 'labor_quoter_not_configured')
      assert.deepEqual(await counts(), before)
      grant.laborQuoterUnionId = owner
      config.PUBLIC_PROJECT_OWNER_GRANTS = JSON.stringify(grants)
      const labor = await post('labor', { owner, key })
      assert.equal(labor.statusCode, 200, labor.body)
      const record = labor.json().records[0]
      assert.equal(record.ownerUnionId, owner)
      assert.equal(record.quoterUnionId, owner)
      const savedLabor = (await pool.query(`SELECT pq.payload, pq.primary_quoter_union_id, pq.effective_quoter_union_id, u.feishu_union_id
        FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id=l.production_quote_id
        JOIN users u ON u.id=l.owner_id WHERE l.id=$1`, [record.orderId])).rows[0]
      assert.equal(savedLabor.payload.fields.业务员[0].id, owner)
      assert.equal(savedLabor.payload.fields.报价员[0].id, owner)
      assert.equal(savedLabor.primary_quoter_union_id, owner)
      assert.equal(savedLabor.effective_quoter_union_id, owner)
      assert.equal(savedLabor.feishu_union_id, owner)
      const savedQuote = (await pool.query(`SELECT q.payload,u.default_quoter_union_id FROM quotes q
        JOIN users u ON u.id=q.owner_id WHERE q.id=$1`, [quote.json().records[0].localId])).rows[0]
      assert.equal(savedQuote.payload.fields.业务员[0].id, owner)
      assert.equal(savedQuote.payload.fields.报价员, undefined)
      assert.equal(savedQuote.default_quoter_union_id, reviewer)
      const after = await counts()
      const replay = await post('labor', { owner, key })
      assert.equal(replay.statusCode, 200, replay.body)
      assert.equal(replay.json().records[0].orderId, record.orderId)
      assert.deepEqual(await counts(), after)
    } finally {
      config.PUBLIC_PROJECT_OWNER_GRANTS = originalGrants
    }
  })
  await t.test('real list/detail and notification scope use saved regular/test boundaries', async () => {
    await pool.query("INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES('project-test-session',$1,'隔离人员',now()+interval '1 hour')", [privateOwner])
    const quote = saved['quote-on_project_owner_b']
    const detail = await app.inject({ url: `/api/quotes/${quote.id}`, headers: { cookie: `${config.AUTH_SESSION_COOKIE}=project-test-session` } })
    assert.equal(detail.statusCode, 200, detail.body)
    assert.equal(detail.json().recordScope, 'regular')
    const list = await app.inject({ url: '/api/quotes?search=GSE20-TEST', headers: { cookie: `${config.AUTH_SESSION_COOKIE}=project-test-session` } })
    assert.equal(list.statusCode, 200, list.body)
    assert.ok(list.json().quotes.some((row: { localId: string }) => row.localId === quote.id))
    assert.ok(!list.json().quotes.some((row: { localId: string }) => row.localId === saved[`quote-${privateOwner}`].id))
    assert.equal(list.json().total, Number((await pool.query(`SELECT count(*) FROM quotes q WHERE ${testRecordListSql('q')}`)).rows[0].count))
    const visible = await pool.query(`SELECT q.id FROM quotes q WHERE ${testRecordListSql('q')}`)
    assert.ok(visible.rows.some(row => row.id === quote.id))
    const hidden = await pool.query(`SELECT q.id FROM quotes q WHERE ${testRecordListSql('q', 'test')}`)
    assert.ok(!hidden.rows.some(row => row.id === quote.id))
    const labor = saved[`labor-${privateOwner}`]
    const laborDetail = await app.inject({ url: `/api/labor-fee-confirmations/${labor.id}`, headers: { cookie: `${config.AUTH_SESSION_COOKIE}=project-test-session` } })
    assert.equal(laborDetail.statusCode, 200, laborDetail.body)
    const laborList = await app.inject({ url: '/api/labor-fee-confirmations?search=HT20-TEST', headers: { cookie: `${config.AUTH_SESSION_COOKIE}=project-test-session` } })
    assert.equal(laborList.statusCode, 200, laborList.body)
    const matchingLabor = await pool.query(`SELECT count(*) FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id=l.production_quote_id
      WHERE pq.payload #>> '{fields,SKU}'='HT20-TEST' AND ${testRecordListSql('pq')}`)
    assert.equal(laborList.json().total, Number(matchingLabor.rows[0].count))
    // Contract visibility retains its existing approved-labor gate.
    await pool.query("UPDATE production_quotes SET labor_status='审核通过' WHERE id=$1", [labor.row.id])
    const contract = (await pool.query('SELECT id FROM supplier_contracts WHERE production_quote_id=$1', [labor.row.id])).rows[0]
    const contractDetail = await app.inject({ url: `/api/supplier-contracts/${contract.id}`, headers: { cookie: `${config.AUTH_SESSION_COOKIE}=project-test-session` } })
    assert.equal(contractDetail.statusCode, 200, contractDetail.body)
    const notice = (await pool.query(`INSERT INTO notifications(recipient_union_id,notification_type,title,entity_type,entity_id)
      VALUES('on_project_owner_b','quote.status','隔离通知','quote',$1) RETURNING id`, [quote.id])).rows[0]
    const deliverable = await pool.query(`SELECT n.id FROM notifications n WHERE n.id=$1 AND ${testRecordNotificationDeliverySql('n')}`, [notice.id])
    assert.equal(deliverable.rowCount, 1)
    const marked = saved[`quote-${privateOwner}`]
    await pool.query('UPDATE notifications SET entity_id=$2 WHERE id=$1', [notice.id, marked.id])
    assert.equal((await pool.query(`SELECT n.id FROM notifications n WHERE n.id=$1 AND ${testRecordNotificationDeliverySql('n')}`, [notice.id])).rowCount, 0)
  })
  await t.test('actual increase-labor entry keeps trusted regular and ordinary test chains separate', async () => {
    for (const owner of [privateOwner, 'on_project_owner_b']) {
      const source = saved[`labor-${owner}`]
      await pool.query("UPDATE production_quotes SET labor_status='审核通过' WHERE id=$1", [source.row.id])
      const response = await app.inject({ method: 'POST', url: `/api/labor-fee-confirmations/${source.id}/actions`,
        headers: { cookie: `${config.AUTH_SESSION_COOKIE}=project-test-session` }, payload: { action: 'increase_labor' } })
      assert.equal(response.statusCode, 200, response.body)
      const next = (await pool.query('SELECT * FROM production_quotes WHERE id=$1', [response.json().productionQuoteId])).rows[0]
      const order = (await pool.query('SELECT * FROM production_orders WHERE id=$1', [next.production_order_id])).rows[0]
      assert.equal(isTestRecord(order), false, 'price-increase production must inherit its actual labor source')
      assert.equal(isTestRecord(next), false)
      // An explicit later test mark must still propagate through the new source edge.
      await pool.query("UPDATE production_quotes SET payload=payload || jsonb_build_object('testRecordOwnerUnionId',$2::text) WHERE id=$1", [source.row.id, privateOwner])
      assert.equal(isTestRecord((await pool.query('SELECT * FROM production_orders WHERE id=$1', [order.id])).rows[0]), true)
      assert.equal(isTestRecord((await pool.query('SELECT * FROM production_quotes WHERE id=$1', [next.id])).rows[0]), true)
    }
  })
})
