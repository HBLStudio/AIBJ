/* global Buffer, process */
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { copyChecked, copyTree, digest, mapRuntimeFiles, safeFile, within } from './release-runtime-files.mjs'
import { identifyLoggingHelpers } from './release-logging-versions.mjs'

const moduleRoot = path.dirname(fileURLToPath(import.meta.url))
const exists = file => lstat(file).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error })
const json = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))

async function renameWithRetry(from, to, attempts = 20, delayMs = 250) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (attempt >= attempts || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error
      await delay(delayMs)
    }
  }
}

async function assertTarget(projectRoot, releaseDir) {
  const root = await realpath(projectRoot)
  const release = await realpath(releaseDir)
  const parent = await realpath(path.join(root, 'releases'))
  if (!release.startsWith(parent + path.sep) || path.dirname(release) !== parent) throw new Error('runtime_release_outside_releases')
  if ((await lstat(releaseDir)).isSymbolicLink()) throw new Error('runtime_release_link_rejected')
  return release
}

async function resolveEntrypoints(release, manifest, nodeExe) {
  // Resolve from each real, unchanged historical entrypoint. Never import it:
  // API/Worker imports would connect to the database or start business work.
  const source = `
import { pathToFileURL } from 'node:url';
const [entry, names] = process.argv.slice(1);
process.stdout.write(JSON.stringify(JSON.parse(names).map(name => ({
 name, resolved: import.meta.resolve(name, pathToFileURL(entry).href)
}))));
`
  const resolutions = []
  for (const entry of manifest.entrypoints) {
    const entryPath = await safeFile(release, entry)
    const results = JSON.parse(execFileSync(nodeExe, ['--experimental-import-meta-resolve', '--input-type=module', '--eval', source, entryPath, JSON.stringify(manifest.directDependencies)], {
      encoding: 'utf8', windowsHide: true, timeout: 30_000,
      env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' },
    }))
    for (const item of results) {
      if (!item.resolved.startsWith('file:')) throw new Error('runtime_dependency_resolution_invalid')
      const resolved = await realpath(fileURLToPath(item.resolved))
      if (!resolved.startsWith(path.join(release, 'node_modules') + path.sep)) throw new Error('runtime_dependency_escaped_release')
      resolutions.push({ entry, name: item.name, resolved })
    }
  }
  return resolutions
}

export async function verifyReleaseRuntime(releaseDir) {
  const release = await realpath(releaseDir)
  const manifest = await json(path.join(release, '.runtime/manifest.json'))
  if (manifest.schemaVersion !== 1 || manifest.platform !== process.platform || manifest.architecture !== process.arch ||
      !Array.isArray(manifest.files) || !Array.isArray(manifest.entrypoints) || !Array.isArray(manifest.directDependencies)) {
    throw new Error('runtime_manifest_incompatible')
  }
  await mapRuntimeFiles(manifest.files, async item => {
    const file = await safeFile(release, item.path)
    if ((await lstat(file)).size !== item.bytes || await digest(file) !== item.sha256) throw new Error(`runtime_file_changed:${item.path}`)
  })
  const helperNames = ['log-sink.mjs', 'log-archive.mjs']
  const helperFiles = manifest.files.filter(item => helperNames.some(name => item.path === `.runtime/${name}`))
  let logging = null
  if (helperFiles.length) {
    if (helperFiles.length !== 2 || helperNames.some(name => helperFiles.filter(item => item.path === `.runtime/${name}`).length !== 1)) {
      throw new Error('runtime_logging_manifest_invalid')
    }
    logging = await identifyLoggingHelpers(path.join(release, '.runtime'))
  } else {
    // A dependency-only legacy seal may use the publisher-controlled helpers.
    // Unlisted files in its seal are never silently trusted.
    for (const name of helperNames) if (await exists(path.join(release, '.runtime', name))) throw new Error('runtime_logging_unlisted_helper')
  }
  if (manifest.logging && (!logging || manifest.logging.helperVersion !== logging.helperVersion ||
      manifest.logging.directoryName !== logging.directoryName)) throw new Error('runtime_logging_manifest_invalid')
  const nodeExe = await safeFile(release, manifest.nodePath)
  const version = execFileSync(nodeExe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 }).trim()
  if (version !== manifest.nodeVersion) throw new Error('runtime_node_version_changed')
  return { nodeExe, logging, dependencies: manifest.dependencies.length, resolutions: await resolveEntrypoints(release, manifest, nodeExe) }
}

export async function sealReleaseRuntime({ projectRoot, sourceRoot = projectRoot, releaseDir, nodeExe = process.execPath }) {
  const release = await assertTarget(projectRoot, releaseDir)
  const root = await realpath(sourceRoot)
  if (await exists(path.join(release, '.runtime/manifest.json'))) return verifyReleaseRuntime(release)
  // Never merge with an unknown, partially copied or operator-managed snapshot.
  for (const name of ['node_modules', '.runtime', 'package.json', 'api']) {
    if (await exists(path.join(release, name))) throw new Error(`runtime_target_already_exists:${name}`)
  }
  const lockBytes = await readFile(path.join(root, 'package-lock.json'))
  const lock = JSON.parse(lockBytes.toString('utf8').replace(/^\uFEFF/, ''))
  if (lock.lockfileVersion < 2 || !lock.packages) throw new Error('runtime_lockfile_required')
  const rootPackage = await json(path.join(root, 'package.json'))
  const direct = { ...rootPackage.dependencies }
  for (const workspace of ['api', 'worker']) {
    const file = path.join(root, workspace, 'package.json')
    if (await exists(file)) Object.assign(direct, (await json(file)).dependencies)
  }
  const entries = ['dist/api/src/index.js', 'dist/worker/src/index.js']
  const entrypoints = []
  for (const entry of entries) if (await exists(path.join(release, entry))) entrypoints.push(entry)
  if (!entrypoints.length) throw new Error('runtime_entrypoint_missing')
  const staging = path.join(release, `.runtime-seal-${randomUUID()}.staging`)
  const files = []
  const dependencies = []
  try {
    await mkdir(path.join(staging, 'node_modules'), { recursive: true })
    for (const [relative, record] of Object.entries(lock.packages)) {
      if (!relative.startsWith('node_modules/') || record.dev || record.link) continue
      const source = within(root, relative)
      if (!await exists(source)) {
        if (record.optional) continue // Other OS/CPU optional native binaries are absent by design.
        throw new Error(`runtime_dependency_missing:${relative}`)
      }
      await safeFile(root, `${relative}/package.json`)
      const installed = await json(path.join(source, 'package.json'))
      if (installed.version !== record.version) throw new Error(`runtime_dependency_version_mismatch:${relative}`)
      await copyTree(source, within(staging, relative), files, relative, true)
      dependencies.push({ path: relative, version: record.version, ...(record.integrity ? { integrity: record.integrity } : {}) })
    }
    const runtimeNode = `.runtime/${process.platform === 'win32' ? 'node.exe' : 'node'}`
    await copyChecked(nodeExe, within(staging, runtimeNode), files, runtimeNode)
    // Helpers are self-contained and contain no environment values.
    for (const name of ['log-sink.mjs', 'log-archive.mjs']) {
      const source = path.join(moduleRoot, name)
      if (await exists(source)) await copyChecked(source, within(staging, `.runtime/${name}`), files, `.runtime/${name}`)
    }
    const logging = await identifyLoggingHelpers(path.join(staging, '.runtime'))
    const assets = path.join(root, 'api/assets')
    if (await exists(assets)) await copyTree(assets, path.join(staging, 'api/assets'), files, 'api/assets')
    const packageBytes = Buffer.from(JSON.stringify({ name: 'aibj', private: true, type: rootPackage.type ?? 'commonjs' }) + '\n')
    await writeFile(path.join(staging, 'package.json'), packageBytes)
    files.push({ path: 'package.json', bytes: packageBytes.length, sha256: createHash('sha256').update(packageBytes).digest('hex') })
    const version = execFileSync(nodeExe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim()
    const manifest = {
      schemaVersion: 1, createdAt: new Date().toISOString(), platform: process.platform, architecture: process.arch,
      nodeVersion: version, nodePath: runtimeNode, lockSha256: createHash('sha256').update(lockBytes).digest('hex'),
      entrypoints, directDependencies: Object.keys(direct).sort(), dependencies, files,
      logging: { helperVersion: logging.helperVersion, directoryName: logging.directoryName },
      environment: { NODE_ENV: 'production', API_HOST: '127.0.0.1', secretValues: 'not-recorded', businessData: 'external-persistent-directory' },
    }
    await writeFile(path.join(staging, '.runtime/manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
    // Verify the staged copy using the actual original entry bytes.
    for (const entry of entrypoints) {
      await mkdir(path.dirname(path.join(staging, entry)), { recursive: true })
      await copyChecked(path.join(release, entry), path.join(staging, entry), [], entry)
    }
    await verifyReleaseRuntime(staging)
    if (!lockBytes.equals(await readFile(path.join(root, 'package-lock.json')))) throw new Error('runtime_lock_changed_during_copy')
    // The marker is committed last. Every addition is a complete independent
    // copy; no current process, source dependency, state or business file is edited.
    await renameWithRetry(path.join(staging, 'node_modules'), path.join(release, 'node_modules'))
    if (await exists(path.join(staging, 'api'))) await renameWithRetry(path.join(staging, 'api'), path.join(release, 'api'))
    await renameWithRetry(path.join(staging, 'package.json'), path.join(release, 'package.json'))
    const manifestBytes = await readFile(path.join(staging, '.runtime/manifest.json'))
    await rm(path.join(staging, '.runtime/manifest.json'))
    await renameWithRetry(path.join(staging, '.runtime'), path.join(release, '.runtime'))
    await writeFile(path.join(release, '.runtime/manifest.json.tmp'), manifestBytes, { flag: 'wx' })
    await renameWithRetry(path.join(release, '.runtime/manifest.json.tmp'), path.join(release, '.runtime/manifest.json'))
    return await verifyReleaseRuntime(release)
  } finally {
    // Only remove this invocation's private staging directory, never the release.
    await rm(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
  try {
    if (!args.includes('--release-dir')) throw new Error('usage: --release-dir <release> [--verify | --project-root <repo> [--source-root <checkout>] --node-exe <stable-node>]')
    const summary = args.includes('--verify')
      ? await verifyReleaseRuntime(option('--release-dir'))
      : await sealReleaseRuntime({ projectRoot: option('--project-root'), sourceRoot: option('--source-root'), releaseDir: option('--release-dir'), nodeExe: option('--node-exe') ?? process.execPath })
    process.stdout.write(JSON.stringify({ ok: true, ...summary }) + '\n')
  } catch (error) {
    process.stderr.write(JSON.stringify({ ok: false, error: error.message }) + '\n')
    process.exitCode = 1
  }
}
