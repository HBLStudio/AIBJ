import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')

test('retired sample links keep only the workspace and never forward API or write requests', async () => {
  const { createServer } = await import('vite')
  const previousMode = process.env.AIBJ_E2E_MODE
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'pcm-preview-guard-'))
  let server
  try {
    process.env.AIBJ_E2E_MODE = '1'
    server = await createServer({
      root: path.join(root, 'web'),
      cacheDir,
      server: { host: '127.0.0.1', port: 0, open: false, watch: null, hmr: false },
      optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [{
        name: 'local-read-only-samples',
        enforce: 'pre',
        configureServer(preview) {
          preview.middlewares.use((_request, response) => response.end('sample'))
        },
      }],
    })
    await server.listen()
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    const request = (route, method = 'GET') => globalThis.fetch(origin + route, { method, redirect: 'manual' })
    for (const route of ['/', '/quotes', '/production-orders', '/labor-fee', '/supplier-contracts', '/settings']) {
      const result = await request(`${route}?sku=sample&draft=1`)
      assert.equal(result.status, 302, route)
      assert.equal(result.headers.get('location'), `http://127.0.0.1:5174${route === '/' ? '/quotes' : route}`)
      assert.equal(result.headers.get('referrer-policy'), 'no-referrer')
    }
    for (const [method, route] of [['GET', '/api/auth/me'], ['GET', '/api/quotes'], ['POST', '/api/quotes'], ['PUT', '/production-orders']]) {
      const result = await request(route, method)
      assert.equal(result.status, 410, `${method} ${route}`)
      assert.equal(result.headers.has('location'), false)
      await result.body?.cancel()
    }
  } finally {
    if (previousMode === undefined) delete process.env.AIBJ_E2E_MODE
    else process.env.AIBJ_E2E_MODE = previousMode
    await server?.close()
    await rm(cacheDir, { recursive: true, force: true })
  }
})

test('local preview restarts use unique logs rather than re-opening a locked log', async () => {
  const source = await readFile(path.join(root, 'scripts/start-web.ps1'), 'utf8')
  assert.match(source, /api-dev-\$launchId\.out\.log/)
  assert.match(source, /api-dev-\$launchId\.err\.log/)
  assert.match(source, /web-dev-\$launchId\.out\.log/)
})

test('a local launcher that has exited fails immediately instead of waiting 45 seconds', { skip: process.platform !== 'win32' }, async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'aibj-preview-exit-'))
  try {
    const harness = path.join(tmp, 'early-exit.ps1')
    await writeFile(harness, `param([string]$Launcher)
$ErrorActionPreference = 'Stop'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Launcher, [ref]$null, [ref]$null)
$function = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Wait-AibjHttpOk' }, $true)
Invoke-Expression $function.Extent.Text
function Test-AibjHttpOk([string]$Uri) { return $false }
function Get-Process { param($Id, $ErrorAction) return $null }
$probeTimer = [System.Diagnostics.Stopwatch]::StartNew()
try { Wait-AibjHttpOk 'http://isolated.test/' 45 'debug API' 12345 'isolated.err.log'; throw 'Expected early failure' }
catch { if ($_.Exception.Message -notlike '*launcher exited*') { throw }; 'early-exit-detected' }
if ($probeTimer.Elapsed.TotalSeconds -ge 5) { throw 'exited launcher detection waited instead of failing promptly' }
`)
    // Time the behavior inside the harness, independently of cold PowerShell startup.
    const output = execFileSync('pwsh.exe', ['-NoProfile', '-File', harness, '-Launcher', path.join(root, 'scripts/start-web.ps1')], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    assert.match(output, /early-exit-detected/)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('local preview launcher detaches Vite and keeps login off blue-green ports', async () => {
  const startWeb = await readFile(path.join(root, 'scripts/start-web.ps1'), 'utf8')
  assert.match(startWeb, /Win32_Process/)
  assert.match(startWeb, /Win32_ProcessStartup/)
  assert.match(startWeb, /\.Create\(\$CommandLine, \$RepoRoot, \$startup\)/)
  assert.match(startWeb, /AIBJ_DEV_API_PORT/)
  assert.match(startWeb, /8793/)
  assert.match(startWeb, /blue-green production port/)
  assert.match(startWeb, /127\\\.0\\\.0\\\.1/)
  assert.match(startWeb, /AIBJ_PROCESS_OWNED_ENV/)
  assert.match(startWeb, /set WEB_PORT=\$webPort/)
  assert.match(startWeb, /npm\.cmd run dev:web/)
  assert.match(startWeb, /npm\.cmd run dev:api/)
  assert.doesNotMatch(startWeb, /Start-Process/)
  assert.doesNotMatch(startWeb, /8791\/8792/)

  const e2eLauncher = await readFile(path.join(root, 'scripts/start-e2e-web.mjs'), 'utf8')
  assert.match(e2eLauncher, /AIBJ_E2E_MODE = '1'/)
  assert.match(e2eLauncher, /WEB_PORT = process\.env\.E2E_WEB_PORT \|\| '5175'/)
  assert.match(e2eLauncher, /createServer\(/)

  const playwright = await readFile(path.join(root, 'playwright.config.ts'), 'utf8')
  assert.match(playwright, /scripts\/start-e2e-web\.mjs/)
  assert.match(playwright, /reuseExistingServer: false/)
  assert.match(playwright, /process\.env\.E2E_WEB_PORT \|\| '5175'/)
  assert.doesNotMatch(playwright, /npm\.cmd run dev --workspace web/)

  const viteConfig = await readFile(path.join(root, 'web/vite.config.ts'), 'utf8')
  assert.match(viteConfig, /AIBJ_DEV_API_PORT \|\| '8793'/)
  assert.match(viteConfig, /WEB_PORT \|\| '5174'/)
  assert.doesNotMatch(viteConfig, /AIBJ_DEV_API_PORT \|\| '8791'/)
})
