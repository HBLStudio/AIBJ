/* global Buffer, URL, console, process, setTimeout, clearTimeout */

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const root = path.resolve(import.meta.dirname, '..')

function readArgument(name) {
  const index = process.argv.indexOf(name)
  if (index >= 0) return process.argv[index + 1]
  const inline = process.argv.find((argument) => argument.startsWith(`${name}=`))
  return inline?.slice(name.length + 1)
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
}

function close(server) {
  return new Promise((resolve) => {
    if (!server.listening) return resolve()
    server.close(() => resolve())
  })
}

async function getFreePort() {
  const server = http.createServer()
  const port = await listen(server)
  await close(server)
  return port
}

function request(url) {
  return new Promise((resolve, reject) => {
    const requestMessage = http.get(url, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => resolve({
        statusCode: response.statusCode ?? 0,
        body: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    requestMessage.on('error', reject)
    requestMessage.setTimeout(3_000, () => requestMessage.destroy(new Error(`request timed out: ${url}`)))
  })
}

async function waitFor(url, expectedStatus = 200) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      const response = await request(url)
      if (response.statusCode === expectedStatus) return response
    } catch {
      // Caddy may still be binding the listener.
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`Caddy did not return ${expectedStatus} from ${url}`)
}

async function waitForCondition(condition, message) {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(message)
}

function observeRequests(url) {
  const releases = []
  const errors = []
  let stopped = false
  const running = (async () => {
    while (!stopped) {
      try {
        const response = await request(url)
        if (response.statusCode !== 200) throw new Error(`Unexpected ${response.statusCode} from ${url}`)
        const payload = JSON.parse(response.body)
        if (typeof payload.releaseId !== 'string') throw new Error(`Missing release ID from ${url}`)
        releases.push(payload.releaseId)
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error))
      }
      if (!stopped) await new Promise((resolve) => setTimeout(resolve, 25))
    }
  })()
  return {
    releases,
    errors,
    async stop() {
      stopped = true
      await running
    },
  }
}

function runChecked(filePath, args) {
  const result = spawnSync(filePath, args, { cwd: root, encoding: 'utf8', windowsHide: true })
  if (result.error) {
    throw new Error(`Could not run ${filePath}: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status ?? 'unknown'}): ${filePath} ${args.join(' ')}\n${result.stderr || result.stdout}`)
  }
  return result
}

function waitForExit(child, timeoutMs = 5_000) {
  if (child.exitCode !== null) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return
  child.kill('SIGTERM')
  await waitForExit(child)
  if (child.exitCode === null) child.kill('SIGKILL')
}

async function readSseEvent(url) {
  return new Promise((resolve, reject) => {
    const requestMessage = http.get(url, (response) => {
      let buffered = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        buffered += chunk
        if (!buffered.includes('\n\n')) return
        requestMessage.destroy()
        resolve(buffered)
      })
      response.on('error', reject)
    })
    requestMessage.setTimeout(5_000, () => requestMessage.destroy(new Error('SSE request timed out')))
    requestMessage.on('error', (error) => {
      if (error.code !== 'ECONNRESET') reject(error)
    })
  })
}

function subscribeWithReconnect(url, timeoutMs = 8_000) {
  let requestMessage = null
  let stopped = false
  let reconnectQueued = false
  let resolveFirstEvent
  let rejectFirstEvent
  let resolveRecovered
  let rejectRecovered
  const firstEvent = new Promise((resolve, reject) => { resolveFirstEvent = resolve; rejectFirstEvent = reject })
  const recovered = new Promise((resolve, reject) => { resolveRecovered = resolve; rejectRecovered = reject })
  const timeout = setTimeout(() => fail(new Error('SSE reconnect timed out')), timeoutMs)
  const releases = []

  const stop = () => {
    stopped = true
    clearTimeout(timeout)
    requestMessage?.destroy()
  }
  const fail = (error) => {
    if (stopped) return
    stop()
    rejectFirstEvent(error)
    rejectRecovered(error)
  }
  const reconnect = () => {
    if (stopped || reconnectQueued || releases.length >= 2) return
    reconnectQueued = true
    setTimeout(() => {
      reconnectQueued = false
      connect()
    }, 250)
  }
  const connect = () => {
    if (stopped) return
    requestMessage = http.get(url, (response) => {
      if (response.statusCode !== 200) {
        response.resume()
        response.once('end', reconnect)
        return
      }
      let buffered = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        buffered += chunk
        let separator = buffered.indexOf('\n\n')
        while (separator >= 0) {
          const event = buffered.slice(0, separator)
          buffered = buffered.slice(separator + 2)
          separator = buffered.indexOf('\n\n')
          const data = event.split('\n').find((line) => line.startsWith('data: '))?.slice(6)
          if (!data) continue
          try {
            const payload = JSON.parse(data)
            if (typeof payload.releaseId !== 'string') continue
            releases.push(payload.releaseId)
            if (releases.length === 1) resolveFirstEvent(payload.releaseId)
            if (releases.length === 2) {
              clearTimeout(timeout)
              resolveRecovered(payload.releaseId)
            }
          } catch {
            fail(new Error('SSE payload was not valid JSON'))
          }
        }
      })
      response.once('end', reconnect)
      response.once('aborted', reconnect)
    })
    requestMessage.once('error', reconnect)
  }
  connect()
  return { firstEvent, recovered, stop }
}

function createBackend(releaseId) {
  const state = { sseConnections: new Set(), delayedReadStarted: false }
  const server = http.createServer((requestMessage, response) => {
    const requestUrl = new URL(requestMessage.url ?? '/', 'http://127.0.0.1')
    if (requestUrl.pathname === '/healthz' || requestUrl.pathname === '/readyz') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ status: 'ok', releaseId }))
      return
    }
    if (requestUrl.pathname === '/api/read') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ releaseId }))
      return
    }
    if (requestUrl.pathname === '/api/delayed-read') {
      state.delayedReadStarted = true
      setTimeout(() => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ releaseId }))
      }, 750)
      return
    }
    if (requestUrl.pathname === '/api/quotes/events') {
      response.writeHead(200, { 'cache-control': 'no-cache', connection: 'keep-alive', 'content-type': 'text/event-stream' })
      state.sseConnections.add(response)
      response.write(`data: ${JSON.stringify({ releaseId })}\n\n`)
      requestMessage.once('close', () => state.sseConnections.delete(response))
      return
    }
    response.writeHead(404)
    response.end()
  })
  return {
    server,
    delayedReadStarted: () => state.delayedReadStarted,
    drain() {
      for (const connection of state.sseConnections) connection.end()
    },
  }
}

export async function runCaddyRuntimeDrill(caddyExe) {
  const backend = createBackend('caddy-drill-blue')
  const greenBackend = createBackend('caddy-drill-green')
  const backendPort = await listen(backend.server)
  const directory = await mkdtemp(path.join(tmpdir(), 'aibj-caddy-drill-'))
  let runningCaddy = null
  let eventStream = null
  let requestObserver = null
  try {
    const blueWebRoot = path.join(directory, 'web-blue')
    const greenWebRoot = path.join(directory, 'web-green')
    await mkdir(path.join(blueWebRoot, 'assets'), { recursive: true })
    await mkdir(path.join(greenWebRoot, 'assets'), { recursive: true })
    await writeFile(path.join(blueWebRoot, 'index.html'), '<!doctype html><title>AIBJ Caddy drill</title><script type="module" src="/assets/blue.js"></script><link rel="modulepreload" href="/assets/blue-preload.js"><link rel="stylesheet" href="/assets/blue.css">')
    await writeFile(path.join(blueWebRoot, 'assets', 'blue.js'), 'export const release = "blue"\n')
    await writeFile(path.join(blueWebRoot, 'assets', 'blue-preload.js'), 'export const preload = "blue"\n')
    await writeFile(path.join(blueWebRoot, 'assets', 'blue.css'), 'body{--release:blue}\n')
    for (const asset of ['blue.js', 'blue-preload.js', 'blue.css']) {
      await copyFile(path.join(blueWebRoot, 'assets', asset), path.join(greenWebRoot, 'assets', asset))
    }
    await writeFile(path.join(greenWebRoot, 'index.html'), '<!doctype html><title>AIBJ Caddy drill</title><script type="module" src="/assets/green.js"></script><link rel="modulepreload" href="/assets/green-preload.js"><link rel="stylesheet" href="/assets/green.css">')
    await writeFile(path.join(greenWebRoot, 'assets', 'green.js'), 'export const release = "green"\n')
    await writeFile(path.join(greenWebRoot, 'assets', 'green-preload.js'), 'export const preload = "green"\n')
    await writeFile(path.join(greenWebRoot, 'assets', 'green.css'), 'body{--release:green}\n')
    const proxyPort = await getFreePort()
    const adminPort = await getFreePort()
    const template = await readFile(path.join(root, 'deploy/caddy/Caddyfile.template'), 'utf8')
    const config = `{\n\tadmin 127.0.0.1:${adminPort}\n}\n${template
      .replace('{{SITE_ADDRESS}}', `http://127.0.0.1:${proxyPort}`)
      .replaceAll('{{API_PORT}}', String(backendPort))
      .replaceAll('{{WEB_ROOT}}', blueWebRoot.replaceAll('\\', '/'))}`
    const configPath = path.join(directory, 'Caddyfile')
    const greenConfigPath = path.join(directory, 'Caddyfile.green')
    await writeFile(configPath, config, 'ascii')
    runChecked(caddyExe, ['validate', '--config', configPath, '--adapter', 'caddyfile'])
    runningCaddy = spawn(caddyExe, ['run', '--config', configPath, '--adapter', 'caddyfile'], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    })
    const proxyUrl = `http://127.0.0.1:${proxyPort}`
    const health = await waitFor(`${proxyUrl}/healthz`)
    const ready = await waitFor(`${proxyUrl}/readyz`)
    const api = await waitFor(`${proxyUrl}/api/read`)
    const index = await waitFor(`${proxyUrl}/`)
    const blueEntryAsset = await waitFor(`${proxyUrl}/assets/blue.js`)
    const bluePreloadAsset = await waitFor(`${proxyUrl}/assets/blue-preload.js`)
    const blueStyleAsset = await waitFor(`${proxyUrl}/assets/blue.css`)
    const missingBlueAsset = await waitFor(`${proxyUrl}/assets/missing-blue.js`, 404)
    const event = await readSseEvent(`${proxyUrl}/api/quotes/events`)
    assert.match(health.body, /caddy-drill-blue/)
    assert.match(ready.body, /caddy-drill-blue/)
    assert.match(api.body, /caddy-drill-blue/)
    assert.match(index.body, /AIBJ Caddy drill/)
    assert.match(index.body, /\/assets\/blue\.js/)
    assert.equal(blueEntryAsset.body, 'export const release = "blue"\n')
    assert.equal(bluePreloadAsset.body, 'export const preload = "blue"\n')
    assert.equal(blueStyleAsset.body, 'body{--release:blue}\n')
    assert.match(event, /caddy-drill-blue/)

    eventStream = subscribeWithReconnect(`${proxyUrl}/api/quotes/events`)
    assert.equal(await eventStream.firstEvent, 'caddy-drill-blue')
    requestObserver = observeRequests(`${proxyUrl}/api/read`)
    await waitForCondition(() => requestObserver.releases.includes('caddy-drill-blue'), 'Continuous API probe did not observe the blue release')
    const inFlightRead = request(`${proxyUrl}/api/delayed-read`)
    await waitForCondition(backend.delayedReadStarted, 'The in-flight API request did not reach the blue backend')
    const greenBackendPort = await listen(greenBackend.server)
    const greenConfig = config
      .replaceAll(String(backendPort), String(greenBackendPort))
      .replaceAll(blueWebRoot.replaceAll('\\', '/'), greenWebRoot.replaceAll('\\', '/'))
    await writeFile(greenConfigPath, greenConfig, 'ascii')
    runChecked(caddyExe, ['validate', '--config', greenConfigPath, '--adapter', 'caddyfile'])
    runChecked(caddyExe, ['reload', '--config', greenConfigPath, '--adapter', 'caddyfile', '--address', `127.0.0.1:${adminPort}`])
    const reloadedReady = await waitFor(`${proxyUrl}/readyz`)
    const reloadedApi = await waitFor(`${proxyUrl}/api/read`)
    const completedInFlightRead = await inFlightRead
    const reloadedIndex = await waitFor(`${proxyUrl}/`)
    const retainedBlueEntryAsset = await waitFor(`${proxyUrl}/assets/blue.js`)
    const retainedBluePreloadAsset = await waitFor(`${proxyUrl}/assets/blue-preload.js`)
    const retainedBlueStyleAsset = await waitFor(`${proxyUrl}/assets/blue.css`)
    const greenEntryAsset = await waitFor(`${proxyUrl}/assets/green.js`)
    const greenPreloadAsset = await waitFor(`${proxyUrl}/assets/green-preload.js`)
    const greenStyleAsset = await waitFor(`${proxyUrl}/assets/green.css`)
    const missingGreenAsset = await waitFor(`${proxyUrl}/assets/missing-green.js`, 404)
    assert.match(reloadedReady.body, /caddy-drill-green/)
    assert.match(reloadedApi.body, /caddy-drill-green/)
    assert.equal(completedInFlightRead.statusCode, 200)
    assert.match(completedInFlightRead.body, /caddy-drill-blue/)
    assert.match(reloadedIndex.body, /\/assets\/green\.js/)
    assert.equal(retainedBlueEntryAsset.body, 'export const release = "blue"\n')
    assert.equal(retainedBluePreloadAsset.body, 'export const preload = "blue"\n')
    assert.equal(retainedBlueStyleAsset.body, 'body{--release:blue}\n')
    assert.equal(greenEntryAsset.body, 'export const release = "green"\n')
    assert.equal(greenPreloadAsset.body, 'export const preload = "green"\n')
    assert.equal(greenStyleAsset.body, 'body{--release:green}\n')
    await waitForCondition(() => requestObserver.releases.includes('caddy-drill-green'), 'Continuous API probe did not observe the green release')
    await requestObserver.stop()
    assert.deepEqual(requestObserver.errors, [])
    backend.drain()
    const reconnectedRelease = await eventStream.recovered
    eventStream.stop()
    assert.equal(reconnectedRelease, 'caddy-drill-green')
    return { proxyPort, backendPort, greenBackendPort, health: health.statusCode, ready: ready.statusCode, api: api.statusCode, index: index.statusCode, inFlightRead: completedInFlightRead.statusCode, blueEntryAsset: blueEntryAsset.statusCode, bluePreloadAsset: bluePreloadAsset.statusCode, blueStyleAsset: blueStyleAsset.statusCode, missingBlueAsset: missingBlueAsset.statusCode, retainedBlueEntryAsset: retainedBlueEntryAsset.statusCode, retainedBluePreloadAsset: retainedBluePreloadAsset.statusCode, retainedBlueStyleAsset: retainedBlueStyleAsset.statusCode, greenEntryAsset: greenEntryAsset.statusCode, greenPreloadAsset: greenPreloadAsset.statusCode, greenStyleAsset: greenStyleAsset.statusCode, missingGreenAsset: missingGreenAsset.statusCode, reloaded: true, continuousApiRequests: requestObserver.releases.length, sseReconnectRelease: reconnectedRelease }
  } finally {
    await requestObserver?.stop()
    eventStream?.stop()
    await stopChild(runningCaddy)
    await close(backend.server)
    await close(greenBackend.server)
    await rm(directory, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const caddyExe = readArgument('--caddy-exe') || process.env.AIBJ_CADDY_EXE || 'caddy.exe'
  try {
    console.info(JSON.stringify(await runCaddyRuntimeDrill(caddyExe)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
