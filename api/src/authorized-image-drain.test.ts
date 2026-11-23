import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { buildApp } from './app.js'
import { sendAuthorizedImage } from './authorized-image-response.js'

function gate() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

for (const phase of ['source', 'conversion'] as const) {
  test(`canceled image during ${phase} finishes drain while an unfinished write stays counted`, { timeout: 15000 }, async t => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-image-drain-test-'))
    const config = loadConfig({ NODE_ENV: 'production', BUSINESS_DATA_DIR: directory, INTERNAL_DRAIN_TOKEN: 'isolated-image-drain-test' })
    const writeGate = gate(), imageGate = gate(), entered = gate(), finished = gate(), disconnected = gate()
    let waitForDrain!: () => Promise<void>
    const app = await buildApp(config, null, { registerDrainWait: wait => { waitForDrain = wait } })
    app.log.level = 'silent'
    const original = { buffer: makePng(32, 32), contentType: 'image/png' }
    if (phase === 'conversion') {
      const converted = await sharp(original.buffer).webp().toBuffer()
      t.mock.method(sharp.prototype as unknown as { toBuffer: () => Promise<Buffer> }, 'toBuffer', async () => {
        entered.release()
        await imageGate.promise
        return converted
      })
    }
    app.post('/test/pending-write', async () => {
      await writeGate.promise
      return { status: 'committed' }
    })
    app.get('/test/image', async (request, reply) => {
      reply.raw.once('close', disconnected.release)
      if (phase === 'source') {
        entered.release()
        await imageGate.promise
      }
      try {
        return await sendAuthorizedImage(request, reply, config, original, 'private')
      } finally { finished.release() }
    })
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const headers = { 'x-aibj-internal-token': config.INTERNAL_DRAIN_TOKEN! }
    const write = app.inject({ method: 'POST', url: '/test/pending-write' })
    // Start the injected request before waiting on the real image request.
    const writeResult = write.then(response => response)
    const client = http.get(`${address}/test/image?preview=thumb`)
    client.on('error', () => {})
    try {
      await entered.promise
      client.destroy()
      await disconnected.promise
      await app.inject({ method: 'POST', url: '/internal/drain', headers })
      let drained = false
      const drain = waitForDrain().then(() => { drained = true })
      const status = async () => (await app.inject({ url: '/internal/status', headers })).json().activeRequests
      // Neither a dead client nor the sweep may release a running handler.
      await new Promise(resolve => setTimeout(resolve, 300))
      if (phase === 'source') assert.equal(await status(), 2)
      imageGate.release()
      await finished.promise
      await new Promise(resolve => setTimeout(resolve, 600))
      assert.equal(await status(), 1, 'only the unfinished write must remain after image completion')
      assert.equal(drained, false, 'canceling an image cannot prematurely release a pending save')
      writeGate.release()
      assert.deepEqual((await writeResult).json(), { status: 'committed' })
      await drain
      assert.equal(await status(), 0)
    } finally {
      client.destroy()
      imageGate.release()
      writeGate.release()
      await writeResult
      await app.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
}
