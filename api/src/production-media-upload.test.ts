import { once } from 'node:events'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'

type Slot = 'sampleImages' | 'moldImages'
type Upload = { slot?: string; name: string; type: string; bytes: Buffer }

async function fixture(t: test.TestContext, slot: Slot, options: { existing?: number; failSave?: boolean; owner?: string; status?: string; role?: 'sales' | 'order_follower'; authenticated?: boolean; onSave?: () => void; waitForSave?: Promise<void> } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-media-upload-'))
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const temporaryPaths: string[][] = []
  const role = options.role ?? 'order_follower'
  const existing = Array.from({ length: options.existing ?? 0 }, (_, index) => ({ asset_id: `existing-${index}`, name: `${index}.jpg`, content_type: 'image/jpeg' }))
  const row = {
    id: 'media-order', feishu_record_id: null, create_method: 'manual', sku: 'MEDIA',
    handler_union_id: options.owner ?? 'media-owner', salesperson_union_id: options.owner ?? 'media-owner',
    workflow_status: options.status ?? (slot === 'moldImages' ? '待提交模具影像' : '待提交样品图'),
    cad_result: null, void_status: null, remake_result: null, created_at: '2026-11-10T00:00:00Z',
    payload: { [slot]: existing },
  }
  const query = async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: options.authenticated === false ? [] : [{ union_id: 'media-owner', user_id: 'media-user' }] }
    if (sql.includes('SELECT DISTINCT r.code')) {
      const allowed = !values[2] || values[2] === 'workspace.access' || values[2] === (role === 'sales' ? 'production.order.edit_sales' : 'production.order.edit_follower')
      return { rows: allowed ? [{ code: role }] : [] }
    }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [row] }
    if (sql.startsWith('UPDATE production_orders')) {
      options.onSave?.()
      await options.waitForSave
      if (options.failSave) throw new Error('media_save_database_unavailable')
    }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart, { limits: { files: 100, fileSize: 16 * 1024 * 1024, fields: 20 } })
  app.addHook('preHandler', async (request) => {
    const paths: string[] = []
    request.tmpUploads = paths
    temporaryPaths.push(paths)
  })
  await registerProductionOrderSaveRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: directory }), pool)
  t.after(async () => {
    await app.close()
    for (const filename of temporaryPaths.flat()) assert.equal(await fs.stat(filename).then(() => true, () => false), false, 'temporary upload must be removed')
    await fs.rm(directory, { recursive: true, force: true })
  })
  const upload = async (files: Upload[], incomplete = false, signal?: AbortSignal) => {
    const boundary = 'production-media-upload-boundary'
    const chunks = [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n{}\r\n`)]
    for (const file of files) chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.slot ?? slot}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.bytes, Buffer.from('\r\n'))
    if (!incomplete) chunks.push(Buffer.from(`--${boundary}--\r\n`))
    const headers = { cookie: 'test_session=test', 'content-type': `multipart/form-data; boundary=${boundary}` }
    const body = Buffer.concat(chunks)
    if (incomplete || signal) {
      const address = await app.listen({ host: '127.0.0.1', port: 0 })
      const response = await fetch(address + '/api/production-workspace/media-order', { method: 'PATCH', headers, body, signal: signal ?? AbortSignal.timeout(10_000) })
      const text = await response.text()
      return { statusCode: response.status, body: text, json: () => JSON.parse(text) }
    }
    return app.inject({ method: 'PATCH', url: '/api/production-workspace/media-order', headers, payload: body })
  }
  return { directory, queries, temporaryPaths, upload, existing, listen: () => app.listen({ host: '127.0.0.1', port: 0 }) }
}

const photo = { name: 'photo.jpg', type: 'image/jpeg', bytes: Buffer.from('photo') }
const video = { name: 'video.mov', type: 'video/quicktime', bytes: Buffer.from('video') }

for (const slot of ['sampleImages', 'moldImages'] as const) {
  test(`${slot} saves a video larger than 16MB with exact stored bytes and metadata`, async (t) => {
    const f = await fixture(t, slot)
    const bytes = Buffer.alloc(16 * 1024 * 1024 + 1, 7)
    const response = await f.upload([photo, { ...video, bytes }])
    assert.equal(response.statusCode, 200, response.body)
    const assets = f.queries.filter(({ sql }) => sql.includes('INSERT INTO file_assets'))
    assert.equal(assets.length, 2)
    const values = assets[1].values
    assert.equal(values[4], bytes.length)
    assert.equal(values[5], crypto.createHash('sha256').update(bytes).digest('hex'))
    assert.deepEqual(await fs.readFile(path.join(f.directory, String(values[1]))), bytes)
    assert.ok(f.queries.some(({ sql }) => sql === 'COMMIT'))
  })

  test(`${slot} saves photos whose combined size exceeds 16MB`, async (t) => {
    const f = await fixture(t, slot)
    const bytes = Buffer.alloc(8 * 1024 * 1024 + 1, 3)
    const response = await f.upload([{ ...photo, bytes }, { ...photo, name: 'second.jpg', bytes }, video])
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(f.queries.filter(({ sql }) => sql.includes('INSERT INTO file_assets')).length, 3)
  })

  test(`${slot} accepts over 1000 parts and appends to ten previously saved files`, async (t) => {
    const f = await fixture(t, slot, { existing: 10 })
    const files = [...Array.from({ length: 1001 }, (_, index) => ({ ...photo, name: `${index}.jpg` })), video]
    const response = await f.upload(files)
    assert.equal(response.statusCode, 200, response.body)
    const saved = f.queries.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.values[1] as Record<string, unknown[]>
    assert.equal(saved[slot].length, 1012)
    assert.deepEqual(saved[slot].slice(0, 10), f.existing)
    assert.equal((await fs.readdir(path.join(f.directory, 'production-order-assets', 'media-order'))).length, 1002)
  })

  test(`${slot} keeps ownership, stage and file type checks after removing limits`, async (t) => {
    for (const [options, files, expected] of [
      [{ owner: 'other-user' }, [photo], 404],
      [{ status: '工费确认中' }, [photo], 409],
      [{ authenticated: false }, [photo], 401],
      [{}, [{ ...photo, name: 'document.pdf', type: 'application/pdf' }], 415],
      [{}, [{ ...photo, slot: 'unknownFiles' }], 400],
    ] as const) {
      const f = await fixture(t, slot, options)
      const response = await f.upload([...files])
      assert.equal(response.statusCode, expected, response.body)
      assert.ok(!f.queries.some(({ sql }) => sql.includes('INSERT INTO file_assets') || sql.startsWith('UPDATE production_orders')))
      assert.deepEqual(await fs.readdir(f.directory), [])
    }
  })

  test(`${slot} rolls back a failed save and removes staged and final files`, async (t) => {
    const f = await fixture(t, slot, { failSave: true })
    const response = await f.upload([photo, video])
    assert.equal(response.statusCode, 500, response.body)
    assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
    assert.ok(!f.queries.some(({ sql }) => sql === 'COMMIT'))
    assert.deepEqual(await fs.readdir(path.join(f.directory, 'production-order-assets', 'media-order')), [])
  })

  test(`${slot} rejects an incomplete upload without storing partial files`, async (t) => {
    const f = await fixture(t, slot)
    const response = await f.upload([photo, video], true)
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error, 'production_order_input_invalid')
    assert.ok(!f.queries.some(({ sql }) => sql.includes('INSERT INTO file_assets') || sql.startsWith('UPDATE production_orders')))
    assert.deepEqual(await fs.readdir(f.directory), [])
  })

  test(`${slot} cleans temporary files when the client disconnects during database save`, async (t) => {
    let notifySave!: () => void
    let releaseSave!: () => void
    const started = new Promise<void>((resolve) => { notifySave = resolve })
    const gate = new Promise<void>((resolve) => { releaseSave = resolve })
    const f = await fixture(t, slot, { failSave: true, onSave: notifySave, waitForSave: gate })
    t.after(releaseSave)
    const controller = new AbortController()
    const pending = f.upload([photo, video], false, controller.signal).catch((error: unknown) => error)
    await Promise.race([started, delay(5000).then(() => { throw new Error('save did not start') })])
    assert.equal(f.temporaryPaths.flat().length, 2)
    controller.abort(new Error('client-disconnected'))
    await pending
    releaseSave()
    for (let attempt = 0; attempt < 100; attempt++) {
      const remaining = await Promise.all(f.temporaryPaths.flat().map((filename) => fs.stat(filename).then(() => true, () => false)))
      if (!remaining.some(Boolean) && f.queries.some(({ sql }) => sql === 'ROLLBACK')) break
      await delay(10)
    }
    for (const filename of f.temporaryPaths.flat()) await assert.rejects(fs.stat(filename), { code: 'ENOENT' })
    assert.ok(f.queries.some(({ sql }) => sql === 'ROLLBACK'))
    assert.deepEqual(await fs.readdir(path.join(f.directory, 'production-order-assets', 'media-order')), [])
  })
}

test('ordinary attachments are rejected above 1024MB while the client is still sending', { timeout: 120_000 }, async (t) => {
  const f = await fixture(t, 'moldImages', { status: '待指派跟单员', role: 'sales' })
  const address = await f.listen()
  const boundary = 'production-limited-upload-boundary'
  const header = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="dxfFiles"; filename="drawing.dxf"\r\nContent-Type: application/octet-stream\r\n\r\n`)
  const bytes = Buffer.alloc(16 * 1024 * 1024, 5)
  let request!: http.ClientRequest
  try {
    const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      request = http.request(address + '/api/production-workspace/media-order', {
        method: 'PATCH',
        headers: { cookie: 'test_session=test', 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': header.length + 65 * bytes.length + 1024 * 1024 },
      }, (response) => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => { text += chunk })
        response.on('end', () => resolve({ status: response.statusCode!, body: text }))
        response.on('error', reject)
      })
      request.on('error', reject)
      request.setTimeout(60_000, () => request.destroy(new Error('server did not reject during upload')))
      request.write(header)
      void (async () => {
        for (let count = 0; count < 65; count++) if (!request.write(bytes)) await once(request, 'drain')
      })().catch(reject)
    })
    assert.equal(response.status, 413, response.body)
    assert.equal(JSON.parse(response.body).error, 'production_order_attachment_too_large')
    assert.ok(!request.writableEnded, 'response must precede the end of the request')
    assert.ok(!f.queries.some(({ sql }) => sql.includes('INSERT INTO file_assets')))
  } finally {
    request?.destroy()
  }
})

test('sales cannot upload mold media through a stale page after the responsibility change', async (t) => {
  const f = await fixture(t, 'moldImages', { role: 'sales' })
  const response = await f.upload([photo, video])
  assert.equal(response.statusCode, 403, response.body)
  assert.equal(response.json().error, 'production_order_save_forbidden')
  assert.equal(f.queries.some(({ sql }) => sql.includes('INSERT INTO file_assets') || sql.startsWith('UPDATE production_orders')), false)
})
