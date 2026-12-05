import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { Pool } from 'pg'
import sharp from 'sharp'
import { loadConfig } from '../shared/config.js'
import { nextPurchaseBatchNo } from '../api/src/contract-export-commit.js'
import { registerSupplierCollaborationRoutes } from '../api/src/supplier-collaboration-routes.js'
import { dispatchSupplierCollaborationOutbox, enqueueCollaborationFollowerUpdates, enqueueSupplierCollaborationEvent, loadCollaborationConfig, sha256Hex, signCollaborationRequest } from '../api/src/supplier-collaboration-outbox.js'
import { pushCollaborationPersonnel } from '../api/src/supplier-collaboration-personnel.js'

const url = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid/invalid')
if (process.env.AIBJ_TEST_MODE !== '1' || process.env.NODE_ENV !== 'test' || url.hostname !== '127.0.0.1'
  || !/^\/aibj_ci_[a-f0-9]{16}$/.test(url.pathname) || !/^ci_[a-f0-9]{16}$/.test(url.username) || !process.env.BUSINESS_DATA_DIR) {
  throw new Error('Owned disposable test database required')
}
const config = loadConfig({ ...process.env, AUTH_SESSION_COOKIE: 'isolated_session', SUPPLIER_COLLABORATION_ENV: '测试',
  SUPPLIER_COLLABORATION_DATA_SCOPE: '正式业务', SUPPLIER_COLLABORATION_SNAPSHOT_V2: 'true',
  SUPPLIER_COLLABORATION_KEY_ID: 'isolated-aibj', SUPPLIER_COLLABORATION_SECRET: 'discardable-supplier-isolation-secret', SUPPLIER_COLLABORATION_BASE_URL: 'http://127.0.0.1:1' })
const collaboration = loadCollaborationConfig(config)!
const pool = new Pool({ connectionString: url.href, statement_timeout: 15000 })
const app = Fastify()
const buyer = 'on_isolated_srm_buyer'
const supplier = '隔离验收供应商'
const contractId = randomUUID()
const quoteId = randomUUID()
const productionId = randomUUID()
const assetId = randomUUID()
const productId = randomUUID()
const sessionId = randomUUID()
const auth = { cookie: `isolated_session=${sessionId}` }
const base = '/api/integrations/supplier-collaboration'
const bmp = Buffer.alloc(58)
bmp.write('BM')
bmp.writeUInt32LE(bmp.length, 2)
bmp.writeUInt32LE(54, 10)
bmp.writeUInt32LE(40, 14)
bmp.writeInt32LE(1, 18)
bmp.writeInt32LE(1, 22)
bmp.writeUInt16LE(1, 26)
bmp.writeUInt16LE(24, 28)
bmp[56] = 255

try {
  const allocations = await Promise.all(Array.from({ length: 4 }, async () => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const value = await nextPurchaseBatchNo(client, new Date('2026-12-02T04:00:00.000Z'))
      await client.query('COMMIT')
      return value
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally { client.release() }
  }))
  assert.deepEqual([...allocations].sort(), ['26120201', '26120202', '26120203', '26120204'])
  const rollbackClient = await pool.connect()
  let rolledBackBatch: string
  try {
    await rollbackClient.query('BEGIN')
    rolledBackBatch = await nextPurchaseBatchNo(rollbackClient, new Date('2026-12-02T04:00:00.000Z'))
    await rollbackClient.query('ROLLBACK')
  } finally { rollbackClient.release() }
  const afterRollbackClient = await pool.connect()
  try {
    await afterRollbackClient.query('BEGIN')
    assert.equal(await nextPurchaseBatchNo(afterRollbackClient, new Date('2026-12-02T04:00:00.000Z')), rolledBackBatch!)
    await afterRollbackClient.query('ROLLBACK')
  } finally { afterRollbackClient.release() }

  const admin = (await pool.query('INSERT INTO users(feishu_union_id,name) VALUES($1,$2) RETURNING id', [buyer, '隔离采购'])).rows[0]
  await pool.query("INSERT INTO role_assignments(user_id,role_id) SELECT $1,id FROM roles WHERE code='super_admin'", [admin.id])
  await pool.query("INSERT INTO role_assignments(user_id,role_id) SELECT $1,id FROM roles WHERE code='purchaser'", [admin.id])
  await pool.query("INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES($1,$2,'隔离采购',now()+interval '1 hour')", [sessionId, buyer])
  const rosterPayload = { fields: { 供应商名称: supplier, 采购员: buyer } }
  const roster = (await pool.query("INSERT INTO reference_records(category, payload) VALUES('供应商花名册',$1) RETURNING supplier_code", [rosterPayload])).rows[0]
  await pool.query("INSERT INTO reference_records(category, payload,deleted_at) VALUES('供应商花名册',$1,now())", [rosterPayload])
  await mkdir(config.BUSINESS_DATA_DIR, { recursive: true })
  await writeFile(path.join(config.BUSINESS_DATA_DIR, 'isolated.bmp'), bmp)
  await pool.query(`INSERT INTO file_assets (id,storage_path,content_type,original_name,byte_size,sha256,access_scope)
    VALUES ($1,'isolated.bmp','image/bmp','isolated.bmp',$2,$3,'contract_export')`, [assetId,bmp.length,sha256Hex(bmp)])
  const product = await sharp({ create: { width: 2, height: 1, channels: 3, background: 'white' } }).png().toBuffer()
  await writeFile(path.join(config.BUSINESS_DATA_DIR, 'isolated-product.png'), product)
  await pool.query(`INSERT INTO file_assets (id,storage_path,content_type,original_name,byte_size,sha256,access_scope)
    VALUES ($1,'isolated-product.png','image/png','isolated-product.png',$2,$3,'contract_export')`, [productId,product.length,sha256Hex(product)])
  await pool.query('INSERT INTO production_orders(id,payload) VALUES($1,$2)', [productionId, {
    designSourceSync: true, cadImages: [{ asset_id: assetId }], productImages: [{ asset_id: productId }],
  }])
  await pool.query(`INSERT INTO production_quotes(id,source_base_token,source_table_id,payload,production_order_id,purchaser_union_id,supplier_name,labor_status,contract_status)
    VALUES($1,'isolated','local',$2,$3,$4,$5,'审核通过','已下发')`, [quoteId, { fields: { 订单类型: '样品', 材质: '黄铜', SKU: 'TEST-SRM', 下单数量: '1' }, source: { origin: 'local_production_order' } }, productionId, buyer, supplier])
  await pool.query("INSERT INTO supplier_contracts(id,production_quote_id,status,payload,supplier_name) VALUES($1,$2,'已下发','{}',$3)", [contractId, quoteId, supplier])
  const issueArchiveId = randomUUID()
  await pool.query(`INSERT INTO contract_export_records(id,file_name,record_count,exported_at,purchase_batch_no)
    VALUES($1,'隔离下发.xlsx',1,'2026-12-01T04:00:00Z','26120107')`, [issueArchiveId])
  await pool.query(`INSERT INTO contract_export_items(export_id,contract_id,production_quote_id,previous_status,next_status)
    VALUES($1,$2,$3,'未下发','已下发')`, [issueArchiveId, contractId, quoteId])
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const legacy = { ...config, SUPPLIER_COLLABORATION_SNAPSHOT_V2: 'false' as const }
    const initial = await enqueueSupplierCollaborationEvent(client, { contractId, env: '测试', eventType: '首次下发', config: legacy })
    assert.ok(initial && !initial.skipped)
    assert.equal(initial.payload.合同快照.采购批次号, '26120107')
    assert.equal(initial.payload.合同快照.采购员飞书统一身份, '')
    assert.match(initial.payload.合同快照.供应商永久编号, /^UNMAPPED:/)
    await client.query('COMMIT')
  } finally { client.release() }
  const deferredQuoteId = randomUUID()
  const deferredContractId = randomUUID()
  const deferredArchiveId = randomUUID()
  await pool.query(`INSERT INTO production_quotes(id,source_base_token,source_table_id,payload,production_order_id,purchaser_union_id,supplier_name,labor_status,contract_status)
    VALUES($1,'isolated','local',$2,$3,$4,$5,'审核通过','已下发')`, [deferredQuoteId, { fields: { 订单类型: '样品', 材质: '黄铜', SKU: 'TEST-DEFERRED' } }, productionId, buyer, supplier])
  await pool.query("INSERT INTO supplier_contracts(id,production_quote_id,status,payload,supplier_name) VALUES($1,$2,'已下发','{}',$3)",
    [deferredContractId, deferredQuoteId, supplier])
  await pool.query(`INSERT INTO contract_export_records(id,file_name,record_count,exported_at,purchase_batch_no)
    VALUES($1,'隔离身份待补下发.xlsx',1,'2026-12-01T05:00:00Z','26120108')`, [deferredArchiveId])
  await pool.query(`INSERT INTO contract_export_items(export_id,contract_id,production_quote_id,previous_status,next_status)
    VALUES($1,$2,$3,'未下发','已下发')`, [deferredArchiveId, deferredContractId, deferredQuoteId])
  const deferredAttemptClient = await pool.connect()
  try {
    await deferredAttemptClient.query('BEGIN')
    assert.equal(await enqueueSupplierCollaborationEvent(deferredAttemptClient, {
      contractId: deferredContractId, env: '测试', eventType: '首次下发', config,
    }), null)
    await deferredAttemptClient.query('COMMIT')
  } catch (error) {
    await deferredAttemptClient.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { deferredAttemptClient.release() }
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM supplier_contract_sync_state WHERE contract_id=$1', [deferredContractId])).rows[0].count, 0)
  await pool.query(`INSERT INTO supplier_collaboration_identity_approvals(contract_id,supplier_code,purchaser_union_id,approved_by)
    VALUES($1,$2,$3,$4)`, [deferredContractId, roster.supplier_code, buyer, admin.id])
  const deferredRecoveryClient = await pool.connect()
  try {
    await deferredRecoveryClient.query('BEGIN')
    const recovered = await enqueueSupplierCollaborationEvent(deferredRecoveryClient, {
      contractId: deferredContractId, env: '测试', eventType: '历史补推', config, actorId: admin.id, forcePendingImages: true,
    })
    assert.ok(recovered && !recovered.skipped)
    assert.equal(recovered.payload.合同快照.采购批次号, '26120108')
    await deferredRecoveryClient.query('COMMIT')
  } catch (error) {
    await deferredRecoveryClient.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { deferredRecoveryClient.release() }
  await pool.query("UPDATE production_quotes SET payload=jsonb_set(payload,'{fields,订单类型}',to_jsonb('大货'::text)) WHERE id=$1", [quoteId])

  await app.register(cookie)
  await registerSupplierCollaborationRoutes(app, config, pool, collaboration)
  const signedGet = (target: string, eventId: string) => app.inject({ method: 'GET', url: target,
    headers: signCollaborationRequest({ env: '测试', method: 'GET', path: target, timestamp: String(Math.floor(Date.now() / 1000)), eventId,
      body: '', keyId: collaboration.keyId, secret: collaboration.secret }) })
  const review = await app.inject({ method: 'GET', url: `${base}/review/${contractId}`, headers: auth })
  assert.equal(review.statusCode, 200, review.body)
  const { attachments, expectedSequence } = review.json()
  assert.equal(expectedSequence, 1)
  assert.equal(attachments.length, 2)
  const reviewedFinal = attachments.find(item => item.category === '最终确认')
  assert.equal(reviewedFinal.sourceDigest, sha256Hex(bmp))
  const previewUrl = `${base}/review/${contractId}/attachments/${reviewedFinal.attachmentId}?sourceDigest=${reviewedFinal.sourceDigest}`
  assert.equal((await app.inject({ method: 'GET', url: previewUrl })).statusCode, 401)
  const preview = await app.inject({ method: 'GET', url: previewUrl, headers: auth })
  assert.equal(preview.statusCode, 200, preview.body)
  assert.equal(preview.headers['content-type'], 'image/png')
  const approve = (digest: string) => app.inject({ method: 'POST', url: `${base}/redeliveries`, headers: auth, payload: {
    contractId, mode: 'backfill', expectedSequence, reason: '隔离验收核对依据', supplierCode: roster.supplier_code,
    approvedImages: attachments.map(item => ({ attachmentId: item.attachmentId, sourceDigest: item.category === '最终确认' ? digest : item.sourceDigest })),
  } })
  const stale = await approve('a'.repeat(64))
  assert.equal(stale.statusCode, 409, stale.body)
  assert.equal((await pool.query('SELECT supplier_code FROM supplier_contracts WHERE id=$1',[contractId])).rows[0].supplier_code, null)
  assert.equal((await pool.query('SELECT count(*)::int n FROM supplier_collaboration_identity_approvals WHERE contract_id=$1',[contractId])).rows[0].n, 0)
  const results = await Promise.all([approve(sha256Hex(bmp)), approve(sha256Hex(bmp))])
  const saved = results.find(result => result.statusCode === 200)
  assert.ok(saved, results.map(result => result.body).join('\n'))
  assert.equal(results.find(result => result !== saved)?.statusCode, 409)
  assert.equal(saved.json().syncSeq, 2)
  assert.equal(saved.json().payload.合同快照.供应商永久编号, roster.supplier_code)
  assert.equal(saved.json().payload.合同快照.采购员飞书统一身份, buyer)
  assert.equal(saved.json().payload.合同快照.采购批次号, '26120107')
  assert.equal((await pool.query('SELECT supplier_code FROM supplier_contracts WHERE id=$1',[contractId])).rows[0].supplier_code, null)
  const manifest = saved.json().payload.合同快照.附件清单
  assert.deepEqual(manifest.map(item => item.分类), ['产品','最终确认'])
  const image = manifest[1]
  assert.equal(image.实际类型, 'image/png')
  const target = `${base}/contracts/${contractId}/attachments/${image.附件编号}?version=${image.资料版本}`
  await pool.query("UPDATE production_orders SET payload=payload || '{\"cadImages\":[]}'::jsonb WHERE id=$1", [productionId])
  const downloaded = await signedGet(target, image.附件编号)
  assert.equal(downloaded.statusCode, 200, downloaded.body)
  assert.equal(sha256Hex(downloaded.rawPayload), image.内容摘要)
  assert.deepEqual(downloaded.rawPayload, preview.rawPayload)
  assert.deepEqual(await readFile(path.join(config.BUSINESS_DATA_DIR, 'isolated.bmp')), bmp)
  assert.equal((await signedGet(target.replace(image.资料版本, randomUUID()), image.附件编号)).statusCode, 404)
  const copied = await signedGet(`${base}/contracts/${contractId}`, contractId)
  assert.equal(copied.json().内容摘要, saved.json().digest)
  assert.equal((await pool.query('SELECT count(*)::int n FROM contract_save_records WHERE supplier_contract_id=$1',[contractId])).rows[0].n, 1)
  if (process.env.AIBJ_SRM_LINK_REPO) {
    const fromPeer = (relative: string) => import(pathToFileURL(path.resolve(process.env.AIBJ_SRM_LINK_REPO!, relative)).href)
    const { Database } = await fromPeer('server/db.ts')
    const { buildApp } = await fromPeer('server/app.ts')
    const { createUser, issueSession } = await fromPeer('server/auth.ts')
    const { syncOrderAttachments } = await fromPeer('server/aibj-client.ts')
    const schema = `test_aibj_srm_${randomUUID().replaceAll('-', '')}`
    await pool.query(`CREATE SCHEMA ${schema}`)
    const peerDb = new Database(url.href, schema)
    const aibjBaseUrl = await app.listen({ host: '127.0.0.1', port: 0 })
    const peerConfig = { env: 'test', origin: 'http://127.0.0.1', databaseUrl: url.href, port: 0, host: '127.0.0.1',
      sourceEnv: collaboration.env, dataScope: collaboration.dataScope, pushKeyId: collaboration.keyId, pushSecret: collaboration.secret,
      aibjBaseUrl, attachmentDir: path.join(config.BUSINESS_DATA_DIR, 'supplier-peer'), sessionHours: 1,
      feishuAppId: '', feishuAppSecret: '', feishuRedirect: '' }
    let peer
    try {
      await peerDb.migrate()
      peer = await buildApp(peerConfig, peerDb)
      await createUser(peerDb, { id: 'isolated-admin', username: 'isolated-admin', name: '联调管理员', role: 'admin', unionId: 'isolated_srm_admin' })
      await createUser(peerDb, { id: 'isolated-buyer', username: 'isolated-buyer', name: '隔离采购', role: 'buyer', unionId: buyer })
      await peerDb.query("INSERT INTO suppliers(id,source_id,name,buyer_id) VALUES('isolated-supplier',$1,$2,'isolated-buyer')", [roster.supplier_code, supplier])
      await createUser(peerDb, { id: 'isolated-supplier-user', username: 'isolated-supplier', name: '联调供应商', role: 'supplier',
        supplierId: 'isolated-supplier', password: 'Discardable-fixture-password-1' })
      const adminCookie = await issueSession(peerDb, { id: 'isolated-admin' }, peerConfig, 'feishu')
      const supplierCookie = await issueSession(peerDb, { id: 'isolated-supplier-user' }, peerConfig, 'password')
      const targetBaseUrl = await peer.listen({ host: '127.0.0.1', port: 0 })
      const live = { ...collaboration, targetBaseUrl }
      await dispatchSupplierCollaborationOutbox(pool, live)
      const first = (await peerDb.query('SELECT id, source_seq, source_snapshot FROM orders WHERE source_id=$1', [contractId])).rows[0]
      assert.equal(Number(first?.source_seq), 1)
      assert.equal(first.source_snapshot.采购员飞书统一身份, '')
      const orderRoute = `/api/orders/${first.id}`
      const reviewPeer = (action: string, payload = {}) => peer.inject({ method: 'POST', url: `${orderRoute}/${action}`,
        headers: { origin: peerConfig.origin, cookie: `session=${adminCookie}` }, payload })
      assert.equal((await reviewPeer('resolve-supplier')).statusCode, 409)
      await dispatchSupplierCollaborationOutbox(pool, live)
      const received = (await peerDb.query('SELECT id,source_seq,source_snapshot,source_details_accepted_seq,status,supplier_id FROM orders WHERE source_id=$1', [contractId])).rows
      assert.equal(received.length, 1)
      assert.equal(received[0].id, first.id)
      assert.equal(Number(received[0].source_seq), 2)
      assert.equal(received[0].source_snapshot.采购员飞书统一身份, buyer)
      assert.equal(received[0].source_snapshot.供应商永久编号, roster.supplier_code)
      assert.equal(received[0].source_snapshot.采购批次号, '26120107')
      assert.equal(Number(received[0].source_details_accepted_seq), 1)
      assert.equal(received[0].status, 'review')
      assert.equal(received[0].supplier_id, null)
      await syncOrderAttachments(peerDb, peerConfig, first.id, null)
      const verified = (await peerDb.query("SELECT category,actual_digest,adopted FROM order_attachments WHERE order_id=$1 AND status='verified'", [first.id])).rows
      for (const item of manifest) {
        assert.ok(verified.some(file => file.category === item.分类 && file.actual_digest === item.内容摘要 && !file.adopted))
      }
      const linked = await reviewPeer('resolve-supplier')
      assert.equal(linked.statusCode, 200, linked.body)
      const linkedOrder = (await peerDb.query('SELECT status,supplier_id,execution,source_details_accepted_seq FROM orders WHERE id=$1', [first.id])).rows[0]
      assert.equal(linkedOrder.supplier_id, 'isolated-supplier')
      assert.equal(linkedOrder.status, 'review')
      assert.equal(linkedOrder.execution.orderType, '样品')
      assert.equal(Number(linkedOrder.source_details_accepted_seq), 1)
      const candidate = (await peer.inject({ url: orderRoute, headers: { cookie: `session=${adminCookie}` } })).json().sourceReview.groups[1].files[0].downloadUrl
      assert.equal((await peer.inject({ url: candidate, headers: { cookie: `session=${supplierCookie}` } })).statusCode, 404)
      const adopted = await reviewPeer('adopt-source-details', { sequence: 2 })
      assert.equal(adopted.statusCode, 200, adopted.body)
      const effective = (await peerDb.query('SELECT status,execution,source_details_accepted_seq FROM orders WHERE id=$1', [first.id])).rows[0]
      assert.equal(effective.status, 'review')
      assert.equal(effective.execution.orderType, '大货')
      assert.equal(Number(effective.source_details_accepted_seq), 2)
      assert.equal((await peerDb.query('SELECT count(*)::int n FROM order_attachments WHERE order_id=$1 AND adopted', [first.id])).rows[0].n, 2)
      const resend = await app.inject({ method: 'POST', url: `${base}/redeliveries`, headers: auth, payload: { mode: 'resend', eventId: saved.json().eventId } })
      assert.equal(resend.statusCode, 200, resend.body)
      await dispatchSupplierCollaborationOutbox(pool, live)
      assert.equal((await peerDb.query('SELECT count(*)::int n FROM integration_receipts WHERE contract_id=$1', [contractId])).rows[0].n, 2)
      const beforeResend = (await pool.query('SELECT payload FROM supplier_collaboration_outbox WHERE event_id=$1', [saved.json().eventId])).rows[0].payload
      assert.deepEqual(beforeResend, saved.json().payload)

      const followId = 'on_isolated_srm_follower'
      const follower = (await pool.query('INSERT INTO users(feishu_union_id,name) VALUES($1,$2) RETURNING id', [followId,'隔离跟单'])).rows[0]
      await pool.query("INSERT INTO role_assignments(user_id,role_id) SELECT $1,id FROM roles WHERE code='order_follower'", [follower.id])
      await pushCollaborationPersonnel(pool, live)
      assert.equal((await peerDb.query("SELECT id FROM app_users WHERE union_id=$1 AND role='buyer'", [buyer])).rows[0]?.id, 'isolated-buyer')
      const peerFollower = (await peerDb.query("SELECT id FROM app_users WHERE union_id=$1 AND role='follower'", [followId])).rows[0]
      assert.ok(peerFollower)
      const followerCookie = await issueSession(peerDb, peerFollower, peerConfig, 'feishu')
      const readAsFollower = () => peer.inject({ url: orderRoute, headers: { cookie: `session=${followerCookie}` } })
      assert.equal((await readAsFollower()).statusCode, 404)
      await pool.query('UPDATE production_orders SET handler_union_id=$2 WHERE id=$1',[productionId,followId])
      await enqueueCollaborationFollowerUpdates(pool, live)
      await dispatchSupplierCollaborationOutbox(pool, live)
      assert.equal((await readAsFollower()).statusCode, 200)
      const afterGrant = (await peerDb.query('SELECT execution,source_details_accepted_seq FROM orders WHERE id=$1', [first.id])).rows[0]
      assert.deepEqual(afterGrant.execution,effective.execution)
      assert.equal(Number(afterGrant.source_details_accepted_seq),3)
      await pool.query('UPDATE production_orders SET handler_union_id=NULL WHERE id=$1',[productionId])
      await enqueueCollaborationFollowerUpdates(pool, live)
      await dispatchSupplierCollaborationOutbox(pool, live)
      assert.equal((await readAsFollower()).statusCode, 404)
      await pool.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1',[follower.id])
      await pushCollaborationPersonnel(pool, live)
      assert.equal((await readAsFollower()).statusCode, 401)
      console.log('AIBJ and SRM HTTP routing, signed delivery, stable versioned image pulls, and duplicate receipt passed')
    } finally {
      await peer?.close()
      await peerDb.close()
    }
  } else {
    const sequences: Array<[string, number]> = []
    const pretendPeer: typeof fetch = async (_url, init) => {
      const event = JSON.parse(String(init?.body))
      sequences.push([event.合同永久编号, event.同步序号])
      return Response.json({ 接收凭证: `receipt-${event.同步序号}` })
    }
    await dispatchSupplierCollaborationOutbox(pool, collaboration, pretendPeer)
    await dispatchSupplierCollaborationOutbox(pool, collaboration, pretendPeer)
    assert.deepEqual(sequences.filter(([eventContractId]) => eventContractId === contractId).map(([, sequence]) => sequence), [1, 2])
    assert.deepEqual(sequences.filter(([eventContractId]) => eventContractId === deferredContractId).map(([, sequence]) => sequence), [1])
  }

  const reissueArchiveId = randomUUID()
  await pool.query(`INSERT INTO contract_export_records(id,file_name,record_count,exported_at,purchase_batch_no)
    VALUES($1,'隔离重新下发.xlsx',1,'2026-12-02T04:01:00Z','26120208')`, [reissueArchiveId])
  await pool.query(`INSERT INTO contract_export_items(export_id,contract_id,production_quote_id,previous_status,next_status)
    VALUES($1,$2,$3,'合同已变更','已下发')`, [reissueArchiveId, contractId, quoteId])
  await pool.query("UPDATE production_quotes SET payload=jsonb_set(payload,'{fields,生产要求}',to_jsonb('重新下发后的生产要求'::text),true) WHERE id=$1", [quoteId])
  const reissueClient = await pool.connect()
  try {
    await reissueClient.query('BEGIN')
    const changed = await enqueueSupplierCollaborationEvent(reissueClient, {
      contractId, env: '测试', eventType: '内容变化', config,
    })
    assert.ok(changed && !changed.skipped)
    assert.equal(changed.payload.合同快照.采购批次号, '26120208')
    await reissueClient.query('COMMIT')
  } catch (error) {
    await reissueClient.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { reissueClient.release() }
  const retryPayload = (await pool.query('SELECT payload FROM supplier_collaboration_outbox WHERE event_id=$1', [saved.json().eventId])).rows[0].payload
  assert.deepEqual(retryPayload, saved.json().payload)

  const historicalQuoteId = randomUUID()
  const historicalContractId = randomUUID()
  await pool.query(`INSERT INTO production_quotes(id,source_base_token,source_table_id,payload,production_order_id,purchaser_union_id,supplier_name,labor_status,contract_status)
    VALUES($1,'isolated','local',$2,$3,$4,$5,'审核通过','已下发')`, [historicalQuoteId, {
    fields: { 产品图: [{ asset_id: productId }], CAD图: [{ asset_id: assetId }] },
  }, productionId, buyer, supplier])
  await pool.query("INSERT INTO supplier_contracts(id,production_quote_id,status,payload,supplier_name) VALUES($1,$2,'已下发','{}',$3)",
    [historicalContractId, historicalQuoteId, supplier])
  const unknownArchiveId = randomUUID()
  await pool.query(`INSERT INTO contract_export_records(id,file_name,record_count,exported_at,purchase_batch_no)
    VALUES($1,'历史批次未知.xlsx',1,'2026-11-01T04:00:00Z',NULL)`, [unknownArchiveId])
  await pool.query(`INSERT INTO contract_export_items(export_id,contract_id,production_quote_id,previous_status,next_status)
    VALUES($1,$2,$3,'未下发','已下发')`, [unknownArchiveId, historicalContractId, historicalQuoteId])
  const historicalReview = await app.inject({ url: `${base}/review/${historicalContractId}`, headers: auth })
  assert.equal(historicalReview.statusCode, 200, historicalReview.body)
  const historicalAttachments = historicalReview.json().attachments
  assert.deepEqual(historicalAttachments.map(item => [item.category, item.sourceDigest]), [['产品', sha256Hex(product)], ['最终确认', sha256Hex(bmp)]])
  const historical = await app.inject({ method: 'POST', url: `${base}/redeliveries`, headers: auth, payload: {
    contractId: historicalContractId, mode: 'backfill', expectedSequence: 0, reason: '核对历史 CAD 图', supplierCode: roster.supplier_code,
    approvedImages: historicalAttachments.map(item => ({ attachmentId: item.attachmentId, sourceDigest: item.sourceDigest })),
  } })
  assert.equal(historical.statusCode, 200, historical.body)
  assert.equal(historical.json().payload.合同快照.采购批次号, null)
  const historicalManifest = historical.json().payload.合同快照.附件清单
  assert.deepEqual(historicalManifest.map(item => [item.分类, item.内容摘要]), [['产品', sha256Hex(product)], ['最终确认', sha256Hex(preview.rawPayload)]])
  console.log('Protected review, atomic backfill, stable signed attachment, and ordered dispatch passed')
} finally {
  await app.close()
  await pool.end()
}
