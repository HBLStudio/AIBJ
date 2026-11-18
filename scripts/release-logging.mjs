import { createHash, randomUUID } from 'node:crypto'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import { lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, unlink } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { safeFile } from './release-runtime-files.mjs'
import { verifyReleaseRuntime } from './release-runtime.mjs'
import { canonicalLoggingBytes, CURRENT_LOGGING_VERSION as VERSION, identifyLoggingHelpers, LOGGING_VERSIONS, loggingDetails, RETAINED_LOGGING_VERSION } from './release-logging-versions.mjs'

// This allowlist lives in publisher-controlled source, outside the retained seal.
// Updating the logging fix requires an explicit reviewed version/hash change.
const HASHES = LOGGING_VERSIONS[VERSION].hashes
const VERSIONED_SELECTIONS = [VERSION, RETAINED_LOGGING_VERSION, 'managed-v2-windows-sharing']
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const missing = error => error.code === 'ENOENT'
const moduleRoot = path.dirname(fileURLToPath(import.meta.url))
async function directory(file, create = false) {
  let stat
  try { stat = await lstat(file) } catch (error) {
    if (!missing(error)) throw error
    if (create) { await mkdir(file); stat = await lstat(file) }
    else return false
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('logging_directory_link_rejected')
  return true
}
async function durable(file, bytes) {
  const handle = await open(file, 'wx')
  try { await handle.writeFile(bytes); await handle.sync() } finally { await handle.close() }
}
function json(bytes, code) {
  try { return JSON.parse(bytes.toString('utf8')) } catch { throw new Error(code) }
}
async function context(releaseDir) {
  if ((await lstat(releaseDir)).isSymbolicLink()) throw new Error('logging_release_link_rejected')
  const release = await realpath(releaseDir)
  const base = await readFile(await safeFile(release, '.runtime/manifest.json'))
  return { release, baseHash: digest(base), store: path.join(release, '.runtime-logging') }
}
async function target(projectRoot, releaseDir) {
  const root = await realpath(projectRoot)
  const releases = await realpath(path.join(root, 'releases'))
  if (path.dirname(await realpath(releaseDir)) !== releases) throw new Error('logging_release_outside_releases')
  const c = await context(releaseDir)
  await verifyReleaseRuntime(c.release)
  return c
}
async function activeBytes(c) {
  if (!await directory(c.store)) return null
  try { return await readFile(await safeFile(c.store, 'active.json')) }
  catch (error) { if (missing(error)) return null; throw error }
}
async function bundle(c, version = VERSION) {
  if (!VERSIONED_SELECTIONS.includes(version)) throw new Error('logging_version_unknown')
  const hashes = LOGGING_VERSIONS[version].hashes
  const versions = path.join(c.store, 'versions')
  await directory(versions)
  const location = path.join(versions, version)
  if (!await directory(location)) throw new Error('logging_bundle_missing')
  const bytes = await readFile(await safeFile(location, 'manifest.json'))
  const manifest = json(bytes, 'logging_bundle_manifest_invalid')
  if (manifest.schemaVersion !== 1 || manifest.version !== version ||
      manifest.baseManifestSha256 !== c.baseHash || !Array.isArray(manifest.files) ||
      manifest.files.length !== Object.keys(hashes).length) throw new Error('logging_bundle_manifest_invalid')
  for (const [name, hash] of Object.entries(hashes)) {
    const matches = manifest.files.filter(file => file.name === name)
    const contents = await readFile(await safeFile(location, name))
    if (matches.length !== 1 || matches[0].sha256 !== hash || matches[0].bytes !== contents.length ||
        digest(contents) !== hash) throw new Error('logging_bundle_hash_mismatch')
  }
  return { sink: path.join(location, 'log-sink.mjs'), version, bundleSha256: digest(bytes), ...loggingDetails(version) }
}
async function sealed(c) {
  const runtime = await verifyReleaseRuntime(c.release)
  // Dependency-only seals predate the helper manifest. A new process may use
  // the repository helper only after its current bytes pass the fixed v4
  // registry; an unlisted or damaged helper is rejected by runtime verify.
  const logging = runtime.logging ?? await identifyLoggingHelpers(moduleRoot)
  return { ...logging, version: 'sealed' }
}
export async function selectReleaseLogging(releaseDir) {
  const c = await context(releaseDir)
  const bytes = await activeBytes(c)
  if (!bytes) return sealed(c)
  const selection = json(bytes, 'logging_selection_invalid')
  if (selection.schemaVersion !== 1 || !['sealed', ...VERSIONED_SELECTIONS].includes(selection.version)) {
    throw new Error('logging_selection_invalid')
  }
  if (selection.baseManifestSha256 !== c.baseHash) throw new Error('logging_base_manifest_changed')
  if (selection.version === 'sealed') return sealed(c)
  const selected = await bundle(c, selection.version)
  if (selection.bundleSha256 !== selected.bundleSha256) throw new Error('logging_selection_hash_mismatch')
  return selected
}
async function select(c, selection) {
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, baseManifestSha256: c.baseHash, ...selection }) + '\n')
  const previous = await activeBytes(c)
  if (previous?.equals(bytes)) return
  if (previous) {
    const history = path.join(c.store, 'history')
    await directory(history, true)
    await durable(path.join(history, `${Date.now()}-${randomUUID()}.json`), previous)
  }
  const temporary = path.join(c.store, `active-${randomUUID()}.tmp`)
  try {
    await durable(temporary, bytes)
    // The old or new complete pointer is visible. The immutable seal is untouched.
    await rename(temporary, path.join(c.store, 'active.json'))
  } finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error }) }
}
async function update(projectRoot, releaseDir, run) {
  const c = await target(projectRoot, releaseDir)
  await directory(c.store, true)
  const lockPath = path.join(c.store, '.update.lock')
  let lock
  try { lock = await open(lockPath, 'wx') } catch (error) {
    if (error.code === 'EEXIST') throw new Error('logging_update_busy')
    throw error
  }
  try { return await run(c) }
  finally { await lock.close(); await unlink(lockPath) }
}
export async function installReleaseLogging({ projectRoot, releaseDir, sourceDirectory = moduleRoot }) {
  return update(projectRoot, releaseDir, async c => {
    // Read only the two reviewed helper files. No env values or dependencies.
    const contents = []
    for (const [name, hash] of Object.entries(HASHES)) {
      // Git may check text out with CRLF; only normalize line endings before
      // comparing with the reviewed, canonical LF bytes.
      const bytes = canonicalLoggingBytes(await readFile(await safeFile(sourceDirectory, name)))
      if (digest(bytes) !== hash) throw new Error(`logging_source_hash_mismatch:${name}`)
      contents.push({ name, bytes, hash })
    }
    const versions = path.join(c.store, 'versions')
    await directory(versions, true)
    const destination = path.join(versions, VERSION)
    if (!await directory(destination)) {
      const staging = await mkdtemp(path.join(c.store, '.staging-'))
      if (path.dirname(staging) !== c.store || !path.basename(staging).startsWith('.staging-')) throw new Error('logging_cleanup_path_invalid')
      try {
        for (const file of contents) await durable(path.join(staging, file.name), file.bytes)
        await durable(path.join(staging, 'manifest.json'), JSON.stringify({
          schemaVersion: 1, version: VERSION, baseManifestSha256: c.baseHash,
          files: contents.map(file => ({ name: file.name, bytes: file.bytes.length, sha256: file.hash })),
        }) + '\n')
        await rename(staging, destination)
      } finally {
        await rm(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      }
    }
    const selected = await bundle(c)
    await select(c, { version: selected.version, bundleSha256: selected.bundleSha256 })
    return selectReleaseLogging(c.release)
  })
}
export async function useSealedReleaseLogging({ projectRoot, releaseDir }) {
  return update(projectRoot, releaseDir, async c => {
    await select(c, { version: 'sealed' })
    return selectReleaseLogging(c.release)
  })
}
async function main() {
  const args = process.argv.slice(2)
  const action = args.shift()
  if (action === '--repository') {
    if (args.length) throw new Error('logging_arguments_invalid')
    console.log(JSON.stringify({ ok: true, ...await identifyLoggingHelpers(moduleRoot) }))
    return
  }
  if (!['--install', '--select', '--use-sealed'].includes(action)) throw new Error('logging_action_invalid')
  const values = {}
  for (let i = 0; i < args.length; i += 2) {
    if (!['--project-root', '--release-dir'].includes(args[i]) || !args[i + 1]) throw new Error('logging_arguments_invalid')
    values[args[i]] = args[i + 1]
  }
  if (!values['--release-dir'] || (action !== '--select' && !values['--project-root'])) throw new Error('logging_arguments_missing')
  const options = { projectRoot: values['--project-root'], releaseDir: values['--release-dir'] }
  const result = action === '--select' ? await selectReleaseLogging(options.releaseDir) :
    action === '--install' ? await installReleaseLogging(options) : await useSealedReleaseLogging(options)
  console.log(JSON.stringify({ ok: true, ...result }))
}
if (process.argv[1] && await realpath(process.argv[1]) === await realpath(fileURLToPath(import.meta.url))) {
  await main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
