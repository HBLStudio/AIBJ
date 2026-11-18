/* global Buffer, clearTimeout, console, process, setTimeout */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const recoveryScript = path.join(projectRoot, 'scripts', 'windows', 'Recover-AIBJActiveRelease.ps1')

function requestReady(port) {
  return new Promise((resolve, reject) => {
    const requestMessage = http.get(`http://127.0.0.1:${port}/readyz`, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        try {
          resolve({ statusCode: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
        } catch (error) {
          reject(error)
        }
      })
    })
    requestMessage.once('error', reject)
  })
}

async function getFreePort() {
  const server = http.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

async function waitForExit(processId, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs
  do {
    try {
      process.kill(processId, 0)
    } catch {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  } while (Date.now() < deadline)
  throw new Error(`Process ${processId} did not exit within ${timeoutMs}ms`)
}

async function stopProcess(processId) {
  if (!Number.isInteger(processId) || processId <= 0) return
  try {
    process.kill(processId, 'SIGTERM')
  } catch (error) {
    if (error.code === 'ESRCH') return
    throw error
  }
  try {
    await waitForExit(processId)
  } catch {
    try { process.kill(processId, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
    await waitForExit(processId)
  }
}

async function runRecovery(pwsh, root, statePath, bluePort, greenPort, mutexName) {
  const argumentsList = [
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', recoveryScript,
    '-ProjectRoot', root,
    '-StatePath', statePath,
    '-BluePort', String(bluePort),
    '-GreenPort', String(greenPort),
    '-MutexName', mutexName,
    '-ReadyTimeoutSeconds', '10',
    '-DrainTimeoutSeconds', '5',
    '-AllowShortDrainForDrill',
    '-SkipProxyCheck',
  ]
  await new Promise((resolve, reject) => {
    const child = spawn(pwsh, argumentsList, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const stdout = []
    const stderr = []
    child.stdout.on('data', (chunk) => stdout.push(chunk))
    child.stderr.on('data', (chunk) => stderr.push(chunk))
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('Recovery PowerShell process did not exit within 15 seconds'))
    }, 15_000)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else {
        const details = Buffer.concat([...stdout, ...stderr]).toString('utf8').trim()
        reject(new Error(`Recovery PowerShell process exited with code ${code}${details ? `: ${details}` : ''}`))
      }
    })
  })
}

async function runRecoveryExpectFailure(pwsh, root, statePath, bluePort, greenPort, mutexName) {
  await assert.rejects(
    () => runRecovery(pwsh, root, statePath, bluePort, greenPort, mutexName),
    /Recovery PowerShell process exited with code/,
  )
}

const apiStub = `
const http = require('node:http')
const releaseId = process.env.AIBJ_RELEASE_ID
const port = Number(process.env.API_PORT)
const server = http.createServer((request, response) => {
  if (request.url === '/readyz') {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ status: 'ok', releaseId }))
    return
  }
  response.statusCode = 404
  response.end()
})
server.listen(port, '127.0.0.1')
process.on('SIGTERM', () => server.close(() => process.exit(0)))
`

const workerStub = `
const fs = require('node:fs')
fs.writeFileSync(process.env.WORKER_READY_FILE, String(process.pid))
const timer = setInterval(() => {}, 1_000)
process.on('SIGTERM', () => {
  clearInterval(timer)
  process.exit(0)
})
`

const failingWorkerStub = `
process.stderr.write('recovery drill worker startup failure\\n')
process.exit(1)
`

function processIdsFromState(state) {
  return [state?.apiPid, state?.workerPid].filter((processId) => Number.isInteger(processId) && processId > 0)
}

export async function runRecoveryDrill({ pwsh = process.env.AIBJ_PWSH_EXE ?? 'pwsh.exe' } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-recovery-drill-'))
  const releaseId = 'recovery-drill'
  const releaseDir = path.join(root, 'releases', releaseId)
  const statePath = path.join(root, 'deploy', 'state.json')
  const mutexName = `Local\\AIBJ-Recovery-Drill-${process.pid}-${Date.now()}`
  const workerStopFile = path.join(releaseDir, 'worker.stop')
  const workerReadyFile = path.join(releaseDir, 'worker.ready')
  const bluePort = await getFreePort()
  let greenPort = await getFreePort()
  while (greenPort === bluePort) greenPort = await getFreePort()
  let state = null

  try {
    await mkdir(path.join(releaseDir, 'dist', 'api', 'src'), { recursive: true })
    await mkdir(path.join(releaseDir, 'dist', 'worker', 'src'), { recursive: true })
    await mkdir(path.dirname(statePath), { recursive: true })
    await writeFile(path.join(releaseDir, 'dist', 'api', 'src', 'index.js'), apiStub, 'utf8')
    await writeFile(path.join(releaseDir, 'dist', 'worker', 'src', 'index.js'), workerStub, 'utf8')
    await writeFile(statePath, JSON.stringify({
      releaseDir,
      releaseId,
      apiPort: bluePort,
      apiPid: 0,
      workerPid: 0,
      workerStopFile,
      workerReadyFile,
    }), 'utf8')

    await runRecovery(pwsh, root, statePath, bluePort, greenPort, mutexName)
    state = JSON.parse(await readFile(statePath, 'utf8'))
    const firstApiPid = state.apiPid
    const firstWorkerPid = state.workerPid
    assert.ok(Number.isInteger(firstApiPid) && firstApiPid > 0)
    assert.ok(Number.isInteger(firstWorkerPid) && firstWorkerPid > 0)
    assert.deepEqual(await requestReady(bluePort), { statusCode: 200, body: { status: 'ok', releaseId } })

    await runRecovery(pwsh, root, statePath, bluePort, greenPort, mutexName)
    state = JSON.parse(await readFile(statePath, 'utf8'))
    assert.equal(state.apiPid, firstApiPid)
    assert.equal(state.workerPid, firstWorkerPid)

    await stopProcess(firstApiPid)
    await runRecovery(pwsh, root, statePath, bluePort, greenPort, mutexName)
    state = JSON.parse(await readFile(statePath, 'utf8'))
    assert.notEqual(state.apiPid, firstApiPid)
    assert.equal(state.workerPid, firstWorkerPid)
    assert.deepEqual(await requestReady(bluePort), { statusCode: 200, body: { status: 'ok', releaseId } })

    await stopProcess(firstWorkerPid)
    await runRecovery(pwsh, root, statePath, bluePort, greenPort, mutexName)
    state = JSON.parse(await readFile(statePath, 'utf8'))
    assert.notEqual(state.apiPid, firstApiPid)
    assert.notEqual(state.workerPid, firstWorkerPid)
    assert.deepEqual(await requestReady(bluePort), { statusCode: 200, body: { status: 'ok', releaseId } })

    const stableState = { ...state }
    await stopProcess(state.apiPid)
    await stopProcess(state.workerPid)
    await writeFile(path.join(releaseDir, 'dist', 'worker', 'src', 'index.js'), failingWorkerStub, 'utf8')
    await runRecoveryExpectFailure(pwsh, root, statePath, bluePort, greenPort, mutexName)
    const failedState = JSON.parse(await readFile(statePath, 'utf8'))
    assert.notEqual(failedState.apiPid, stableState.apiPid)
    assert.notEqual(failedState.workerPid, stableState.workerPid)
    assert.deepEqual(await requestReady(bluePort), { statusCode: 200, body: { status: 'ok', releaseId } })

    await writeFile(path.join(releaseDir, 'dist', 'worker', 'src', 'index.js'), workerStub, 'utf8')
    await runRecovery(pwsh, root, statePath, bluePort, greenPort, mutexName)
    state = JSON.parse(await readFile(statePath, 'utf8'))
    assert.equal(state.apiPid, failedState.apiPid)
    assert.notEqual(state.workerPid, failedState.workerPid)
    assert.deepEqual(await requestReady(bluePort), { statusCode: 200, body: { status: 'ok', releaseId } })
    return { apiPid: state.apiPid, workerPid: state.workerPid, releaseId }
  } finally {
    try {
      state = JSON.parse(await readFile(statePath, 'utf8'))
    } catch {
      // Recovery did not write state, so only already observed PIDs can be cleaned up.
    }
    await Promise.allSettled(processIdsFromState(state).map(stopProcess))
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.info(JSON.stringify(await runRecoveryDrill()))
}
