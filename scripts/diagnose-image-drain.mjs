/* global Buffer, console, fetch, process, setTimeout */
// Read a release's code, then reproduce image cancellation on a random loopback
// port with synthetic bytes and no database. Never start the release entrypoint.
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

if (process.argv.length !== 4 || process.argv[2] !== '--release-dir') {
  throw new Error('Usage: node scripts/diagnose-image-drain.mjs --release-dir <release-directory>')
}
const releaseRoot = path.resolve(process.argv[3])
const importRelease = relative => import(pathToFileURL(path.join(releaseRoot, 'dist', relative)).href)
const { buildApp } = await importRelease('api/src/app.js')
const { loadConfig } = await importRelease('shared/config.js')
const { sendAuthorizedImage } = await importRelease('api/src/authorized-image-response.js')
const temporaryParent = path.resolve(os.tmpdir())
const directory = await mkdtemp(path.join(temporaryParent, 'aibj-image-drain-'))
const token = 'isolated-image-drain-diagnostic'
const config = loadConfig({ NODE_ENV: 'production', BUSINESS_DATA_DIR: directory, INTERNAL_DRAIN_TOKEN: token })
const app = await buildApp(config, null)
app.log.level = 'silent'
const original = {
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4b8AAAAASUVORK5CYII=', 'base64'),
  contentType: 'image/png',
}
let started, release
const entered = new Promise(resolve => { started = resolve })
const sourceReady = new Promise(resolve => { release = resolve })
let client, handlerFinished = false
app.get('/diagnostic/image-control', (request, reply) => sendAuthorizedImage(request, reply, config, original, 'private'))
app.get('/diagnostic/image-cancel', async (request, reply) => {
  started()
  await sourceReady
  try {
    return await sendAuthorizedImage(request, reply, config, original, 'private')
  } finally { handlerFinished = true }
})
try {
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const headers = { 'x-aibj-internal-token': token }
  const control = await fetch(`${address}/diagnostic/image-control?preview=thumb`)
  assert.equal(control.status, 200)
  await control.arrayBuffer()
  const before = (await app.inject({ method: 'GET', url: '/internal/status', headers })).json()
  assert.equal(before.activeRequests, 0, 'A normal image response must finish')
  client = http.get(`${address}/diagnostic/image-cancel?preview=thumb`)
  client.on('error', () => {})
  await entered
  const closed = new Promise(resolve => client.once('close', resolve))
  client.destroy()
  await closed
  await new Promise(resolve => setTimeout(resolve, 30))
  release()
  const finishedDeadline = Date.now() + 5000
  while (!handlerFinished && Date.now() < finishedDeadline) await new Promise(resolve => setTimeout(resolve, 10))
  await app.inject({ method: 'POST', url: '/internal/drain', headers })
  // The production sweep runs every 250ms; observe more than two full sweeps.
  await new Promise(resolve => setTimeout(resolve, 600))
  const after = (await app.inject({ method: 'GET', url: '/internal/status', headers })).json()
  const passed = handlerFinished && after.activeRequests === 0
  console.log(JSON.stringify({
    passed, release: path.basename(releaseRoot), databaseConnected: false,
    normalImageActiveRequests: before.activeRequests, canceledImageHandlerFinished: handlerFinished,
    afterDrainSweep: after,
  }, null, 2))
  if (!passed) process.exitCode = 1
} finally {
  client?.destroy()
  release()
  await app.close()
  assert.equal(path.dirname(path.resolve(directory)), temporaryParent)
  await rm(directory, { recursive: true, force: true })
}
