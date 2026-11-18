import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, openSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { get } from 'node:http'
import test from 'node:test'
import { setTimeout } from 'node:timers'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { cleanLogEnvironment } from './test-support/log-process-environment.mjs'

// Uses the real application factory, request child loggers and error handler.
// Replacing its log stream with a raw Pino destination must fail this check.
test('real Fastify HTTP request and error logs rotate before exit with no bootstrap spill or record loss', { timeout: 90_000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-fastify-logs-'))
  const managed = path.join(directory, 'managed')
  const out = path.join(directory, 'api.out.log.bootstrap')
  const err = path.join(directory, 'api.err.log.bootstrap')
  const scriptUrl = name => pathToFileURL(path.resolve(name)).href
  const count = 600
  const source = `
import { buildApp } from ${JSON.stringify(scriptUrl('api/src/app.ts'))};
import { loadConfig } from ${JSON.stringify(scriptUrl('shared/config.ts'))};
import { get } from 'node:http';
globalThis.fetch = () => { throw new Error('external_network_forbidden'); };
const app = await buildApp(loadConfig({NODE_ENV:'production', API_HOST:'127.0.0.1'}), null);
app.get('/__log_pressure/:index', async request => {
  const index = Number(request.params.index);
  request.log.info({index, payload:'中'.repeat(10000)}, 'request-pressure');
  throw new Error('expected-request-failure-' + index);
});
await app.listen({host:'127.0.0.1',port:0});
const address = app.server.address();
for(let index = 0; index < ${count}; index++) {
  await new Promise((resolve, reject) => {
    const request = get({host:'127.0.0.1',port:address.port,path:'/__log_pressure/'+index+'?token=synthetic-private-value'}, response => {
      if(response.statusCode !== 500) reject(new Error('expected_500'));
      response.resume();
      response.on('end', resolve);
    });
    request.on('error', reject);
  });
}
const pino = (await import('pino')).default;
const stream = app.log[pino.symbols.streamSym];
const sameStream = stream === process.stdout;
process.send({ready:true, sameStream});
await new Promise(resolve => process.once('message', resolve));
await app.close();
`
  // No .env or inherited service configuration enters the real app process.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['SYSTEMROOT', 'WINDIR', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'COMSPEC'].includes(key.toUpperCase())))
  Object.assign(env, {
    AIBJ_TEST_MODE: '1', NODE_ENV: 'test', BUSINESS_DATA_DIR: directory,
    AIBJ_MANAGED_LOG_DIR: managed, AIBJ_MANAGED_LOG_OUT: 'api.out.log', AIBJ_MANAGED_LOG_ERR: 'api.err.log',
  })
  const descriptors = [openSync(out, 'wx'), openSync(err, 'wx')]
  let child
  try {
    child = spawn(process.execPath, ['--import', scriptUrl('scripts/log-sink.mjs'), '--import', 'tsx', '--input-type=module', '--eval', source], {
      env, windowsHide: true, stdio: ['ignore', ...descriptors, 'ipc'],
    })
    descriptors.forEach(closeSync)
    const closed = once(child, 'exit')
    const ready = await Promise.race([
      once(child, 'message').then(([message]) => message),
      closed.then(async ([code]) => { throw new Error(`child_exit_${code}: ${await readFile(err, 'utf8')}`) }),
    ])
    assert.equal(ready.ready, true)
    // Examine the files while the HTTP server and its logger are still alive.
    assert.equal(child.exitCode, null)
    assert.equal((await stat(out)).size, 0, 'request logs must not spill into redirected stdout')
    assert.equal((await stat(err)).size, 0, 'request errors must not spill into redirected stderr')
    assert.equal(ready.sameStream, true, 'Fastify must explicitly use the managed stdout stream')
    const names = (await readdir(path.join(managed, 'archive'))).filter(name => name.endsWith('.gz')).sort()
    assert.ok(names.length > 0, 'pressure must cross the real 16 MiB segment limit')
    const raw = []
    for (const name of names) {
      const file = path.join(managed, 'archive', name)
      const bytes = gunzipSync(await readFile(file))
      const manifest = JSON.parse(await readFile(`${file}.json`, 'utf8'))
      assert.equal(bytes.length, manifest.bytes)
      assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256)
      assert.equal(manifest.source, 'api.out.log')
      raw.push(bytes)
    }
    raw.push(await readFile(path.join(managed, 'api.out.log')))
    const text = Buffer.concat(raw).toString('utf8')
    assert.ok(!text.includes('synthetic-private-value'), 'real request URL serializer must keep secrets out of all segments')
    const entries = text.trim().split('\n').map(line => JSON.parse(line))
    const requests = entries.filter(entry => entry.msg === 'incoming request')
    const completed = entries.filter(entry => entry.msg === 'request completed')
    const errors = entries.filter(entry => entry.msg === 'Unhandled request error')
    const payloads = entries.filter(entry => entry.msg === 'request-pressure')
    assert.equal(requests.length, count)
    assert.equal(completed.length, count)
    assert.equal(errors.length, count)
    assert.equal(payloads.length, count)
    for (let index = 0; index < count; index++) {
      const payload = payloads[index]
      assert.equal(payload.index, index)
      assert.equal(payload.payload, '中'.repeat(10000))
      assert.equal(requests[index].reqId, payload.reqId)
      assert.equal(errors[index].reqId, payload.reqId)
      assert.equal(errors[index].level, 50)
      assert.equal(errors[index].err.message, `expected-request-failure-${index}`)
      assert.equal(completed[index].reqId, payload.reqId)
      assert.equal(completed[index].res.statusCode, 500)
    }
    assert.ok((await stat(path.join(managed, 'api.out.log'))).size <= 16 * 1024 * 1024)
    const live = (await readdir(managed)).filter(name => name.endsWith('.log'))
    const sizes = await Promise.all(live.map(name => stat(path.join(managed, name))))
    assert.ok(sizes.reduce((sum, item) => sum + item.size, 0) <= 256 * 1024 * 1024)
    child.send('close')
    assert.equal((await closed)[0], 0, await readFile(err, 'utf8'))
    assert.equal((await stat(out)).size, 0)
    assert.equal((await stat(err)).size, 0)
  } finally {
    if (child && child.exitCode === null) {
      child.send('close')
      await once(child, 'exit')
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('real Fastify remains alive when the managed sink fails and permanently falls back to original output', { timeout: 60_000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-fastify-log-fault-'))
  const managed = path.join(directory, 'managed')
  const scriptUrl = name => pathToFileURL(path.resolve(name)).href
  const source = `
import { buildApp } from ${JSON.stringify(scriptUrl('api/src/app.ts'))};
import { loadConfig } from ${JSON.stringify(scriptUrl('shared/config.ts'))};
const app = await buildApp(loadConfig({NODE_ENV:'production', API_HOST:'127.0.0.1'}), null);
app.get('/__log_fault', async request => {
  request.log.info({probe:'real-api-log-fault'}, 'real-api-log-fault');
  throw new Error('synthetic-api-log-fault');
});
await app.listen({host:'127.0.0.1',port:0});
process.send({ready:true,port:app.server.address().port});
await new Promise(resolve => process.once('message', resolve));
await new Promise(resolve => process.once('message', resolve));
await app.close();
`
  const env = cleanLogEnvironment(directory)
  Object.assign(env, { AIBJ_TEST_MODE: '1', NODE_ENV: 'test', BUSINESS_DATA_DIR: directory })
  const child = spawn(process.execPath, ['--import', scriptUrl('scripts/log-sink.mjs'), '--import', 'tsx', '--input-type=module', '--eval', source], {
    env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const closed = once(child, 'exit')
  const stdout = [], stderr = []
  child.stdout.on('data', bytes => stdout.push(bytes))
  child.stderr.on('data', bytes => stderr.push(bytes))
  const request = port => new Promise((resolve, reject) => {
    const req = get({ host: '127.0.0.1', port, path: '/__log_fault' }, response => {
      const body = []
      response.on('data', bytes => body.push(bytes))
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(body).toString('utf8') }))
    })
    req.on('error', reject)
  })
  try {
    const ready = await Promise.race([
      once(child, 'message').then(([value]) => value),
      closed.then(([code]) => { throw new Error(`child_exit_${code}:${Buffer.concat(stderr)}`) }),
    ])
    assert.equal(ready.ready, true)
    await rm(managed, { recursive: true, force: true })
    await writeFile(managed, 'blocked-by-test')
    const first = await request(ready.port)
    assert.equal(first.status, 500)
    await new Promise(resolve => setTimeout(resolve, 250))
    assert.equal(child.exitCode, null, Buffer.concat(stderr).toString())
    await rm(managed, { force: true })
    await mkdir(managed)
    const second = await request(ready.port)
    assert.equal(second.status, 500)
    await new Promise(resolve => setTimeout(resolve, 250))
    assert.equal(child.exitCode, null, Buffer.concat(stderr).toString())
    assert.equal((await readdir(managed)).length, 0, 'sticky fallback must not retry a repaired managed directory')
    child.send('first-done')
    child.send('second-done')
    assert.equal((await closed)[0], 0, Buffer.concat(stderr).toString())
    const errorText = Buffer.concat(stderr).toString()
    const outputText = Buffer.concat(stdout).toString()
    assert.equal(errorText.split('managed_logging_degraded').length - 1, 1)
    assert.match(outputText, /real-api-log-fault/)
    assert.match(outputText, /synthetic-api-log-fault/)
  } finally {
    if (child.exitCode === null) {
      child.kill()
      await closed
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
