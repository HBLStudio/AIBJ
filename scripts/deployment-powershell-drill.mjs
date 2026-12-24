/* global Buffer, clearTimeout, console, fetch, process, setTimeout */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { candidatePermissionFixture } from './deployment-candidate-permission-fixture.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publishScript = path.join(projectRoot, 'scripts', 'windows', 'Publish-AIBJ.ps1')
const rollbackScript = path.join(projectRoot, 'scripts', 'windows', 'Rollback-AIBJ.ps1')
const recoveryScript = path.join(projectRoot, 'scripts', 'windows', 'Recover-AIBJActiveRelease.ps1')
const watcherScript = path.join(projectRoot, 'scripts', 'windows', 'Watch-AIBJActiveRelease.ps1')

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) return resolve()
    server.close(() => resolve())
  })
}

async function freePort() {
  const server = http.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  await closeServer(server)
  return port
}

function run(file, args, env, timeoutMs = 600_000) {
  const fileIndex = args.indexOf('-File')
  const label = fileIndex >= 0 ? path.basename(args[fileIndex + 1]) : path.basename(file)
  console.info(`[drill] ${label} started`)
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: projectRoot, env, windowsHide: true })
    const stdout = []
    const stderr = []
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill()
      reject(new Error(`${label} timed out after ${timeoutMs}ms\n${Buffer.concat(stdout).toString('utf8')}\n${Buffer.concat(stderr).toString('utf8')}`))
    }, timeoutMs)
    child.stdout.on('data', (chunk) => stdout.push(chunk))
    child.stderr.on('data', (chunk) => stderr.push(chunk))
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
      console.info(`[drill] ${label} exited ${code}`)
      resolve({ code: code ?? -1, signal, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') })
    })
  })
}

async function writeFakeTools(binDir) {
  const caddySource = `
import { readFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'
const args = process.argv.slice(2)
const command = args[0]
const configIndex = args.indexOf('--config')
const configPath = configIndex >= 0 ? args[configIndex + 1] : ''
if (!configPath) process.exit(2)
if (command === 'validate') {
  if (process.env.AIBJ_DRILL_CADDY_FAIL_VALIDATE === '1') process.exit(1)
  const config = readFileSync(configPath, 'utf8')
  if (config.includes('{{') || !config.includes('reverse_proxy')) process.exit(1)
  process.exit(0)
}
if (command === 'reload') {
  if (process.env.AIBJ_DRILL_CADDY_FAIL_RELOAD === '1') process.exit(1)
  const config = readFileSync(configPath, 'utf8')
  const match = config.match(/reverse_proxy\\s+127\\.0\\.0\\.1:(\\d+)/)
  if (!match) process.exit(1)
  writeFileSync(process.env.AIBJ_DRILL_CADDY_STATE, match[1], 'utf8')
  process.exit(0)
}
process.exit(2)
`
  await writeFile(path.join(binDir, 'fake-caddy.mjs'), caddySource.trimStart(), 'utf8')
  await writeFile(path.join(binDir, 'caddy.cmd'), `@echo off\r\nnode "%~dp0fake-caddy.mjs" %*\r\n`, 'utf8')
  await writeFile(path.join(binDir, 'npm.cmd'), '@echo off\r\nexit /b 0\r\n', 'utf8')
}

const apiSource = `
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import process from 'node:process'
const releaseId = process.env.AIBJ_RELEASE_ID || ''
const eventFile = process.env.AIBJ_DRILL_EVENT_FILE
const businessRouteFailureFile = process.env.AIBJ_DRILL_BUSINESS_ROUTE_FAILURE_FILE
const statusFailureFile = process.env.AIBJ_DRILL_STATUS_FAILURE_FILE
const activeRequestFile = process.env.AIBJ_DRILL_ACTIVE_REQUEST_FILE
let draining = false
function event(name) { appendFileSync(eventFile, JSON.stringify({ name, releaseId, pid: process.pid }) + '\\n') }
function failureMatches(filePath) {
  const rule = filePath && existsSync(filePath) ? readFileSync(filePath, 'utf8').trim() : ''
  return rule === '*' || rule === releaseId || (rule.startsWith('except:') && rule !== 'except:' + releaseId)
}
function activeRequests() { return failureMatches(activeRequestFile) ? 1 : 0 }
function send(response, statusCode, body) {
  const payload = JSON.stringify(body)
  response.writeHead(statusCode, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) })
  response.end(payload)
}
const server = http.createServer((request, response) => {
  event('request:' + request.url)
  if (request.url === '/readyz') return send(response, 200, { status: 'ready', releaseId })
  if (request.url === '/healthz') return send(response, 200, { status: 'ok' })
  if (request.url === '/internal/status' && failureMatches(statusFailureFile)) {
    event('status-failed')
    return send(response, 503, { releaseId })
  }
  if (request.url === '/internal/status') return send(response, 200, { draining, activeRequests: activeRequests() })
  if (request.url === '/internal/drain') { draining = true; event('drain'); return send(response, 200, { draining, activeRequests: activeRequests() }) }
  if (request.url === '/internal/shutdown') {
    event('shutdown')
    send(response, 200, { shuttingDown: true, activeRequests: activeRequests() })
    setImmediate(() => server.close(() => process.exit(0)))
    return
  }
  if (request.url === '/') {
    const body = '<!doctype html><html><head><link rel="modulepreload" href="/assets/index-drill.js"><link rel="stylesheet" href="/assets/index-drill.css"></head><body><script type="module" src="/assets/index-drill.js"></script></body></html>'
    response.writeHead(draining ? 503 : 200, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(body) })
    response.end(body)
    return
  }
  if (request.url === '/api/auth/config' && failureMatches(businessRouteFailureFile)) {
    event('business-route-failed')
    return send(response, 503, { releaseId })
  }
  send(response, draining ? 503 : 200, { releaseId })
})
server.listen(Number(process.env.API_PORT), '127.0.0.1', () => event('started'))
process.on('SIGTERM', () => server.close(() => process.exit(0)))
`

const workerSource = `
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import process from 'node:process'
const stopFile = process.env.WORKER_STOP_FILE
const readyFile = process.env.WORKER_READY_FILE
const eventFile = process.env.AIBJ_DRILL_EVENT_FILE
const releaseId = process.env.AIBJ_RELEASE_ID || ''
const stopBlockFile = process.env.AIBJ_DRILL_WORKER_STOP_BLOCK_FILE
function event(name) { appendFileSync(eventFile, JSON.stringify({ name, releaseId, pid: process.pid }) + '\\n') }
function stopBlocked() {
  if (!stopBlockFile || !existsSync(stopBlockFile)) return false
  const rule = readFileSync(stopBlockFile, 'utf8').trim()
  return rule === '*' || rule === releaseId || (rule.startsWith('except:') && rule !== 'except:' + releaseId)
}
writeFileSync(readyFile, String(process.pid), 'utf8')
event('worker-started')
let stopBlockedReported = false
let lastHeartbeatAt = Date.now()
const timer = setInterval(() => {
  if (Date.now() - lastHeartbeatAt >= 1000) {
    writeFileSync(readyFile, String(process.pid), 'utf8')
    lastHeartbeatAt = Date.now()
  }
  try {
    if (readFileSync(stopFile, 'utf8').trim() === String(process.pid)) {
      if (stopBlocked()) {
        if (!stopBlockedReported) event('worker-stop-blocked')
        stopBlockedReported = true
        return
      }
      event('worker-stop')
      rmSync(readyFile, { force: true })
      clearInterval(timer)
      process.exit(0)
    }
  } catch { }
}, 25)
process.on('SIGTERM', () => { clearInterval(timer); process.exit(0) })
`

function proxyRequest(caddyStatePath, request, response) {
  if (request.url === '/assets/index-drill.js') {
    const body = 'console.log("drill")'
    response.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'content-length': Buffer.byteLength(body) })
    response.end(body)
    return
  }
  if (request.url === '/assets/index-drill.css') {
    const body = 'body{margin:0}'
    response.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'content-length': Buffer.byteLength(body) })
    response.end(body)
    return
  }
  if (request.url?.startsWith('/assets/')) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    response.end('not found')
    return
  }
  let targetPort = 0
  try { targetPort = Number(readFileSync(caddyStatePath, 'utf8').trim()) } catch { targetPort = 0 }
  if (!targetPort) {
    response.writeHead(503)
    response.end('no target')
    return
  }
  const upstream = http.request({ hostname: '127.0.0.1', port: targetPort, path: request.url, method: request.method, headers: request.headers }, (upstreamResponse) => {
    response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers)
    upstreamResponse.pipe(response)
  })
  upstream.once('error', () => {
    if (!response.headersSent) response.writeHead(502)
    response.end()
  })
  request.pipe(upstream)
}

async function waitForPortReady(port, releaseId) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/readyz`)
      if (response.ok && (await response.json()).releaseId === releaseId) return
    } catch { /* the process may not be listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`drill API port ${port} did not become ready`)
}

async function waitForFile(pathname, expected) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    try {
      if ((await readFile(pathname, 'utf8')).trim() === String(expected)) return
    } catch { /* the ready file may not exist yet */ }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`drill Worker ready file did not contain ${expected}`)
}

function waitForExit(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`drill process ${child.pid} did not exit`)), 5_000)
    child.once('exit', () => { clearTimeout(timer); resolve() })
    child.once('error', (error) => { clearTimeout(timer); reject(error) })
  })
}

async function stopTree(processId) {
  if (!Number.isInteger(processId) || processId <= 0) return
  try { process.kill(processId, 0) } catch (error) { if (error.code === 'ESRCH') return; throw error }
  await run('taskkill.exe', ['/PID', String(processId), '/T', '/F'], process.env, 5_000).catch(() => {})
}

async function main() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-powershell-drill-'))
  const knownPids = new Set()
  let proxy
  let eventFile
  try {
    const binDir = path.join(tempRoot, 'bin')
    const sourceRoot = path.join(tempRoot, 'source')
    const distApiDir = path.join(sourceRoot, 'dist', 'api', 'src')
    const distWorkerDir = path.join(sourceRoot, 'dist', 'worker', 'src')
    const webDistDir = path.join(sourceRoot, 'web', 'dist')
    const caddyDir = path.join(tempRoot, 'deploy', 'caddy')
    const windowsScriptsDir = path.join(tempRoot, 'scripts', 'windows')
    await mkdir(distApiDir, { recursive: true })
    await mkdir(distWorkerDir, { recursive: true })
    await mkdir(webDistDir, { recursive: true })
    await mkdir(caddyDir, { recursive: true })
    await mkdir(windowsScriptsDir, { recursive: true })
    await mkdir(binDir, { recursive: true })
    const inUseReleaseDir = path.join(tempRoot, 'releases', '20200101-000000000')
    const staleReleaseDir = path.join(tempRoot, 'releases', '20190101-000000000')
    const inUseEntry = path.join(inUseReleaseDir, 'dist', 'api', 'src', 'index.js')
    let inUseProcess
    await mkdir(path.dirname(inUseEntry), { recursive: true })
    await mkdir(staleReleaseDir, { recursive: true })
    await writeFile(path.join(tempRoot, 'package.json'), JSON.stringify({ type: 'module', scripts: { 'check:config': 'node drill-check-config.mjs', 'db:verify': 'node drill-db-verify.mjs' } }), 'utf8')
    await writeFile(path.join(sourceRoot, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8')
    await writeFile(path.join(sourceRoot, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {} } }), 'utf8')
    await writeFile(path.join(tempRoot, 'drill-check-config.mjs'), 'process.exit(0)\n', 'utf8')
    await writeFile(path.join(tempRoot, 'drill-db-verify.mjs'), 'process.exit(0)\n', 'utf8')
    await writeFile(path.join(distApiDir, 'index.js'), apiSource.trimStart(), 'utf8')
    await writeFile(path.join(distWorkerDir, 'index.js'), workerSource.trimStart(), 'utf8')
    await writeFile(path.join(webDistDir, 'index.html'), '<!doctype html><title>drill</title>', 'utf8')
    await writeFile(inUseEntry, 'setInterval(() => {}, 1000)\n', 'utf8')
    inUseProcess = spawn(process.execPath, [inUseEntry], { cwd: tempRoot, windowsHide: true })
    knownPids.add(inUseProcess.pid)
    await writeFile(path.join(caddyDir, 'Caddyfile.template'), await readFile(path.join(projectRoot, 'deploy', 'caddy', 'Caddyfile.template')), 'utf8')
    await copyFile(recoveryScript, path.join(windowsScriptsDir, 'Recover-AIBJActiveRelease.ps1'))
    await copyFile(path.join(projectRoot, 'scripts/windows/AIBJ-ProcessIdentity.ps1'), path.join(windowsScriptsDir, 'AIBJ-ProcessIdentity.ps1'))
    await copyFile(path.join(projectRoot, 'scripts/windows/AIBJ-WorkerStop.ps1'), path.join(windowsScriptsDir, 'AIBJ-WorkerStop.ps1'))
    for (const name of ['Publish-AIBJ.ps1', 'AIBJ-PublishSupport.ps1', 'AIBJ-PublishTiming.ps1', 'Cleanup-AIBJDisk.ps1', 'AIBJ-RecoverSupport.ps1', 'AIBJ-RecoverActiveRuntime.ps1', 'AIBJ-ReleaseRuntime.ps1', 'AIBJ-HostMaintenance.ps1', 'AIBJ-HostPaths.ps1']) {
      await copyFile(path.join(projectRoot, 'scripts/windows', name), path.join(windowsScriptsDir, name))
    }
    await writeFile(path.join(windowsScriptsDir, 'AIBJ-HostCandidatePermissions.ps1'), candidatePermissionFixture)
    for (const name of ['stage-release.mjs', 'release-web-resources.mjs', 'release-runtime.mjs', 'release-runtime-files.mjs', 'release-logging.mjs', 'release-logging-versions.mjs', 'log-sink.mjs', 'log-archive.mjs']) {
      await copyFile(path.join(projectRoot, 'scripts', name), path.join(tempRoot, 'scripts', name))
    }
    await writeFakeTools(binDir)

    const bluePort = await freePort()
    const greenPort = await freePort()
    const caddyStatePath = path.join(tempRoot, 'caddy-target.txt')
    const businessRouteFailureFile = path.join(tempRoot, 'business-route-failure.txt')
    const statusFailureFile = path.join(tempRoot, 'status-failure.txt')
    const activeRequestFile = path.join(tempRoot, 'active-request.txt')
    const workerStopBlockFile = path.join(tempRoot, 'worker-stop-block.txt')
    eventFile = path.join(tempRoot, 'events.ndjson')
    await writeFile(eventFile, '', 'utf8')
    proxy = http.createServer((request, response) => proxyRequest(caddyStatePath, request, response))
    await new Promise((resolve, reject) => {
      proxy.once('error', reject)
      proxy.listen(0, '127.0.0.1', resolve)
    })
    const proxyPort = proxy.address().port
    const inheritedPath = process.env.PATH || process.env.Path || ''
    const drillPath = `${binDir}${path.delimiter}${inheritedPath}`
    const env = { ...process.env, PATH: drillPath, Path: drillPath, INTERNAL_DRAIN_TOKEN: 'drill-token', AIBJ_DRILL_CADDY_STATE: caddyStatePath, AIBJ_DRILL_EVENT_FILE: eventFile, AIBJ_DRILL_BUSINESS_ROUTE_FAILURE_FILE: businessRouteFailureFile, AIBJ_DRILL_STATUS_FAILURE_FILE: statusFailureFile, AIBJ_DRILL_ACTIVE_REQUEST_FILE: activeRequestFile, AIBJ_DRILL_WORKER_STOP_BLOCK_FILE: workerStopBlockFile }
    const pwsh = process.env.AIBJ_PWSH_EXE || 'pwsh.exe'
    const caddy = path.join(binDir, 'caddy.cmd')
    const statePath = path.join(tempRoot, 'deploy', 'state.json')
    const mutexName = `Local\\AIBJ-Publish-Drill-${process.pid}-${Date.now()}`
    const siteAddress = 'quote.drill.test'
    const common = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File']
    const publishArgs = [...common, path.join(windowsScriptsDir, path.basename(publishScript)), '-ProjectRoot', tempRoot, '-CaddyExe', caddy, '-SiteAddress', siteAddress, '-StatePath', statePath, '-ProxyHealthUrl', `http://127.0.0.1:${proxyPort}/readyz`, '-BluePort', String(bluePort), '-GreenPort', String(greenPort), '-ReadyTimeoutSeconds', '10', '-DrainTimeoutSeconds', '5', '-KeepReleases', '2', '-SkipBuild', '-SkipMigration', '-SkipPreflight', '-AllowShortDrainForDrill', '-MutexName', mutexName]
    const rollbackBase = [...common, rollbackScript, '-ProjectRoot', tempRoot, '-CaddyExe', caddy, '-SiteAddress', siteAddress, '-StatePath', statePath, '-ProxyHealthUrl', `http://127.0.0.1:${proxyPort}/readyz`, '-BluePort', String(bluePort), '-GreenPort', String(greenPort), '-ReadyTimeoutSeconds', '10', '-DrainTimeoutSeconds', '5', '-SkipPreflight', '-AllowShortDrainForDrill', '-MutexName', mutexName]
    const recoveryBase = [...common, recoveryScript, '-ProjectRoot', tempRoot, '-CaddyExe', caddy, '-CaddyConfigPath', path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'), '-StatePath', statePath, '-ProxyHealthUrl', `http://127.0.0.1:${proxyPort}/readyz`, '-BluePort', String(bluePort), '-GreenPort', String(greenPort), '-ReadyTimeoutSeconds', '10', '-DrainTimeoutSeconds', '5', '-AllowShortDrainForDrill', '-MutexName', mutexName]
    const watcherBase = [...common, watcherScript, '-ProjectRoot', tempRoot, '-StatePath', statePath, '-CaddyExe', caddy, '-CaddyConfigPath', path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'), '-ProxyHealthUrl', `http://127.0.0.1:${proxyPort}/readyz`, '-BluePort', String(bluePort), '-GreenPort', String(greenPort), '-ReadyTimeoutSeconds', '10', '-DrainTimeoutSeconds', '5', '-AllowShortDrainForDrill', '-MutexName', mutexName, '-Once']

    publishArgs.push('-SourceRoot', sourceRoot)
    const rejectedCandidate = await run(pwsh, publishArgs, { ...env, AIBJ_DRILL_REJECT_CANDIDATE: '1' })
    assert.notEqual(rejectedCandidate.code, 0)
    assert.match(rejectedCandidate.stderr, /injected_candidate_permissions_failure/)
    assert.equal(await readFile(statePath, 'utf8').catch(() => null), null)
    assert.equal(await readFile(eventFile, 'utf8'), '', 'a rejected candidate must not start API or Worker')
    const firstPublish = await run(pwsh, publishArgs, { ...env, AIBJ_DRILL_STRICT_CANDIDATE: '1' })
    assert.equal(firstPublish.code, 0, `${firstPublish.stdout}\n${firstPublish.stderr}`)
    const firstState = JSON.parse(await readFile(statePath, 'utf8'))
    knownPids.add(firstState.apiPid)
    knownPids.add(firstState.workerPid)
    assert.equal(firstState.apiPort, greenPort)
    assert.equal(firstState.siteAddress, siteAddress)
    assert.equal(firstState.workerStopFile, path.join(firstState.releaseDir, '.control', 'worker.stop'))
    assert.equal(firstState.workerReadyFile, path.join(firstState.releaseDir, '.control', 'worker.ready'))
    assert.equal((await readFile(firstState.workerReadyFile, 'utf8')).trim(), String(firstState.workerPid))
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), greenPort)
    assert.equal(await stat(inUseReleaseDir).then(() => true).catch(() => false), true)
    assert.equal(await stat(staleReleaseDir).then(() => true).catch(() => false), false)

    const firstTransitionPath = `${statePath}.transition.json`
    await writeFile(firstTransitionPath, JSON.stringify({
      schemaVersion: 1,
      operation: 'publish',
      phase: 'proxy_cutover',
      targetState: firstState,
      previousState: null,
      caddyConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'),
      previousConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.first.previous'),
      candidateConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.first.tmp'),
    }), 'utf8')
    await rm(statePath)
    const watcherRecovery = await run(pwsh, watcherBase, env)
    assert.equal(watcherRecovery.code, 0, `${watcherRecovery.stdout}\n${watcherRecovery.stderr}`)
    const recoveredState = await readFile(statePath, 'utf8').catch((error) => {
      throw new Error(`${watcherRecovery.stdout}\n${watcherRecovery.stderr}\n${error.message}`)
    })
    assert.equal(JSON.parse(recoveredState).releaseId, firstState.releaseId)
    assert.equal(await readFile(firstTransitionPath, 'utf8').catch(() => null), null)
    const watcherStatus = JSON.parse(await readFile(`${statePath}.watch.json`, 'utf8'))
    assert.equal(watcherStatus.status, 'healthy')
    assert.equal(watcherStatus.releaseId, firstState.releaseId)
    assert.equal(watcherStatus.consecutiveFailures, 0)

    // If the first publish committed its candidate processes but Caddy was
    // temporarily unavailable, recovery must retry the target config even
    // though there is no previous release to roll back to.
    await writeFile(caddyStatePath, '', 'utf8')
    await rm(statePath)
    const initialRetryTransitionPath = `${statePath}.transition.json`
    await writeFile(initialRetryTransitionPath, JSON.stringify({
      schemaVersion: 1,
      operation: 'publish',
      phase: 'proxy_cutover',
      targetState: firstState,
      previousState: null,
      caddyConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'),
      previousConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.initial-retry.previous'),
      candidateConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.initial-retry.tmp'),
    }), 'utf8')
    const initialRetry = await run(pwsh, watcherBase, env)
    assert.equal(initialRetry.code, 0, `${initialRetry.stdout}\n${initialRetry.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, firstState.releaseId)
    assert.equal((await readFile(caddyStatePath, 'utf8')).trim(), String(firstState.apiPort))
    assert.equal(await readFile(initialRetryTransitionPath, 'utf8').catch(() => null), null)

    await stopTree(inUseProcess.pid)
    const publishDrainTimeoutStart = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).length
    await writeFile(activeRequestFile, firstState.releaseId, 'utf8')
    const secondPublish = await run(pwsh, publishArgs, env)
    assert.notEqual(secondPublish.code, 0, `${secondPublish.stdout}\n${secondPublish.stderr}`)
    let secondState = JSON.parse(await readFile(statePath, 'utf8'))
    knownPids.add(secondState.apiPid)
    knownPids.add(secondState.workerPid)
    assert.notEqual(secondState.releaseId, firstState.releaseId)
    assert.equal(secondState.apiPort, bluePort)
    assert.equal(secondState.siteAddress, siteAddress)
    assert.equal(secondState.workerStopFile, path.join(secondState.releaseDir, 'worker.stop'))
    assert.equal(secondState.workerReadyFile, path.join(secondState.releaseDir, 'worker.ready'))
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    assert.equal(await stat(inUseReleaseDir).then(() => true).catch(() => false), true)
    assert.ok(await readFile(`${statePath}.transition.json`, 'utf8'))
    await waitForPortReady(firstState.apiPort, firstState.releaseId)
    const publishDrainTimeoutEvents = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(publishDrainTimeoutStart)
    assert.ok(publishDrainTimeoutEvents.some((event) => event.name === 'drain' && event.releaseId === firstState.releaseId), `missing old API drain after publish cutover: ${JSON.stringify(publishDrainTimeoutEvents)}`)
    assert.ok(!publishDrainTimeoutEvents.some((event) => event.name === 'shutdown' && event.releaseId === firstState.releaseId), `old API shutdown must not run while requests remain: ${JSON.stringify(publishDrainTimeoutEvents)}`)
    assert.ok(!publishDrainTimeoutEvents.some((event) => event.name === 'worker-stop' && event.releaseId === firstState.releaseId), `old Worker stop must not run while requests remain: ${JSON.stringify(publishDrainTimeoutEvents)}`)
    await rm(activeRequestFile, { force: true })
    const publishDrainRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(publishDrainRecovery.code, 0, `${publishDrainRecovery.stdout}\n${publishDrainRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(await readFile(`${statePath}.transition.json`, 'utf8').catch(() => null), null)
    await Promise.all([waitForExit(firstState.apiPid), waitForExit(firstState.workerPid)])

    await writeFile(caddyStatePath, String(greenPort), 'utf8')
    const proxyRuntimeRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(proxyRuntimeRecovery.code, 0, `${proxyRuntimeRecovery.stdout}\n${proxyRuntimeRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)

    const driftedConfig = await readFile(path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'), 'utf8')
    await writeFile(path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'), driftedConfig.replaceAll(`127.0.0.1:${bluePort}`, `127.0.0.1:${greenPort}`), 'utf8')
    await writeFile(caddyStatePath, String(greenPort), 'utf8')
    const proxyConfigRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(proxyConfigRecovery.code, 0, `${proxyConfigRecovery.stdout}\n${proxyConfigRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    const reconciledConfig = await readFile(path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'), 'utf8')
    assert.match(reconciledConfig, new RegExp(`127\\.0\\.0\\.1:${bluePort}`))
    assert.match(reconciledConfig, new RegExp(`^${siteAddress}`, 'm'))

    await stopTree(secondState.apiPid)
    await stopTree(secondState.workerPid)
    const activeRecoveryDriftedConfig = await readFile(path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'), 'utf8')
    await writeFile(path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'), activeRecoveryDriftedConfig.replaceAll(`127.0.0.1:${bluePort}`, `127.0.0.1:${greenPort}`), 'utf8')
    const failedActiveRecovery = await run(pwsh, recoveryBase, { ...env, AIBJ_DRILL_CADDY_FAIL_RELOAD: '1' })
    assert.notEqual(failedActiveRecovery.code, 0, `${failedActiveRecovery.stdout}\n${failedActiveRecovery.stderr}`)
    const failedActiveRecoveryState = JSON.parse(await readFile(statePath, 'utf8'))
    knownPids.add(failedActiveRecoveryState.apiPid)
    knownPids.add(failedActiveRecoveryState.workerPid)
    assert.notEqual(failedActiveRecoveryState.apiPid, secondState.apiPid)
    assert.notEqual(failedActiveRecoveryState.workerPid, secondState.workerPid)
    await waitForPortReady(bluePort, secondState.releaseId)
    const preservedActiveResponse = await fetch(`http://127.0.0.1:${proxyPort}/api/auth/config`)
    assert.equal(preservedActiveResponse.status, 200)
    assert.equal((await preservedActiveResponse.json()).releaseId, secondState.releaseId)

    const reconciledActiveRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(reconciledActiveRecovery.code, 0, `${reconciledActiveRecovery.stdout}\n${reconciledActiveRecovery.stderr}`)
    const reconciledActiveRecoveryState = JSON.parse(await readFile(statePath, 'utf8'))
    assert.equal(reconciledActiveRecoveryState.apiPid, failedActiveRecoveryState.apiPid)
    assert.equal(reconciledActiveRecoveryState.workerPid, failedActiveRecoveryState.workerPid)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    secondState = reconciledActiveRecoveryState

    const retainedOldEnv = {
      ...env,
      NODE_ENV: 'production',
      API_HOST: '127.0.0.1',
      API_PORT: String(greenPort),
      AIBJ_RELEASE_ID: firstState.releaseId,
    }
    const retainedOldApi = spawn(process.execPath, [path.join(firstState.releaseDir, 'dist', 'api', 'src', 'index.js')], { cwd: tempRoot, env: retainedOldEnv, windowsHide: true })
    const retainedOldWorker = spawn(process.execPath, [path.join(firstState.releaseDir, 'dist', 'worker', 'src', 'index.js')], {
      cwd: tempRoot,
      env: { ...retainedOldEnv, WORKER_STOP_FILE: firstState.workerStopFile, WORKER_READY_FILE: firstState.workerReadyFile },
      windowsHide: true,
    })
    knownPids.add(retainedOldApi.pid)
    knownPids.add(retainedOldWorker.pid)
    await waitForPortReady(greenPort, firstState.releaseId)
    await waitForFile(firstState.workerReadyFile, retainedOldWorker.pid)
    const retainedPreviousState = { ...firstState, apiPid: retainedOldApi.pid, workerPid: retainedOldWorker.pid }
    await writeFile(statePath, JSON.stringify(firstState), 'utf8')
    const retainedTransitionPath = `${statePath}.transition.json`
    await writeFile(retainedTransitionPath, JSON.stringify({
      schemaVersion: 1,
      operation: 'publish',
      phase: 'proxy_cutover',
      targetState: secondState,
      previousState: retainedPreviousState,
      caddyConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'),
      previousConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.retained.previous'),
      candidateConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.retained.tmp'),
    }), 'utf8')
    const retainedRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(retainedRecovery.code, 0, `${retainedRecovery.stdout}\n${retainedRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(await readFile(retainedTransitionPath, 'utf8').catch(() => null), null)
    await Promise.all([waitForExit(retainedOldApi), waitForExit(retainedOldWorker)])

    const failedPublish = await run(pwsh, publishArgs, { ...env, AIBJ_DRILL_CADDY_FAIL_RELOAD: '1' })
    assert.notEqual(failedPublish.code, 0, `${failedPublish.stdout}\n${failedPublish.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    assert.ok(await readFile(`${statePath}.transition.json`, 'utf8'))
    const failedTransitionPath = `${statePath}.transition.json`
    const failedPublishRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(failedPublishRecovery.code, 0, `${failedPublishRecovery.stdout}\n${failedPublishRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    assert.equal(await readFile(failedTransitionPath, 'utf8').catch(() => null), null)

    const failedValidationStart = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).length
    const failedValidationPublish = await run(pwsh, publishArgs, { ...env, AIBJ_DRILL_CADDY_FAIL_VALIDATE: '1' })
    assert.notEqual(failedValidationPublish.code, 0, `${failedValidationPublish.stdout}\n${failedValidationPublish.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    assert.equal(await readFile(`${statePath}.transition.json`, 'utf8').catch(() => null), null)
    const failedValidationEvents = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(failedValidationStart)
    const failedValidationReleaseId = failedValidationEvents.find((event) => event.name === 'worker-started')?.releaseId
    assert.ok(failedValidationReleaseId, `missing candidate Worker on validation failure: ${JSON.stringify(failedValidationEvents)}`)
    for (const name of ['drain', 'shutdown', 'worker-stop']) {
      assert.ok(failedValidationEvents.some((event) => event.name === name && event.releaseId === failedValidationReleaseId), `missing ${name} for validation-failed release ${failedValidationReleaseId}: ${JSON.stringify(failedValidationEvents)}`)
    }

    await writeFile(businessRouteFailureFile, `except:${secondState.releaseId}`, 'utf8')
    const immediateFailureStart = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).length
    const failedBusinessPublish = await run(pwsh, publishArgs, env)
    assert.notEqual(failedBusinessPublish.code, 0, `${failedBusinessPublish.stdout}\n${failedBusinessPublish.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    assert.equal(await readFile(`${statePath}.transition.json`, 'utf8').catch(() => null), null)
    const immediateFailureEvents = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(immediateFailureStart)
    const immediateFailureReleaseId = immediateFailureEvents.find((event) => event.name === 'business-route-failed')?.releaseId
    assert.ok(immediateFailureReleaseId, `missing immediate publish business-route failure: ${JSON.stringify(immediateFailureEvents)}`)
    for (const name of ['drain', 'shutdown', 'worker-stop']) {
      assert.ok(immediateFailureEvents.some((event) => event.name === name && event.releaseId === immediateFailureReleaseId), `missing ${name} for immediately reverted release ${immediateFailureReleaseId}: ${JSON.stringify(immediateFailureEvents)}`)
    }
    await rm(businessRouteFailureFile, { force: true })

    await writeFile(businessRouteFailureFile, `except:${secondState.releaseId}`, 'utf8')
    const immediateRollbackFailureStart = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).length
    const failedBusinessRollback = await run(pwsh, [...rollbackBase, '-ReleaseDir', firstState.releaseDir], env)
    assert.notEqual(failedBusinessRollback.code, 0, `${failedBusinessRollback.stdout}\n${failedBusinessRollback.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    assert.equal(await readFile(`${statePath}.transition.json`, 'utf8').catch(() => null), null)
    const immediateRollbackFailureEvents = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(immediateRollbackFailureStart)
    assert.ok(immediateRollbackFailureEvents.some((event) => event.name === 'business-route-failed' && event.releaseId === firstState.releaseId), `missing immediate rollback business-route failure for ${firstState.releaseId}: ${JSON.stringify(immediateRollbackFailureEvents)}`)
    for (const name of ['drain', 'shutdown', 'worker-stop']) {
      assert.ok(immediateRollbackFailureEvents.some((event) => event.name === name && event.releaseId === firstState.releaseId), `missing ${name} for immediately reverted rollback release ${firstState.releaseId}: ${JSON.stringify(immediateRollbackFailureEvents)}`)
    }
    await rm(businessRouteFailureFile, { force: true })

    const transitionPath = `${statePath}.transition.json`
    await writeFile(statePath, JSON.stringify(firstState), 'utf8')
    await writeFile(transitionPath, JSON.stringify({
      schemaVersion: 1,
      operation: 'publish',
      phase: 'proxy_cutover',
      targetState: secondState,
      previousState: firstState,
      caddyConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'),
      previousConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.transition.previous'),
      candidateConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.transition.tmp'),
    }), 'utf8')
    await run(pwsh, recoveryBase, env)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, secondState.releaseId)
    assert.equal(await readFile(transitionPath, 'utf8').catch(() => null), null)

    const businessRoutePreviousApi = spawn(process.execPath, [path.join(firstState.releaseDir, 'dist', 'api', 'src', 'index.js')], { cwd: tempRoot, env: retainedOldEnv, windowsHide: true })
    const businessRoutePreviousWorker = spawn(process.execPath, [path.join(firstState.releaseDir, 'dist', 'worker', 'src', 'index.js')], {
      cwd: tempRoot,
      env: { ...retainedOldEnv, WORKER_STOP_FILE: firstState.workerStopFile, WORKER_READY_FILE: firstState.workerReadyFile },
      windowsHide: true,
    })
    knownPids.add(businessRoutePreviousApi.pid)
    knownPids.add(businessRoutePreviousWorker.pid)
    await waitForPortReady(greenPort, firstState.releaseId)
    await waitForFile(firstState.workerReadyFile, businessRoutePreviousWorker.pid)
    const businessRoutePreviousState = { ...firstState, apiPid: businessRoutePreviousApi.pid, workerPid: businessRoutePreviousWorker.pid }
    const businessRoutePreviousConfigPath = path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.business-route.previous')
    const currentConfig = await readFile(path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'), 'utf8')
    await writeFile(businessRoutePreviousConfigPath, currentConfig.replaceAll(`127.0.0.1:${secondState.apiPort}`, `127.0.0.1:${firstState.apiPort}`), 'utf8')
    await writeFile(statePath, JSON.stringify(businessRoutePreviousState), 'utf8')
    await writeFile(transitionPath, JSON.stringify({
      schemaVersion: 1,
      operation: 'publish',
      phase: 'proxy_cutover',
      targetState: secondState,
      previousState: businessRoutePreviousState,
      caddyConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'),
      previousConfigPath: businessRoutePreviousConfigPath,
      candidateConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.business-route.tmp'),
    }), 'utf8')
    await writeFile(businessRouteFailureFile, secondState.releaseId, 'utf8')
    await writeFile(statusFailureFile, secondState.releaseId, 'utf8')
    const failedStatusRecoveryStart = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).length
    const failedStatusRecovery = await run(pwsh, recoveryBase, env)
    assert.notEqual(failedStatusRecovery.code, 0, `${failedStatusRecovery.stdout}\\n${failedStatusRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, firstState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), greenPort)
    assert.ok(await readFile(transitionPath, 'utf8'))
    await waitForPortReady(secondState.apiPort, secondState.releaseId)
    const failedStatusRecoveryEvents = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(failedStatusRecoveryStart)
    assert.ok(failedStatusRecoveryEvents.some((event) => event.name === 'drain' && event.releaseId === secondState.releaseId), `missing target drain before failed recovery: ${JSON.stringify(failedStatusRecoveryEvents)}`)
    assert.ok(failedStatusRecoveryEvents.some((event) => event.name === 'status-failed' && event.releaseId === secondState.releaseId), `missing target status failure: ${JSON.stringify(failedStatusRecoveryEvents)}`)
    assert.ok(!failedStatusRecoveryEvents.some((event) => event.name === 'shutdown' && event.releaseId === secondState.releaseId), `target shutdown must not run when drain state is unknown: ${JSON.stringify(failedStatusRecoveryEvents)}`)
    assert.ok(!failedStatusRecoveryEvents.some((event) => event.name === 'worker-stop' && event.releaseId === secondState.releaseId), `target worker stop must not run when API drain state is unknown: ${JSON.stringify(failedStatusRecoveryEvents)}`)
    await rm(statusFailureFile, { force: true })
    const businessRouteRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(businessRouteRecovery.code, 0, `${businessRouteRecovery.stdout}\n${businessRouteRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, firstState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), greenPort)
    assert.equal(await readFile(transitionPath, 'utf8').catch(() => null), null)
    await Promise.all([waitForExit(secondState.apiPid), waitForExit(secondState.workerPid)])
    await rm(businessRouteFailureFile, { force: true })

    const preRollbackPublish = await run(pwsh, publishArgs, env)
    assert.equal(preRollbackPublish.code, 0, `${preRollbackPublish.stdout}\n${preRollbackPublish.stderr}`)
    const preRollbackState = JSON.parse(await readFile(statePath, 'utf8'))
    knownPids.add(preRollbackState.apiPid)
    knownPids.add(preRollbackState.workerPid)
    assert.notEqual(preRollbackState.releaseId, firstState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)

    const rollbackDrainTimeoutStart = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).length
    await writeFile(activeRequestFile, preRollbackState.releaseId, 'utf8')
    const rollback = await run(pwsh, [...rollbackBase, '-ReleaseDir', firstState.releaseDir], env)
    assert.notEqual(rollback.code, 0, `${rollback.stdout}\n${rollback.stderr}`)
    const rollbackState = JSON.parse(await readFile(statePath, 'utf8'))
    knownPids.add(rollbackState.apiPid)
    knownPids.add(rollbackState.workerPid)
    assert.equal(rollbackState.releaseId, firstState.releaseId)
    assert.equal(rollbackState.apiPort, greenPort)
    assert.equal(rollbackState.siteAddress, siteAddress)
    assert.equal(rollbackState.workerStopFile, path.join(firstState.releaseDir, '.control', 'worker.stop'))
    assert.equal(rollbackState.workerReadyFile, path.join(firstState.releaseDir, '.control', 'worker.ready'))
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), greenPort)
    assert.ok(await readFile(`${statePath}.transition.json`, 'utf8'))
    await waitForPortReady(preRollbackState.apiPort, preRollbackState.releaseId)
    const rollbackDrainTimeoutEvents = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(rollbackDrainTimeoutStart)
    assert.ok(rollbackDrainTimeoutEvents.some((event) => event.name === 'drain' && event.releaseId === preRollbackState.releaseId), `missing old API drain after rollback cutover: ${JSON.stringify(rollbackDrainTimeoutEvents)}`)
    assert.ok(!rollbackDrainTimeoutEvents.some((event) => event.name === 'shutdown' && event.releaseId === preRollbackState.releaseId), `old API shutdown must not run while rollback requests remain: ${JSON.stringify(rollbackDrainTimeoutEvents)}`)
    assert.ok(!rollbackDrainTimeoutEvents.some((event) => event.name === 'worker-stop' && event.releaseId === preRollbackState.releaseId), `old Worker stop must not run while rollback requests remain: ${JSON.stringify(rollbackDrainTimeoutEvents)}`)
    await rm(activeRequestFile, { force: true })
    const rollbackDrainRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(rollbackDrainRecovery.code, 0, `${rollbackDrainRecovery.stdout}\n${rollbackDrainRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, rollbackState.releaseId)
    assert.equal(await readFile(`${statePath}.transition.json`, 'utf8').catch(() => null), null)
    await Promise.all([waitForExit(preRollbackState.apiPid), waitForExit(preRollbackState.workerPid)])

    const workerTimeoutStart = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).length
    await writeFile(workerStopBlockFile, rollbackState.releaseId, 'utf8')
    const workerTimeoutPublish = await run(pwsh, publishArgs, env)
    assert.notEqual(workerTimeoutPublish.code, 0, `${workerTimeoutPublish.stdout}\n${workerTimeoutPublish.stderr}`)
    const workerTimeoutState = JSON.parse(await readFile(statePath, 'utf8'))
    knownPids.add(workerTimeoutState.apiPid)
    knownPids.add(workerTimeoutState.workerPid)
    assert.notEqual(workerTimeoutState.releaseId, rollbackState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    assert.ok(await readFile(`${statePath}.transition.json`, 'utf8'))
    assert.equal((await readFile(rollbackState.workerReadyFile, 'utf8')).trim(), String(rollbackState.workerPid))
    const workerTimeoutEvents = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(workerTimeoutStart)
    assert.ok(workerTimeoutEvents.some((event) => event.name === 'shutdown' && event.releaseId === rollbackState.releaseId), `old API should finish before Worker timeout: ${JSON.stringify(workerTimeoutEvents)}`)
    assert.ok(workerTimeoutEvents.some((event) => event.name === 'worker-stop-blocked' && event.releaseId === rollbackState.releaseId), `missing blocked old Worker event: ${JSON.stringify(workerTimeoutEvents)}`)
    assert.ok(!workerTimeoutEvents.some((event) => event.name === 'worker-stop' && event.releaseId === rollbackState.releaseId), `old Worker must not be forced to stop: ${JSON.stringify(workerTimeoutEvents)}`)
    await rm(workerStopBlockFile, { force: true })
    const workerTimeoutRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(workerTimeoutRecovery.code, 0, `${workerTimeoutRecovery.stdout}\n${workerTimeoutRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, workerTimeoutState.releaseId)
    assert.equal(await readFile(`${statePath}.transition.json`, 'utf8').catch(() => null), null)
    assert.equal(await stat(rollbackState.workerReadyFile).then(() => true).catch(() => false), false)

    await writeFile(statePath, JSON.stringify(rollbackState), 'utf8')
    await writeFile(transitionPath, JSON.stringify({
      schemaVersion: 1,
      operation: 'publish',
      phase: 'proxy_cutover',
      targetState: workerTimeoutState,
      previousState: rollbackState,
      caddyConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile'),
      previousConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.transition.previous'),
      candidateConfigPath: path.join(tempRoot, 'deploy', 'caddy', 'Caddyfile.transition.tmp'),
    }), 'utf8')
    const finalRecovery = await run(pwsh, recoveryBase, env)
    assert.equal(finalRecovery.code, 0, `${finalRecovery.stdout}\n${finalRecovery.stderr}`)
    assert.equal(JSON.parse(await readFile(statePath, 'utf8')).releaseId, workerTimeoutState.releaseId)
    assert.equal(Number((await readFile(caddyStatePath, 'utf8')).trim()), bluePort)
    assert.equal(await readFile(transitionPath, 'utf8').catch(() => null), null)

    const events = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
    assert.ok(events.some((event) => event.name === 'request:/api/auth/config'))
    assert.ok(events.some((event) => event.name === 'request:/'))
    for (const releaseId of [firstState.releaseId, secondState.releaseId, preRollbackState.releaseId]) {
      assert.ok(events.some((event) => event.name === 'drain' && event.releaseId === releaseId), `missing drain event for ${releaseId}: ${JSON.stringify(events)}`)
      assert.ok(events.some((event) => event.name === 'shutdown' && event.releaseId === releaseId), `missing shutdown event for ${releaseId}: ${JSON.stringify(events)}`)
      assert.ok(events.some((event) => event.name === 'worker-stop' && event.releaseId === releaseId), `missing worker stop event for ${releaseId}: ${JSON.stringify(events)}`)
    }
    console.log(JSON.stringify({ firstRelease: firstState.releaseId, secondRelease: secondState.releaseId, rollbackRelease: rollbackState.releaseId, cutovers: [firstState.apiPort, secondState.apiPort, rollbackState.apiPort], eventCount: events.length }))
  } finally {
    if (proxy) await closeServer(proxy)
    try {
      const events = (await readFile(eventFile, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
      for (const event of events) knownPids.add(event.pid)
    } catch { /* event log may not exist if setup failed */ }
    for (const processId of knownPids) await stopTree(processId)
    try {
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
    } catch (error) {
      console.error(`Warning: unable to remove drill temp directory ${tempRoot}: ${error.message}`)
    }
  }
}

main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
