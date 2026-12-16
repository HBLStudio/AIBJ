import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { fileURLToPath, URL } from 'node:url'

test('local cleanup only expires inactive test outputs and never follows a junction', { skip: process.platform !== 'win32' }, async context => {
  const root = await mkdtemp(path.join(tmpdir(), 'pcm-dev-cleanup-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const script = path.join(root, 'scripts/windows/Clear-AIBJDevNoise.ps1')
  await mkdir(path.dirname(script), { recursive: true })
  await copyFile(new URL('./windows/Clear-AIBJDevNoise.ps1', import.meta.url), script)
  const run = (...args) => execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script, ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
  })
  const old = new Date(Date.now() - 35 * 86400000)
  const protectedFiles = ['logs/archive/old.log', '.tmp/publish-db-old.json', '.tmp/pcm-speed-abc123/baseline.json',
    '.tmp/quote-transfer-postgres-123/cluster/PG_VERSION', 'data/postgres/source', 'releases/20260101-010101/file',
    '.tmp/unknown/old.log', 'output/review/report.txt', '.local/publish-park-1/stash.patch']
  const staleFiles = ['test-results/a/result.txt', '.tmp/pcm-speed-abc123/releases/control/node.exe',
    '.tmp/drill-temp/aibj-wps-setup-Ab1234/setup.exe']
  const recent = '.tmp/pcm-speed-abc123/releases/candidate/nested/current.log'
  const linked = 'playwright-report'
  const folders = new Set()
  for (const name of [...protectedFiles, ...staleFiles, recent, `${linked}/index.html`]) {
    const file = path.join(root, name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, name)
    if (name !== recent) await utimes(file, old, old)
    for (let parent = path.dirname(file); parent !== root; parent = path.dirname(parent)) folders.add(parent)
  }
  await symlink(path.join(root, 'data'), path.join(root, linked, 'redirect'), 'junction')
  for (const folder of folders) await utimes(folder, old, old)
  const preview = run()
  assert.match(preview, /test-results/)
  for (const name of staleFiles) assert.equal(await readFile(path.join(root, name), 'utf8'), name)
  run('-Apply')
  for (const name of staleFiles) await assert.rejects(readFile(path.join(root, name)), { code: 'ENOENT' })
  for (const name of [...protectedFiles, recent, `${linked}/index.html`]) assert.equal(await readFile(path.join(root, name), 'utf8'), name)
  assert.match(run('-Apply'), /0 files/)
  await mkdir(path.join(root, 'test-results'))
  await utimes(path.join(root, 'test-results'), old, old)
  assert.match(run('-Apply', '-Daily'), /test-results/)
  assert.match(run('-Apply', '-Daily'), /already checked/)
})

test('a locked runtime protects its entire release until the lock is released', { skip: process.platform !== 'win32' }, async context => {
  const root = await mkdtemp(path.join(tmpdir(), 'pcm-release-retention-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const versions = ['20260101-010101', '20260102-010101', '20260103-010101']
  for (const version of versions) await mkdir(path.join(root, 'releases', version, '.runtime'), { recursive: true })
  const runtime = path.join(root, 'releases', versions[0], '.runtime')
  const manifest = path.join(runtime, 'manifest.json')
  const executable = path.join(runtime, 'node.exe')
  await writeFile(manifest, 'preserve')
  await writeFile(executable, 'locked')
  const script = fileURLToPath(new URL('./windows/Cleanup-AIBJDisk.ps1', import.meta.url))
  const options = { encoding: 'utf8', windowsHide: true, timeout: 60000,
    env: { ...process.env, PCM_FIXTURE_ROOT: root, PCM_FIXTURE_EXE: executable, PCM_CLEANUP: script } }
  const output = execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $handle = [IO.File]::OpenRead($env:PCM_FIXTURE_EXE)
    try { & $env:PCM_CLEANUP -ProjectRoot $env:PCM_FIXTURE_ROOT -KeepReleases 2 }
    finally { $handle.Dispose() }`], options)
  assert.match(output, /runtime is locked or inaccessible/)
  assert.equal(await readFile(manifest, 'utf8'), 'preserve')
  execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script, '-ProjectRoot', root, '-KeepReleases', '2'], options)
  await assert.rejects(readFile(manifest), { code: 'ENOENT' })
})
