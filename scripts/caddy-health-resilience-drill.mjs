/* global Buffer, URL, console, process, setTimeout, clearTimeout */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const listen = (server, port = 0) => new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(port, '127.0.0.1', () => resolve(server.address().port))
})
const close = server => new Promise(resolve => server.close(resolve))
async function freePort() {
  const server = http.createServer()
  const port = await listen(server)
  await close(server)
  return port
}
function request(url, method = 'GET', timeout = 3000) {
  return new Promise((resolve, reject) => {
    const message = http.request(url, { method }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString() }))
    })
    message.setTimeout(timeout, () => message.destroy(new Error('Isolated drill request timed out')))
    message.on('error', reject)
    message.end()
  })
}
async function until(check, label, timeout = 25000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check()) return
    await pause(50)
  }
  throw new Error('Timed out: ' + label)
}

// Uses a separate backend, random loopback ports, disabled config persistence,
// and no database. Never reloads or stops the installed Caddy service.
export async function runCaddyHealthResilienceDrill(caddyExe, templateFile = new URL('../deploy/caddy/Caddyfile.template', import.meta.url)) {
  let slowReadiness = false
  let failedReadiness = false
  let delayedProbeRequests = 0
  let healthyProbeResponses = 0
  let saves = 0
  const timers = new Set()
  const backend = http.createServer((req, res) => {
    if (new URL(req.url, 'http://localhost').pathname === '/readyz') {
      const respond = () => { if (!res.destroyed) { healthyProbeResponses++; res.statusCode = failedReadiness ? 503 : 200; res.end(failedReadiness ? 'not_ready' : 'ready') } }
      if (!slowReadiness) respond()
      else {
        delayedProbeRequests++
        const timer = setTimeout(() => { timers.delete(timer); respond() }, 2400)
        timers.add(timer)
      }
    } else {
      if (req.method === 'PATCH') saves++
      res.end('business-handler-available')
    }
  })
  const backendPort = await listen(backend)
  const directory = await mkdtemp(path.join(tmpdir(), 'aibj-health-drill-'))
  let child
  let logs = ''
  try {
    const proxyPort = await freePort()
    const template = await readFile(templateFile, 'utf8')
    for (const placeholder of ['{{SITE_ADDRESS}}', '{{API_PORT}}', '{{WEB_ROOT}}']) {
      assert.ok(template.includes(placeholder), 'Drill requires an unrendered template; installed configuration is forbidden')
    }
    const config = '{\n admin off\n persist_config off\n auto_https off\n}\n' + template
      .replace('{{SITE_ADDRESS}}', `http://127.0.0.1:${proxyPort}`)
      .replaceAll('{{API_PORT}}', String(backendPort))
      .replaceAll('{{WEB_ROOT}}', directory.replaceAll('\\', '/'))
    const configPath = path.join(directory, 'Caddyfile')
    await writeFile(configPath, config)
    const validated = spawnSync(caddyExe, ['validate', '--config', configPath, '--adapter', 'caddyfile'], { encoding: 'utf8', windowsHide: true })
    assert.equal(validated.status, 0, validated.error?.message ?? validated.stderr)
    child = spawn(caddyExe, ['run', '--config', configPath, '--adapter', 'caddyfile'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    child.stderr.on('data', chunk => { logs += chunk.toString() })
    const url = `http://127.0.0.1:${proxyPort}/api/save-probe`
    const readyUrl = `http://127.0.0.1:${proxyPort}/readyz`
    await until(async () => { try { return (await request(readyUrl)).status === 200 && (await request(url)).status === 200 } catch { return false } }, 'initial readiness')
    slowReadiness = true
    const timedOutProbes = await Promise.all([1, 2].map(async () => {
      try { await request(readyUrl, 'GET', 2000); return false } catch (error) {
        if (error.message !== 'Isolated drill request timed out') throw error
        return true
      }
    }))
    assert.deepEqual(timedOutProbes, [true, true], 'Both readiness clients must really time out')
    assert.ok(delayedProbeRequests >= 2)
    slowReadiness = false
    const transientSave = await request(url, 'PATCH')
    const direct = await request(`http://127.0.0.1:${backendPort}/api/save-probe`)
    assert.equal(direct.status, 200)
    assert.equal(transientSave.status, 200, `One transient probe round blocked an available business handler (${transientSave.status})`)
    assert.equal(saves, 1, 'One client save must produce exactly one backend save')

    failedReadiness = true
    assert.equal((await request(readyUrl)).status, 503, 'A real failed readiness result must remain visible')
    // Longer than the former active-check interval: an unavailable readiness
    // result must not reject an otherwise working business handler.
    const deadline = Date.now() + 6500
    while (Date.now() < deadline) {
      assert.equal((await request(url)).status, 200, 'Readiness failure must not gate available business routes')
      await pause(100)
    }
    failedReadiness = false
    assert.equal((await request(readyUrl)).status, 200)
    backend.closeAllConnections()
    await close(backend)
    const unavailable = await request(url)
    assert.ok([502, 503, 504].includes(unavailable.status), 'A stopped backend must never appear successful')
    await listen(backend, backendPort)
    await until(async () => (await request(url)).status === 200, 'business recovers when its backend returns')
    assert.equal(saves, 1, 'Health changes must not replay the save')
    return { timedOutProbes: 2, transientSave: transientSave.status, directBackend: direct.status, readinessFailure: 503, availableBusinessDuringReadinessFailure: 200, stoppedBackend: unavailable.status, recovered: 200, backendSaves: saves, productionTouched: false }
  } catch (error) {
    const health = logs.split('\n').flatMap(line => {
      try {
        const entry = JSON.parse(line)
        return entry.logger === 'http.handlers.reverse_proxy.health_checker.active' ? [{ at: entry.ts, message: entry.msg, error: entry.error }] : []
      } catch { return [] }
    })
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${JSON.stringify({ healthyProbeResponses, health })}`)
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve))
      child.kill()
      await exited
    }
    for (const timer of timers) clearTimeout(timer)
    backend.closeAllConnections()
    await close(backend)
    const resolved = path.resolve(directory)
    assert.equal(path.dirname(resolved), path.resolve(tmpdir()))
    assert.ok(path.basename(resolved).startsWith('aibj-health-drill-'))
    await rm(resolved, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = process.argv.indexOf('--caddy-exe')
  const templateIndex = process.argv.indexOf('--template-file')
  try {
    console.info(JSON.stringify(await runCaddyHealthResilienceDrill(index >= 0 ? process.argv[index + 1] : process.env.AIBJ_CADDY_EXE || 'caddy.exe', templateIndex >= 0 ? process.argv[templateIndex + 1] : undefined)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
