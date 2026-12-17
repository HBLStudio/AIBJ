import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { sealReleaseRuntime, verifyReleaseRuntime } from './release-runtime.mjs'

const v2 = 'managed-v2-windows-sharing'
const v4 = 'managed-v4-bounded-fallback'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
async function oldSealed(f, version = 'v1') {
  const metadata = JSON.parse(f.manifest)
  delete metadata.logging
  for (const name of ['log-sink.mjs', 'log-archive.mjs']) {
    const bytes = await readFile(path.resolve(`scripts/test-support/logging-${version}/${name}.txt`))
    await writeFile(path.join(f.releaseDir, '.runtime', name), bytes)
    Object.assign(metadata.files.find(file => file.path === `.runtime/${name}`), { bytes: bytes.length, sha256: hash(bytes) })
  }
  await writeFile(path.join(f.releaseDir, '.runtime/manifest.json'), JSON.stringify(metadata) + '\n')
  f.manifest = await readFile(path.join(f.releaseDir, '.runtime/manifest.json'))
}
async function existingV2(f) {
  const location = path.join(f.releaseDir, '.runtime-logging/versions', v2)
  await mkdir(location, { recursive: true })
  const files = []
  for (const name of ['log-sink.mjs', 'log-archive.mjs']) {
    const bytes = Buffer.from((await readFile(path.resolve(`scripts/test-support/logging-v2/${name}.txt`))).toString('utf8').replaceAll('\r\n', '\n'))
    await writeFile(path.join(location, name), bytes)
    files.push({ name, bytes: bytes.length, sha256: hash(bytes) })
  }
  const manifest = Buffer.from(JSON.stringify({ schemaVersion: 1, version: v2, baseManifestSha256: hash(f.manifest), files }) + '\n')
  await writeFile(path.join(location, 'manifest.json'), manifest)
  const pointer = Buffer.from(JSON.stringify({ schemaVersion: 1, version: v2, baseManifestSha256: hash(f.manifest), bundleSha256: hash(manifest) }) + '\n')
  await writeFile(path.join(f.releaseDir, '.runtime-logging/active.json'), pointer)
  return { location, pointer, manifest, files }
}

async function fixture(run) {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'aibj-release-logging-'))
  const releaseDir = path.join(projectRoot, 'releases', '20261117-000000000')
  const sourceDirectory = path.join(projectRoot, 'helpers')
  try {
    for (const dir of ['api', 'worker', 'helpers', 'releases/20261117-000000000/dist/api/src']) {
      await mkdir(path.join(projectRoot, dir), { recursive: true })
    }
    await writeFile(path.join(projectRoot, 'package.json'), '{"name":"aibj","type":"module","dependencies":{}}')
    await writeFile(path.join(projectRoot, 'package-lock.json'), '{"lockfileVersion":3,"packages":{"":{}}}')
    for (const dir of ['api', 'worker']) await writeFile(path.join(projectRoot, dir, 'package.json'), '{"dependencies":{}}')
    const entry = path.join(releaseDir, 'dist/api/src/index.js')
    await writeFile(entry, `for(let i=0;i<900;i++) console.log(JSON.stringify({i,text:'中'.repeat(7000)}));`)
    for (const name of ['log-sink.mjs', 'log-archive.mjs']) await copyFile(path.resolve('scripts', name), path.join(sourceDirectory, name))
    const sealed = await sealReleaseRuntime({ projectRoot, releaseDir, nodeExe: process.execPath })
    const manifest = await readFile(path.join(releaseDir, '.runtime/manifest.json'))
    const api = await import('./release-logging.mjs')
    await run({ projectRoot, releaseDir, sourceDirectory, entry, sealed, manifest, ...api })
  } finally {
    const relative = path.relative(os.tmpdir(), projectRoot)
    assert.ok(!relative.includes(path.sep) && relative.startsWith('aibj-release-logging-'))
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

test('versioned logging selection preserves the original seal and runs independently of source helpers', async () => {
  await fixture(async f => {
    const previousSink = (await f.selectReleaseLogging(f.releaseDir)).sink
    const installed = await f.installReleaseLogging(f)
    assert.notEqual(installed.sink, previousSink)
    assert.equal(installed.version, v4)
    assert.equal(installed.directoryName, 'managed-v4')
    assert.deepEqual(await readFile(path.join(f.releaseDir, '.runtime/manifest.json')), f.manifest)
    await verifyReleaseRuntime(f.releaseDir)
    await rm(f.sourceDirectory, { recursive: true })
    const selected = await f.selectReleaseLogging(f.releaseDir)
    assert.equal(selected.sink, installed.sink)
    const managed = path.join(f.projectRoot, 'managed')
    const processResult = spawnSync(f.sealed.nodeExe, ['--import', pathToFileURL(selected.sink).href, f.entry], {
      encoding: 'utf8', windowsHide: true, timeout: 30000,
      env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', AIBJ_MANAGED_LOG_DIR: managed,
        AIBJ_MANAGED_LOG_OUT: 'api.out.log', AIBJ_MANAGED_LOG_ERR: 'api.err.log' },
    })
    assert.equal(processResult.status, 0, processResult.stderr)
    assert.equal(processResult.stdout, '')
    assert.equal(processResult.stderr, '')
    const { readdir } = await import('node:fs/promises')
    const archives = (await readdir(path.join(managed, 'archive'))).filter(name => name.endsWith('.gz')).sort()
    assert.ok(archives.length > 0)
    const chunks = await Promise.all(archives.map(async name => gunzipSync(await readFile(path.join(managed, 'archive', name)))))
    chunks.push(await readFile(path.join(managed, 'api.out.log')))
    const records = Buffer.concat(chunks).toString('utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(records.map(row => row.i), Array.from({ length: 900 }, (_, i) => i))
    assert.ok(records.every(row => row.text === '中'.repeat(7000)))
  })
})

test('a new sealed candidate with no addon selects its verified v4 protocol and directory', async () => {
  await fixture(async f => {
    const selected = await f.selectReleaseLogging(f.releaseDir)
    assert.equal(selected.version, 'sealed')
    assert.equal(selected.helperVersion, v4)
    assert.equal(selected.directoryName, 'managed-v4')
    assert.equal((await verifyReleaseRuntime(f.releaseDir)).logging.directoryName, 'managed-v4')
    const archive = path.join(f.releaseDir, '.runtime/log-archive.mjs')
    await writeFile(archive, 'damaged sealed helper')
    await assert.rejects(f.selectReleaseLogging(f.releaseDir), /runtime_file_changed/)
  })
})

test('a dependency-only seal uses only the verified current repository v4 helper for a new process', async () => {
  await fixture(async f => {
    const manifest = JSON.parse(f.manifest)
    delete manifest.logging
    for (const name of ['log-sink.mjs', 'log-archive.mjs']) {
      await rm(path.join(f.releaseDir, '.runtime', name))
      manifest.files = manifest.files.filter(file => file.path !== `.runtime/${name}`)
    }
    await writeFile(path.join(f.releaseDir, '.runtime/manifest.json'), JSON.stringify(manifest) + '\n')
    await assert.deepEqual((await verifyReleaseRuntime(f.releaseDir)).logging, null)
    const selected = await f.selectReleaseLogging(f.releaseDir)
    assert.equal(selected.version, 'sealed')
    assert.equal(selected.helperVersion, v4)
    assert.equal(selected.directoryName, 'managed-v4')
    const managed = path.join(f.projectRoot, 'managed-v4')
    const processResult = spawnSync(process.execPath, ['--import', pathToFileURL(selected.sink).href, f.entry], {
      encoding: 'utf8', windowsHide: true, timeout: 30000,
      env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', AIBJ_MANAGED_LOG_DIR: managed,
        AIBJ_MANAGED_LOG_OUT: 'api.out.log', AIBJ_MANAGED_LOG_ERR: 'api.err.log' },
    })
    assert.equal(processResult.status, 0, processResult.stderr)
    assert.ok((await readFile(path.join(managed, 'api.out.log'))).length > 0)
  })
})

test('existing sealed v1/v2 and fixed-hash v2 addons remain usable with explicit known risks; v4 never overwrites them', async () => {
  await fixture(async f => {
    for (const version of ['v1', 'v2']) {
      await oldSealed(f, version)
      const sealed = await f.selectReleaseLogging(f.releaseDir)
      assert.equal(sealed.directoryName, 'managed')
      assert.ok(sealed.knownRisks.includes('online_lock_reclamation_race'))
    }
    const old = await existingV2(f)
    assert.equal((await f.selectReleaseLogging(f.releaseDir)).version, v2)
    assert.equal((await f.selectReleaseLogging(f.releaseDir)).directoryName, 'managed')
    const installed = await f.installReleaseLogging(f)
    assert.equal(installed.version, v4)
    assert.equal(installed.directoryName, 'managed-v4')
    assert.deepEqual(await readFile(path.join(f.releaseDir, '.runtime/manifest.json')), f.manifest)
    assert.deepEqual(await readFile(path.join(old.location, 'manifest.json')), old.manifest)
    for (const file of old.files) assert.equal(hash(await readFile(path.join(old.location, file.name))), file.sha256)
    await writeFile(path.join(f.releaseDir, '.runtime-logging/active.json'), old.pointer)
    const selected = await f.selectReleaseLogging(f.releaseDir)
    assert.equal(selected.version, v2)
    assert.ok(selected.knownRisks.includes('online_lock_reclamation_race'))
    // A v3 file under a v2 directory, even with a self-consistent manifest, is rejected.
    const changed = await readFile(path.join(path.dirname(installed.sink), 'log-archive.mjs'))
    await writeFile(path.join(old.location, 'log-archive.mjs'), changed)
    await assert.rejects(f.selectReleaseLogging(f.releaseDir), /logging_bundle_hash_mismatch/)
  })
})

test('activation is repeatable, sealed fallback is reversible, and previous selections are retained', async () => {
  await fixture(async f => {
    const first = await f.installReleaseLogging(f)
    const active = path.join(f.releaseDir, '.runtime-logging/active.json')
    const bytes = await readFile(active)
    await f.installReleaseLogging(f)
    assert.deepEqual(await readFile(active), bytes)
    const fallback = await f.useSealedReleaseLogging(f)
    assert.equal(fallback.version, 'sealed')
    assert.match(fallback.sink, /[\\/]\.runtime[\\/]log-sink\.mjs$/)
    assert.equal((await f.installReleaseLogging(f)).sink, first.sink)
    assert.deepEqual(await readFile(path.join(f.releaseDir, '.runtime/manifest.json')), f.manifest)
    await verifyReleaseRuntime(f.releaseDir)
    const { readdir } = await import('node:fs/promises')
    assert.equal((await readdir(path.join(f.releaseDir, '.runtime-logging/history'))).length, 2)
  })
})

test('a changed source or selected bundle fails closed rather than falling back to the old helper', async () => {
  await fixture(async f => {
    const source = path.join(f.sourceDirectory, 'log-archive.mjs')
    const bytes = await readFile(source)
    await writeFile(source, 'changed helper')
    await assert.rejects(f.installReleaseLogging(f), /logging_source_hash_mismatch/)
    assert.equal((await f.selectReleaseLogging(f.releaseDir)).version, 'sealed')
    await writeFile(source, bytes)
    const installed = await f.installReleaseLogging(f)
    await writeFile(path.join(path.dirname(installed.sink), 'log-archive.mjs'), 'damaged bundle')
    await assert.rejects(f.selectReleaseLogging(f.releaseDir), /logging_bundle_hash_mismatch/)
    await verifyReleaseRuntime(f.releaseDir)
  })
})

test('changed base binding, malformed pointers, and targets outside releases are rejected', async () => {
  await fixture(async f => {
    await f.installReleaseLogging(f)
    const base = path.join(f.releaseDir, '.runtime/manifest.json')
    await writeFile(base, Buffer.concat([f.manifest, Buffer.from(' ')]))
    await assert.rejects(f.selectReleaseLogging(f.releaseDir), /logging_base_manifest_changed/)
    await writeFile(base, f.manifest)
    await writeFile(path.join(f.releaseDir, '.runtime-logging/active.json'), '{"version":"../../escape"}')
    await assert.rejects(f.selectReleaseLogging(f.releaseDir), /logging_selection_invalid/)
    await assert.rejects(f.installReleaseLogging({ ...f, releaseDir: f.projectRoot }), /logging_release_outside_releases/)
  })
})

test('PowerShell recovery selects the verified addon without replacing the sealed runtime', {
  skip: process.platform !== 'win32',
}, async () => {
  await fixture(async f => {
    const installed = await f.installReleaseLogging(f)
    const quote = value => `'${value.replaceAll("'", "''")}'`
    const source = `. ${quote(path.resolve('scripts/windows/AIBJ-ReleaseRuntime.ps1'))}
$NodeExe=${quote(process.execPath)}
Get-AibjReleaseRuntime ${quote(f.entry)} | ConvertTo-Json -Compress`
    const result = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', source], {
      encoding: 'utf8', windowsHide: true, timeout: 30000,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).Sink, installed.sink)
    const runtimeJson = result.stdout.trim().split(/\r?\n/).at(-1)
    assert.equal(JSON.parse(runtimeJson).DirectoryName, 'managed-v4')
    assert.equal(JSON.parse(result.stdout).Node, f.sealed.nodeExe)
    const archive = path.join(path.dirname(installed.sink), 'log-archive.mjs')
    const helperBytes = await readFile(archive)
    await writeFile(archive, 'damaged selected logging helper')
    const damaged = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', source], {
      encoding: 'utf8', windowsHide: true, timeout: 30000,
    })
    assert.notEqual(damaged.status, 0)
    assert.match(damaged.stderr, /Versioned logging verification failed/)
    assert.equal(damaged.stdout, '')
    await writeFile(archive, helperBytes)
    const cli = spawnSync(process.execPath, [path.resolve('scripts/release-logging.mjs'),
      '--use-sealed', '--project-root', f.projectRoot, '--release-dir', f.releaseDir], {
      encoding: 'utf8', windowsHide: true, timeout: 30000,
    })
    assert.equal(cli.status, 0, cli.stderr)
    assert.equal(JSON.parse(cli.stdout).version, 'sealed')
    assert.deepEqual(await readFile(path.join(f.releaseDir, '.runtime/manifest.json')), f.manifest)
  })
})

test('PowerShell uses isolated directories for new sealed v4 without active selection, old seals, v2 and v4 addons', {
  skip: process.platform !== 'win32',
}, async () => {
  await fixture(async f => {
    const quote = value => `'${value.replaceAll("'", "''")}'`
    const verify = async expected => {
      const source = `. ${quote(path.resolve('scripts/windows/AIBJ-ReleaseRuntime.ps1'))}
$NodeExe=${quote(process.execPath)}
$ProjectRoot=${quote(f.projectRoot)}
function Get-ChildEnvironment($Overrides) {
  $envMap=@{SystemRoot=$env:SystemRoot;Path=$env:Path;TEMP=$env:TEMP;TMP=$env:TMP}
  foreach($key in $Overrides.Keys){$envMap[$key]=$Overrides[$key]}
  return $envMap
}
$runtime=Get-AibjReleaseRuntime ${quote(f.entry)}
$child=Start-AibjManagedProcess ${quote(f.entry)} @{} ${quote(path.join(f.projectRoot, 'logs/api.out.log'))} ${quote(path.join(f.projectRoot, 'logs/api.err.log'))}
$child.WaitForExit()
if($child.ExitCode -ne 0){throw 'isolated child failed'}
$runtime | ConvertTo-Json -Compress`
      await mkdir(path.join(f.projectRoot, 'logs'), { recursive: true })
      const result = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', source], {
        encoding: 'utf8', windowsHide: true, timeout: 30000,
      })
      assert.equal(result.status, 0, result.stderr)
      assert.equal(JSON.parse(result.stdout).DirectoryName, expected)
      assert.ok((await readFile(path.join(f.projectRoot, 'logs', expected, 'api.out.log'))).length > 0)
      await rm(path.join(f.projectRoot, 'logs'), { recursive: true })
    }
    await verify('managed-v4') // no .runtime-logging/active.json
    await oldSealed(f)
    await verify('managed')
    await existingV2(f)
    await verify('managed')
    await f.installReleaseLogging(f)
    await verify('managed-v4')
  })
})

test('PowerShell starts an unsealed legacy release only with the verified repository v4 helper', {
  skip: process.platform !== 'win32',
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-legacy-runtime-'))
  const entry = path.join(root, 'releases', 'legacy', 'dist', 'api', 'src', 'index.js')
  try {
    await mkdir(path.dirname(entry), { recursive: true })
    await writeFile(entry, 'console.log("legacy-repository-v4")')
    const quote = value => `'${value.replaceAll("'", "''")}'`
    const source = `. ${quote(path.resolve('scripts/windows/AIBJ-ReleaseRuntime.ps1'))}
$NodeExe=${quote(process.execPath)}
$ProjectRoot=${quote(root)}
function Get-ChildEnvironment($Overrides) {
  $envMap=@{SystemRoot=$env:SystemRoot;Path=$env:Path;TEMP=$env:TEMP;TMP=$env:TMP}
  foreach($key in $Overrides.Keys){$envMap[$key]=$Overrides[$key]}
  return $envMap
}
$runtime=Get-AibjReleaseRuntime ${quote(entry)}
$child=Start-AibjManagedProcess ${quote(entry)} @{} ${quote(path.join(root, 'logs/api.out.log'))} ${quote(path.join(root, 'logs/api.err.log'))}
$child.WaitForExit()
if($child.ExitCode -ne 0){throw 'isolated legacy child failed'}
$runtime | ConvertTo-Json -Compress`
    const result = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', source], {
      encoding: 'utf8', windowsHide: true, timeout: 30000,
    })
    assert.equal(result.status, 0, result.stderr)
    const runtimeJson = result.stdout.trim().split(/\r?\n/).at(-1)
    assert.equal(JSON.parse(runtimeJson).DirectoryName, 'managed-v4')
    assert.equal(await readFile(path.join(root, 'logs', 'managed-v4', 'api.out.log'), 'utf8'), 'legacy-repository-v4\n')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
