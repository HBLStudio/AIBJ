import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { loadConfig } from '../../shared/config.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { productionHistoryAttachment } from './production-order-history.js'
import { listProductionImages, productionAttachmentImages } from './production-order-fields.js'

const slots = ['productImages', 'customerLogos', 'cadImages', 'finalConfirmationImages'] as const
type Slot = typeof slots[number]
const fields = { productImages: '产品图片', customerLogos: '客户logo', cadImages: 'CAD图', finalConfirmationImages: 'finalConfirmationImages' }
const originals = [{ file_token: 'old-a', name: 'old-a.png' }, { asset_id: 'old-b', name: 'old-b.png' }]
type Call = { sql: string; params: unknown[] }

async function fixture(options: { role?: string; status?: string; fail?: string; fallback?: boolean; count?: number; denyLockedPolicy?: boolean } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-paste-save-'))
  const payload: Record<string, unknown> = { origin: 'test', fields: {} }
  for (const slot of slots) {
    const images = options.count ? Array.from({ length: options.count }, (_, i) => ({ file_token: `old-${i}` })) : structuredClone(originals)
    if (options.fallback) (payload.fields as Record<string, unknown>)[fields[slot]] = images
    else payload[slot] = images
  }
  const row = { id: 'order-1', feishu_record_id: 'rec-1', create_method: 'manual', workflow_status: options.status ?? '待指派跟单员',
    salesperson_union_id: 'on-self', handler_union_id: 'on-self', created_at: new Date(), sku: 'SKU', payload }
  let actor = 'on-self'
  let failure = options.fail
  let lockedRead = false
  let denyLockedPolicy = options.denyLockedPolicy ?? false
  const calls: Call[] = []
  const audits = new Map<string, Record<string, unknown>>()
  let assets: unknown[][] = []
  let outboxes: unknown[][] = []
  let snapshot: { row: typeof row; audits: typeof audits; assets: typeof assets; outboxes: typeof outboxes }
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: actor, user_id: `${actor}-id` }] }
    if (sql.includes('SELECT DISTINCT r.code')) return {
      rows: lockedRead && denyLockedPolicy && params[2] !== 'workspace.access' ? [] : [{ code: options.role ?? 'super_admin' }],
    }
    if (sql === 'BEGIN') snapshot = structuredClone({ row, audits, assets, outboxes })
    if (sql === 'ROLLBACK') {
      lockedRead = false
      Object.assign(row, snapshot.row); audits.clear()
      for (const [key, value] of snapshot.audits) audits.set(key, value)
      assets = snapshot.assets; outboxes = snapshot.outboxes
    }
    if (sql.includes('FOR UPDATE OF po')) { lockedRead = true; return { rows: [structuredClone(row)] } }
    if (sql.includes('FROM audit_logs')) return { rows: audits.has(String(params[0])) ? [audits.get(String(params[0]))] : [] }
    if (sql === 'COMMIT') { lockedRead = false; snapshot = structuredClone({ row, audits, assets, outboxes }) }
    if (failure && sql.includes(failure)) throw new Error('injected_save_failure')
    if (sql.startsWith('UPDATE production_orders')) row.payload = params[1] as typeof payload
    if (sql.includes('INSERT INTO file_assets')) assets.push(params)
    if (sql.includes('INSERT INTO outbox_messages')) outboxes.push(params)
    if (sql.includes('INSERT INTO audit_logs')) {
      // Keep the route's normal snapshot parameter order; optional id is last.
      const id = String(params[5] ?? crypto.randomUUID())
      audits.set(id, { id, actor_id: params[0], acting_as_role: params[1], entity_type: 'production_order', entity_id: params[2],
        action: 'production_order.fields.save', before_value: params[3], after_value: params[4] })
    }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionOrderSaveRoute(app, loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory }), pool)
  const send = (input: Record<string, unknown>, uploads: Array<{ slot: string; bytes?: string; name?: string; type?: string }> = [], orderId = 'order-1') => {
    const boundary = 'paste-test'
    const body = [`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(input)}\r\n`,
      ...uploads.map(file => `--${boundary}\r\nContent-Disposition: form-data; name="${file.slot}"; filename="${file.name ?? 'new.png'}"\r\nContent-Type: ${file.type ?? 'image/png'}\r\n\r\n${file.bytes ?? 'new-image'}\r\n`),
      `--${boundary}--\r\n`].join('')
    return app.inject({ method: 'PATCH', url: `/api/production-workspace/${orderId}`, headers: { cookie: 'aibj_session=test', 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.from(body) })
  }
  return { row, audits, calls, send, directory, actor: (value: string) => { actor = value }, fail: (value?: string) => { failure = value },
    denyLockedPolicy: () => { denyLockedPolicy = true },
    assets: () => assets, outboxes: () => outboxes,
    cleanup: async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }) } }
}
function intent(slot: Slot, mode = 'replace', baseline = ['old-a', 'old-b']) {
  return { attachmentModes: { [slot]: mode }, expectedAttachments: { [slot]: baseline }, attachmentMutationId: crypto.randomUUID() }
}

for (const slot of slots) {
  test(`explicit replace removes every effective original in ${slot} and keeps history`, async t => {
    const f = await fixture({ fallback: true, status: slot === 'cadImages' ? '待提交CAD' : undefined }); t.after(f.cleanup)
    const response = await f.send(intent(slot), [{ slot }])
    assert.equal(response.statusCode, 200, response.body)
    const saved = f.row.payload[slot] as Array<Record<string, unknown>>
    assert.equal(saved.length, 1)
    assert.equal(saved[0].name, 'new.png')
    assert.ok(saved[0].asset_id)
    assert.deepEqual((f.row.payload.fields as Record<string, unknown>)[fields[slot]], saved)
    const audit = [...f.audits.values()][0]
    assert.equal(productionHistoryAttachment(audit as never, slot, 'before', 0)?.fileToken, 'old-a')
    assert.equal(productionHistoryAttachment(audit as never, slot, 'after', 0)?.assetId, saved[0].asset_id)
    assert.equal(f.assets().length, 1)
  })
}

test('explicit CAD append retains effective historical originals and syncs the full result', async t => {
  const f = await fixture({ fallback: true, status: '待提交CAD' }); t.after(f.cleanup)
  const response = await f.send(intent('cadImages', 'append'), [{ slot: 'cadImages' }])
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual((f.row.payload.cadImages as unknown[]).slice(0, 2), originals)
  assert.equal((f.row.payload.cadImages as unknown[]).length, 3)
  assert.deepEqual((f.outboxes()[0][1] as { fields: Record<string, unknown> }).fields.CAD图, f.row.payload.cadImages)
})

test('workflow media retries with the same mutation id without duplicating files', async t => {
  const f = await fixture({ status: '待提交样品图' }); t.after(f.cleanup)
  const mutationId = crypto.randomUUID()
  const input = { attachmentMutationId: mutationId }
  const first = await f.send(input, [{ slot: 'sampleImages', name: 'sample.jpg' }])
  assert.equal(first.statusCode, 200, first.body)
  const second = await f.send(input, [{ slot: 'sampleImages', name: 'sample.jpg' }])
  assert.equal(second.statusCode, 200, second.body)
  assert.equal(f.assets().length, 1)
  assert.equal((f.row.payload.sampleImages as unknown[]).length, 1)
})

test('cleared final confirmation images never resurrect historical aliases or cause a false conflict on repaste', async t => {
  const f = await fixture(); t.after(f.cleanup)
  Object.assign(f.row.payload.fields as Record<string, unknown>, { finalConfirmationImages: structuredClone(originals), 最终确认图片: structuredClone(originals) })
  const removed = await f.send({ removeAttachments: originals.map(image => ({ slot: 'finalConfirmationImages', fileToken: 'file_token' in image ? image.file_token : image.asset_id })) })
  assert.equal(removed.statusCode, 200, removed.body)
  assert.deepEqual(f.row.payload.finalConfirmationImages, [])
  assert.deepEqual((f.row.payload.fields as Record<string, unknown>).finalConfirmationImages, [])
  assert.deepEqual((f.row.payload.fields as Record<string, unknown>).最终确认图片, [])
  // Reproduce already-saved records that still contain stale historical aliases.
  Object.assign(f.row.payload.fields as Record<string, unknown>, { finalConfirmationImages: structuredClone(originals), 最终确认图片: structuredClone(originals) })
  assert.deepEqual(productionAttachmentImages('order-1', f.row.payload, 'finalConfirmationImages', 'finalConfirmationImages', '最终确认图片'), [])
  const saved = await f.send(intent('finalConfirmationImages', 'replace', []), [{ slot: 'finalConfirmationImages' }])
  assert.equal(saved.statusCode, 200, saved.body)
  const next = f.row.payload.finalConfirmationImages as unknown[]
  assert.equal(next.length, 1)
  assert.deepEqual((f.row.payload.fields as Record<string, unknown>).最终确认图片, next)
  const changed = await f.send(intent('finalConfirmationImages', 'replace', []), [{ slot: 'finalConfirmationImages' }])
  assert.equal(changed.statusCode, 409, changed.body)
  assert.deepEqual(f.row.payload.finalConfirmationImages, next)
})

test('baseline conflict rejects the entire mixed update before permanent file writes', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const response = await f.send({ ...intent('productImages', 'replace', ['old-a']), sku: 'CHANGED' }, [{ slot: 'productImages' }])
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(response.json().error, 'production_order_attachment_conflict')
  assert.deepEqual(f.row.payload.productImages, originals)
  assert.equal(f.assets().length, 0); assert.equal(f.audits.size, 0); assert.equal(f.outboxes().length, 0)
  assert.equal((await fs.readdir(f.directory)).length, 0)
})

test('append after clearing final confirmation images keeps only new images despite stale historical copies', async t => {
  const f = await fixture(); t.after(f.cleanup)
  f.row.payload.finalConfirmationImages = []
  f.row.payload.fields = { finalConfirmationImages: structuredClone(originals), 最终确认图片: structuredClone(originals) }
  const response = await f.send(intent('finalConfirmationImages', 'append', []), [{ slot: 'finalConfirmationImages' }])
  assert.equal(response.statusCode, 200, response.body)
  const images = f.row.payload.finalConfirmationImages as Array<{ asset_id: string }>
  assert.equal(images.length, 1)
  assert.ok(images[0].asset_id)
  assert.deepEqual((f.row.payload.fields as Record<string, unknown>).finalConfirmationImages, images)
  assert.deepEqual((f.row.payload.fields as Record<string, unknown>).最终确认图片, images)
  const audit = [...f.audits.values()][0]
  assert.equal(productionHistoryAttachment(audit as never, 'finalConfirmationImages', 'before', 0), null)
})

test('identical retry succeeds without duplicate assets, audit, or outbox even with stale baseline', async t => {
  const f = await fixture({ status: '待提交CAD' }); t.after(f.cleanup)
  const input = intent('cadImages', 'append')
  for (let i = 0; i < 2; i++) assert.equal((await f.send(input, [{ slot: 'cadImages' }])).statusCode, 200)
  assert.equal((f.row.payload.cadImages as unknown[]).length, 3)
  assert.equal(f.assets().length, 1); assert.equal(f.audits.size, 1); assert.equal(f.outboxes().length, 1)
  assert.equal((await fs.readdir(path.join(f.directory, 'production-order-assets', 'order-1'))).length, 1)
})

test('mutation id cannot be reused with changed bytes, name, slot mode, baseline or business fields', async t => {
  const f = await fixture({ status: '待提交CAD' }); t.after(f.cleanup)
  const input = intent('cadImages', 'append')
  assert.equal((await f.send(input, [{ slot: 'cadImages' }])).statusCode, 200)
  for (const [next, uploads] of [
    [input, [{ slot: 'cadImages', bytes: 'different' }]],
    [input, [{ slot: 'cadImages', name: 'different.png' }]],
    [{ ...input, attachmentModes: { cadImages: 'replace' } }, [{ slot: 'cadImages' }]],
    [{ ...input, expectedAttachments: { cadImages: [] } }, [{ slot: 'cadImages' }]],
    [{ ...input, sku: 'changed' }, [{ slot: 'cadImages' }]],
  ] as const) {
    const response = await f.send(next, [...uploads])
    assert.equal(response.statusCode, 409, response.body)
    assert.equal(response.json().error, 'production_order_attachment_mutation_conflict')
  }
  assert.equal(f.assets().length, 1); assert.equal(f.audits.size, 1)
})

test('mutation id is bound to record and actor', async t => {
  const f = await fixture({ status: '待提交CAD' }); t.after(f.cleanup)
  const input = intent('cadImages', 'append')
  assert.equal((await f.send(input, [{ slot: 'cadImages' }])).statusCode, 200)
  f.row.id = 'order-2'
  assert.equal((await f.send(input, [{ slot: 'cadImages' }], 'order-2')).statusCode, 409)
  f.row.id = 'order-1'; f.actor('on-other')
  assert.equal((await f.send(input, [{ slot: 'cadImages' }])).statusCode, 409)
  assert.equal(f.assets().length, 1)
})

test('explicit empty replacement clears both current and historical fields without resurrection', async t => {
  const f = await fixture({ fallback: true }); t.after(f.cleanup)
  const input = intent('productImages')
  assert.equal((await f.send(input)).statusCode, 200)
  assert.deepEqual(f.row.payload.productImages, [])
  assert.deepEqual((f.row.payload.fields as Record<string, unknown>).产品图片, [])
  assert.equal((await f.send(input)).statusCode, 200)
  assert.equal(f.audits.size, 1)
})

test('append removes selected originals before adding, without bringing deleted files back', async t => {
  const f = await fixture({ fallback: true, status: '待提交CAD' }); t.after(f.cleanup)
  const response = await f.send({ ...intent('cadImages', 'append'), removeAttachments: [{ slot: 'cadImages', fileToken: 'old-a' }] }, [{ slot: 'cadImages' }])
  assert.equal(response.statusCode, 200, response.body)
  const images = f.row.payload.cadImages as Array<Record<string, unknown>>
  assert.equal(images.length, 2); assert.deepEqual(images[0], originals[1]); assert.ok(images[1].asset_id)
})

test('replace counts only new files while append enforces the effective total limit', async t => {
  const f = await fixture({ count: 10 }); t.after(f.cleanup)
  const baseline = Array.from({ length: 10 }, (_, i) => `old-${i}`)
  assert.equal((await f.send(intent('productImages', 'append', baseline), [{ slot: 'productImages' }])).statusCode, 413)
  assert.equal((await f.send(intent('productImages', 'replace', baseline), [{ slot: 'productImages' }])).statusCode, 200)
})

for (const fail of ['UPDATE production_orders', 'INSERT INTO audit_logs', 'INSERT INTO outbox_messages']) {
  test(`failure at ${fail} rolls back originals and staged assets and permits the same retry`, async t => {
    const f = await fixture({ fail }); t.after(f.cleanup)
    const input = intent('productImages')
    assert.equal((await f.send(input, [{ slot: 'productImages' }])).statusCode, 500)
    assert.deepEqual(f.row.payload.productImages, originals)
    assert.equal(f.assets().length, 0); assert.equal(f.audits.size, 0); assert.equal(f.outboxes().length, 0)
    assert.deepEqual(await fs.readdir(path.join(f.directory, 'production-order-assets', 'order-1')).catch(() => []), [])
    f.fail()
    assert.equal((await f.send(input, [{ slot: 'productImages' }])).statusCode, 200)
  })
}

test('mode-only changes still enforce locked row stage, assignment and slot permissions', async t => {
  for (const options of [{ role: 'sales', status: '待提交CAD' }, { role: 'order_follower', status: '待提交CAD' }]) {
    const f = await fixture(options); t.after(f.cleanup)
    if (options.role === 'sales') f.row.handler_union_id = 'on-other'
    const response = await f.send(intent('productImages'))
    assert.equal(response.statusCode, 409, response.body)
    assert.equal(f.calls.some(c => c.sql.includes('FOR UPDATE OF po')), true)
    assert.equal(f.assets().length, 0); assert.equal(f.audits.size, 0)
  }
})

test('incomplete or unknown explicit protocol fails closed rather than degrading to legacy behavior', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const valid = intent('cadImages')
  for (const input of [
    { attachmentModes: valid.attachmentModes },
    { expectedAttachments: valid.expectedAttachments },
    { attachmentMutationId: valid.attachmentMutationId },
    { ...valid, attachmentMutationId: 'invalid' },
    { ...valid, expectedAttachments: {} },
    { ...valid, attachmentModes: { dxfFiles: 'replace' } },
    { ...valid, attachmentModes: { cadImages: 'oops' } },
    { ...valid, expectedAttachments: { cadImages: ['old-a', 'old-a'] } },
    { ...valid, expectedAttachments: { cadImages: ['old-a', 'old-b'], productImages: [] } },
  ]) assert.equal((await f.send(input, [{ slot: 'cadImages' }])).statusCode, 400, JSON.stringify(input))
  assert.equal((await f.send(valid, [{ slot: 'cadImages' }, { slot: 'productImages' }])).statusCode, 400)
  assert.equal(f.assets().length, 0); assert.equal(f.audits.size, 0)
})

test('all files are validated before any replacement becomes visible', async t => {
  const f = await fixture(); t.after(f.cleanup)
  const input = { attachmentModes: { productImages: 'replace', customerLogos: 'replace' }, expectedAttachments: { productImages: ['old-a', 'old-b'], customerLogos: ['old-a', 'old-b'] }, attachmentMutationId: crypto.randomUUID() }
  assert.equal((await f.send(input, [{ slot: 'productImages' }, { slot: 'customerLogos', type: 'application/pdf' }])).statusCode, 415)
  assert.deepEqual(f.row.payload.productImages, originals)
  assert.equal(f.assets().length, 0); assert.equal(f.audits.size, 0)
})

test('lost commit acknowledgement never deletes files referenced by a committed mutation', async t => {
  const f = await fixture({ fail: 'COMMIT' }); t.after(f.cleanup)
  const input = intent('productImages')
  // The test connection models a server commit followed by a transport failure:
  // a rollback cannot undo what the server has already committed.
  const first = await f.send(input, [{ slot: 'productImages' }])
  assert.equal(first.statusCode, 500)
  const files = await fs.readdir(path.join(f.directory, 'production-order-assets', 'order-1')).catch(() => [])
  assert.equal(files.length, 1)
  f.fail()
  assert.equal((await f.send(input, [{ slot: 'productImages' }])).statusCode, 200)
  assert.equal(f.assets().length, 1); assert.equal(f.audits.size, 1); assert.equal(f.outboxes().length, 1)
})

test('successful retry acknowledges the original save after later images or workflow changes without reverting them', async t => {
  const f = await fixture({ status: '待提交CAD' }); t.after(f.cleanup)
  const input = intent('cadImages', 'append')
  assert.equal((await f.send(input, [{ slot: 'cadImages' }])).statusCode, 200)
  f.row.workflow_status = '已完成'
  f.row.payload.cadImages = [{ asset_id: 'later-image' }]
  assert.equal((await f.send(input, [{ slot: 'cadImages' }])).statusCode, 200)
  assert.deepEqual(f.row.payload.cadImages, [{ asset_id: 'later-image' }])
  assert.equal(f.assets().length, 1); assert.equal(f.audits.size, 1); assert.equal(f.outboxes().length, 1)
})

test('row ownership and assignment are checked again for mode-only mutations', async t => {
  const sales = await fixture({ role: 'sales' }); t.after(sales.cleanup)
  sales.actor('on-other')
  assert.equal((await sales.send(intent('productImages'))).statusCode, 404)
  assert.equal(sales.audits.size, 0)
  const follower = await fixture({ role: 'order_follower', status: '待提交CAD' }); t.after(follower.cleanup)
  follower.row.handler_union_id = 'on-other'
  assert.equal((await follower.send(intent('cadImages'))).statusCode, 404)
  assert.equal(follower.audits.size, 0)
})

test('policy revoked while staging blocks both a new mutation and a successful receipt replay', async t => {
  const f = await fixture({ denyLockedPolicy: true }); t.after(f.cleanup)
  assert.equal((await f.send(intent('productImages'), [{ slot: 'productImages' }])).statusCode, 409)
  assert.equal(f.assets().length, 0); assert.equal(f.audits.size, 0)
  const retry = await fixture(); t.after(retry.cleanup)
  const input = intent('productImages')
  assert.equal((await retry.send(input, [{ slot: 'productImages' }])).statusCode, 200)
  retry.denyLockedPolicy()
  assert.equal((await retry.send(input, [{ slot: 'productImages' }])).statusCode, 409)
  assert.equal(retry.assets().length, 1); assert.equal(retry.audits.size, 1)
})

test('baselines and removals accept the exact UI-normalized local and remote tokens without prefixes', async t => {
  const f = await fixture({ status: '待提交CAD' }); t.after(f.cleanup)
  f.row.payload.cadImages = [
    { asset_id: 'local-asset-id', file_token: 'remote-for-local' },
    { attachmentToken: 'attachment-token', fileToken: 'different-legacy-alias' },
  ]
  const ui = listProductionImages('order-1', f.row.payload.cadImages, 'CAD图')
  assert.deepEqual(ui.map(file => file.fileToken), ['local-asset-id', 'attachment-token'])
  const input = { ...intent('cadImages', 'replace', ui.map(file => file.fileToken)),
    removeAttachments: ui.map(file => ({ slot: 'cadImages', fileToken: file.fileToken })) }
  const response = await f.send(input, [{ slot: 'cadImages' }])
  assert.equal(response.statusCode, 200, response.body)
  assert.equal((f.row.payload.cadImages as unknown[]).length, 1)
})

test('final confirmation historical detail tokens use the same baseline as the API', async t => {
  const f = await fixture(); t.after(f.cleanup)
  delete f.row.payload.finalConfirmationImages
  f.row.payload.fields = { 最终确认图片: structuredClone(originals) }
  const ui = productionAttachmentImages('order-1', f.row.payload, 'finalConfirmationImages', '最终确认图片', '最终确认图片')
  const response = await f.send(intent('finalConfirmationImages', 'replace', ui.map(file => file.fileToken)), [{ slot: 'finalConfirmationImages' }])
  assert.equal(response.statusCode, 200, response.body)
  assert.equal((f.row.payload.finalConfirmationImages as unknown[]).length, 1)
  const audit = [...f.audits.values()][0]
  assert.equal(productionHistoryAttachment(audit as never, 'finalConfirmationImages', 'before', 0)?.fileToken, 'old-a')
})
