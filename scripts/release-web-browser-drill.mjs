/* global console, process, document, getComputedStyle, performance */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { URL } from 'node:url'
import { chromium } from '@playwright/test'
import { stageRelease } from './stage-release.mjs'

const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-web-window-'))
const now = Date.parse('2026-11-17T00:00:00Z')
let browser
let servedRoot
const fetched = new Set()
const server = http.createServer(async (request, response) => {
  const relative = decodeURIComponent(new URL(request.url, 'http://localhost').pathname).replace(/^\//, '') || 'index.html'
  const file = path.resolve(servedRoot, relative)
  if (!file.startsWith(servedRoot + path.sep)) { response.writeHead(400).end(); return }
  try {
    const bytes = await readFile(file)
    const type = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)]
    fetched.add(relative)
    response.writeHead(200, { 'content-type': type ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(bytes)
  } catch { response.writeHead(404).end() }
})

async function build(name) {
  const directory = path.join(root, `build-${name}`)
  await mkdir(path.join(directory, 'assets'), { recursive: true })
  await writeFile(path.join(directory, 'index.html'), `<title>${name}</title><button>load</button><output></output><script type="module" src="/assets/${name}-entry.js"></script>`)
  await writeFile(path.join(directory, `assets/${name}-entry.js`), `document.querySelector('button').onclick=async()=>{const module=await import('./${name}-lazy.js');document.querySelector('output').textContent=module.value;const link=document.createElement('link');link.rel='stylesheet';link.href='/assets/${name}.css';document.head.append(link)}`)
  await writeFile(path.join(directory, `assets/${name}-lazy.js`), `export {value} from './${name}-grandchild.js'`)
  await writeFile(path.join(directory, `assets/${name}-grandchild.js`), `export const value='${name}-loaded'`)
  await writeFile(path.join(directory, `assets/${name}.css`), `output{color:rgb(7, 18, 29);background-image:url('/assets/${name}.svg')}`)
  await writeFile(path.join(directory, `assets/${name}.svg`), '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')
  return directory
}

try {
  const backendDir = path.join(root, 'backend')
  await mkdir(backendDir)
  await writeFile(path.join(backendDir, 'fixture.js'), 'export {}')
  const oldBuild = await build('old')
  const oldRelease = path.join(root, 'release-old')
  stageRelease({ backendDir, webDir: oldBuild, stagingDir: oldRelease, now })
  servedRoot = path.join(oldRelease, 'web')
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  browser = await chromium.launch(process.env.E2E_USE_BUNDLED_BROWSER === '1' ? { headless: true } : { channel: 'chrome', headless: true })
  const context = await browser.newContext()
  const oldPage = await context.newPage()
  await oldPage.goto(origin)
  assert.equal(await oldPage.title(), 'old')
  assert.equal(fetched.has('assets/old-lazy.js'), false, 'lazy module must not be loaded before cutover')
  const newBuild = await build('new')
  const nextRelease = path.join(root, 'release-new')
  stageRelease({ backendDir, webDir: newBuild, previousWebDir: servedRoot, stagingDir: nextRelease, now: now + 86_400_000 })
  servedRoot = path.join(nextRelease, 'web')
  await rm(oldRelease, { recursive: true })
  await oldPage.getByRole('button', { name: 'load' }).click()
  await oldPage.locator('output').filter({ hasText: 'old-loaded' }).waitFor()
  await oldPage.waitForFunction(() => getComputedStyle(document.querySelector('output')).color === 'rgb(7, 18, 29)')
  await oldPage.waitForFunction(() => performance.getEntriesByType('resource').some(item => item.name.endsWith('/assets/old.svg')))
  for (const file of ['old-lazy.js', 'old-grandchild.js', 'old.css', 'old.svg']) assert.ok(fetched.has(`assets/${file}`))
  const newPage = await context.newPage()
  await newPage.goto(origin)
  assert.equal(await newPage.title(), 'new')
  await newPage.getByRole('button', { name: 'load' }).click()
  await newPage.locator('output').filter({ hasText: 'new-loaded' }).waitFor()
  const expired = path.join(root, 'release-expired')
  stageRelease({ backendDir, webDir: newBuild, previousWebDir: servedRoot, stagingDir: expired, now: now + 9 * 86_400_000 })
  servedRoot = path.join(expired, 'web')
  assert.equal((await context.request.get(`${origin}/assets/old-grandchild.js`)).status(), 404)
  assert.equal((await context.request.get(`${origin}/assets/new-grandchild.js`)).status(), 200)
  console.info('PASS: open old page loaded lazy module, transitive module, CSS and image after cutover and old directory removal; expired assets absent from next release')
} finally {
  await browser?.close()
  await new Promise(resolve => server.close(resolve))
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
