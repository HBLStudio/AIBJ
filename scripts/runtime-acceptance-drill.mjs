/* global Buffer, clearTimeout, console, fetch, process, setTimeout */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const runtimeScript = path.join(root, 'scripts', 'windows', 'Test-AIBJRuntime.ps1')

function argument(name) {
  const index = process.argv.indexOf(name)
  if (index >= 0) return process.argv[index + 1]
  return process.argv.find((value) => value.startsWith(`${name}=`))?.slice(name.length + 1)
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = http.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

function run(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, ...options })
    const stdout = []
    const stderr = []
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill()
      reject(new Error(`${path.basename(file)} timed out`))
    }, options.timeoutMs ?? 20_000)
    child.stdout?.on('data', (chunk) => stdout.push(chunk))
    child.stderr?.on('data', (chunk) => stderr.push(chunk))
    child.once('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code, signal) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ child, code: code ?? -1, signal, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') })
    })
  })
}

function waitForExit(child, timeoutMs = 5_000) {
  if (!child || child.exitCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

async function stopTree(child) {
  if (!child || child.exitCode !== null) return
  await run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeoutMs: 5_000 }).catch(() => {})
  await waitForExit(child)
}

async function waitFor(url) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.status === 200) return response
    } catch { /* the process may still be binding */ }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`endpoint did not become ready: ${url}`)
}

const apiSource = `
import http from 'node:http'
const releaseId = process.env.AIBJ_RELEASE_ID
const server = http.createServer((request, response) => {
  if (request.url === '/readyz' || request.url === '/healthz') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ status: 'ready', releaseId }))
    return
  }
  if (request.url === '/api/auth/config') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ configured: true, releaseId }))
    return
  }
  if (request.url === '/api/quotes/events' && request.headers.cookie === 'aibj_runtime_session=ok') {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    response.write('event: ready\\ndata: {"ok":true}\\n\\n')
    return
  }
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ releaseId }))
})
server.listen(Number(process.env.API_PORT), '127.0.0.1')
process.on('SIGTERM', () => server.close(() => process.exit(0)))
`

const workerSource = `
import { writeFileSync, rmSync } from 'node:fs'
const readyFile = process.env.WORKER_READY_FILE
writeFileSync(readyFile, String(process.pid), 'utf8')
const timer = setInterval(() => {}, 1000)
function stop() { clearInterval(timer); rmSync(readyFile, { force: true }); process.exit(0) }
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
`

async function main() {
  const caddyArgument = argument('--caddy-exe') || process.env.AIBJ_CADDY_EXE
  if (!caddyArgument) throw new Error('Pass --caddy-exe C:\\path\\to\\caddy.exe or set AIBJ_CADDY_EXE')
  const caddyExe = path.resolve(caddyArgument)
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-runtime-drill-'))
  let api
  let worker
  let caddy
  const caddyErrors = []
  try {
    const releaseId = 'runtime-drill'
    const releaseDir = path.join(tempRoot, 'releases', releaseId)
    const apiEntry = path.join(releaseDir, 'dist', 'api', 'src', 'index.js')
    const workerEntry = path.join(releaseDir, 'dist', 'worker', 'src', 'index.js')
    const webRoot = path.join(releaseDir, 'web')
    const readyFile = path.join(releaseDir, 'worker.ready')
    const stopFile = path.join(releaseDir, 'worker.stop')
    const statePath = path.join(tempRoot, 'deploy', 'state.json')
    const configPath = path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile')
    await mkdir(path.dirname(apiEntry), { recursive: true })
    await mkdir(path.dirname(workerEntry), { recursive: true })
    await mkdir(path.join(webRoot, 'assets'), { recursive: true })
    await mkdir(path.dirname(configPath), { recursive: true })
    await writeFile(path.join(tempRoot, 'package.json'), '{"type":"module"}', 'utf8')
    await writeFile(apiEntry, apiSource.trimStart(), 'utf8')
    await writeFile(workerEntry, workerSource.trimStart(), 'utf8')
    await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>AIBJ runtime drill</title><script type="module" src="/assets/runtime-entry.js"></script><link rel="modulepreload" href="/assets/runtime-preload.js"><link rel="stylesheet" href="/assets/runtime.css">', 'utf8')
    await writeFile(path.join(webRoot, 'assets', 'runtime-entry.js'), 'export const release = "runtime-drill"\n', 'utf8')
    await writeFile(path.join(webRoot, 'assets', 'runtime-preload.js'), 'export const preload = "runtime-drill"\n', 'utf8')
    await writeFile(path.join(webRoot, 'assets', 'runtime.css'), 'body{--release:runtime-drill}\n', 'utf8')

    const apiPort = await freePort()
    const proxyPort = await freePort()
    const env = { ...process.env, API_PORT: String(apiPort), AIBJ_RELEASE_ID: releaseId, WORKER_READY_FILE: readyFile, WORKER_STOP_FILE: stopFile, AIBJ_RUNTIME_SSE_COOKIE: 'aibj_runtime_session=ok' }
    api = spawn(process.execPath, [apiEntry], { cwd: tempRoot, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    worker = spawn(process.execPath, [workerEntry], { cwd: tempRoot, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    await waitFor(`http://127.0.0.1:${apiPort}/readyz`)
    const directApiConfig = await fetch(`http://127.0.0.1:${apiPort}/api/auth/config`)
    assert.equal(directApiConfig.status, 200)
    const readyDeadline = Date.now() + 5_000
    while (Date.now() < readyDeadline) {
      try {
        if ((await readFile(readyFile, 'utf8')).trim() === String(worker.pid)) break
      } catch { /* worker may still be starting */ }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.equal((await readFile(readyFile, 'utf8')).trim(), String(worker.pid))
    await writeFile(statePath, JSON.stringify({ releaseId, releaseDir, apiPort, apiPid: api.pid, workerPid: worker.pid, workerReadyFile: readyFile, workerStopFile: stopFile, siteAddress: `http://127.0.0.1:${proxyPort}` }), 'utf8')

    const template = await readFile(path.join(root, 'deploy', 'caddy', 'Caddyfile.template'), 'utf8')
    const config = `{
    admin off
}
${template.replace('{{SITE_ADDRESS}}', `http://127.0.0.1:${proxyPort}`).replaceAll('{{API_PORT}}', String(apiPort)).replaceAll('{{WEB_ROOT}}', webRoot.replaceAll('\\\\', '/'))}`
    await writeFile(configPath, config, 'ascii')
    const validation = await run(caddyExe, ['validate', '--config', configPath, '--adapter', 'caddyfile'], { cwd: tempRoot, stdio: ['ignore', 'pipe', 'pipe'] })
    assert.equal(validation.code, 0, `${validation.stdout}\n${validation.stderr}`)
    caddy = spawn(caddyExe, ['run', '--config', configPath, '--adapter', 'caddyfile'], { cwd: tempRoot, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    caddy.stderr.on('data', (chunk) => caddyErrors.push(chunk.toString('utf8')))
    await waitFor(`http://127.0.0.1:${proxyPort}/readyz`)
    const proxiedApiConfig = await fetch(`http://127.0.0.1:${proxyPort}/api/auth/config`)
    assert.equal(proxiedApiConfig.status, 200, caddyErrors.join(''))
    const missingAsset = await fetch(`http://127.0.0.1:${proxyPort}/assets/runtime-missing.js`)
    assert.equal(missingAsset.status, 404, caddyErrors.join(''))

    const pwsh = process.env.AIBJ_PWSH_EXE || 'pwsh.exe'
    const nodeExe = process.execPath
    const check = await run(pwsh, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runtimeScript, '-ProjectRoot', tempRoot, '-CaddyExe', caddyExe, '-NodeExe', nodeExe, '-CaddyConfigPath', configPath, '-StatePath', statePath, '-ProxyHealthUrl', `http://127.0.0.1:${proxyPort}/readyz`, '-PublicBaseUrl', `http://127.0.0.1:${proxyPort}`, '-SseUrl', `http://127.0.0.1:${proxyPort}/api/quotes/events`, '-SseCookieEnvironmentVariable', 'AIBJ_RUNTIME_SSE_COOKIE', '-RequestCount', '3', '-RequestIntervalMilliseconds', '50'], { cwd: root, env: { ...process.env, AIBJ_RUNTIME_SSE_COOKIE: 'aibj_runtime_session=ok' }, stdio: ['ignore', 'pipe', 'pipe'] })
    assert.equal(check.code, 0, `${check.stdout}\n${check.stderr}`)
    const jsonStart = check.stdout.indexOf('{')
    const jsonEnd = check.stdout.lastIndexOf('}')
    assert.ok(jsonStart >= 0 && jsonEnd > jsonStart, `runtime gate did not emit JSON: ${check.stdout}`)
    const result = JSON.parse(check.stdout.slice(jsonStart, jsonEnd + 1))
    assert.equal(result.status, 'passed')
    assert.equal(result.releaseId, releaseId)
    assert.equal(result.endpoints.length, 9)
    const expectedEndpointLabels = ['Local proxy', 'Proxy API route', 'Proxy web root', 'Proxy web startup assets', 'Public endpoint', 'Public API route', 'Public web root', 'Public web startup assets', 'SSE endpoint']
    assert.deepEqual(result.endpoints.map((endpoint) => endpoint.label).sort(), expectedEndpointLabels.sort())
    for (const endpoint of result.endpoints.filter((entry) => entry.label !== 'SSE endpoint')) {
      assert.equal(endpoint.requests, 3, `${endpoint.label} request count`)
      assert.equal(endpoint.successes, 3, `${endpoint.label} success count`)
      if (endpoint.expectedStatus !== undefined) {
        assert.equal(endpoint.expectedStatus, 200, `${endpoint.label} expected status`)
      }
    }
    const strictCheck = await run(pwsh, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runtimeScript, '-RequireProductionChecks', '-ProjectRoot', tempRoot, '-CaddyExe', caddyExe, '-NodeExe', nodeExe, '-CaddyConfigPath', configPath, '-StatePath', statePath, '-ProxyHealthUrl', `http://127.0.0.1:${proxyPort}/readyz`, '-RequestCount', '1', '-RequestIntervalMilliseconds', '50'], { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    assert.equal(strictCheck.code, 2, `${strictCheck.stdout}\n${strictCheck.stderr}`)
    assert.match(strictCheck.stdout, /RequireProductionChecks requires PublicBaseUrl/)
    assert.match(strictCheck.stdout, /RequireProductionChecks requires SseCookieEnvironmentVariable/)
    assert.match(strictCheck.stdout, /RequireProductionChecks requires CaddyServiceName/)
    assert.match(strictCheck.stdout, /RequireProductionChecks requires WatcherServiceName/)
    const staleReadyTimestamp = new Date(Date.now() - 60_000).toISOString()
    await writeFile(readyFile, `${worker.pid}\n`, 'utf8')
    await utimes(readyFile, new Date(staleReadyTimestamp), new Date(staleReadyTimestamp))
    const staleHeartbeatCheck = await run(pwsh, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runtimeScript, '-ProjectRoot', tempRoot, '-CaddyExe', caddyExe, '-NodeExe', nodeExe, '-CaddyConfigPath', configPath, '-StatePath', statePath, '-ProxyHealthUrl', `http://127.0.0.1:${proxyPort}/readyz`, '-RequestCount', '1', '-RequestIntervalMilliseconds', '50'], { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    assert.equal(staleHeartbeatCheck.code, 2, `${staleHeartbeatCheck.stdout}\n${staleHeartbeatCheck.stderr}`)
    assert.match(staleHeartbeatCheck.stdout, /Active Worker heartbeat is stale or from the future/)
    console.log(JSON.stringify({ status: result.status, releaseId, apiPort, proxyPort, endpoints: result.endpoints }))
  } finally {
    await stopTree(caddy)
    await stopTree(worker)
    await stopTree(api)
    await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch((error) => console.error(`Warning: unable to remove ${tempRoot}: ${error.message}`))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.stack || error.message)
    process.exitCode = 1
  })
}
