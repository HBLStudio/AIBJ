import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const WEB_COMPATIBILITY_DAYS = 7
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export function resourcePath(root, relative) {
  if (typeof relative !== 'string' || relative.includes('\\') || relative.startsWith('/') ||
      relative.split('/').some(part => !part || part === '..' || part === '.')) throw new Error('resource_path_invalid')
  const full = path.resolve(root, relative)
  if (!full.startsWith(path.resolve(root) + path.sep)) throw new Error('resource_path_invalid')
  return full
}

function checkFile(root, file) {
  const full = resourcePath(root, file.path)
  if (lstatSync(full).isSymbolicLink() || !realpathSync(full).startsWith(realpathSync(root) + path.sep)) throw new Error('resource_link_rejected')
  if (hash(readFileSync(full)) !== file.sha256) throw new Error(`resource_changed:${file.path}`)
  return full
}

function inventory(root, current = root) {
  const files = []
  for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(current, entry.name)
    if (entry.isSymbolicLink()) throw new Error('resource_link_rejected')
    if (entry.isDirectory()) files.push(...inventory(root, full))
    else if (entry.isFile()) files.push({ path: path.relative(root, full).split(path.sep).join('/'), sha256: hash(readFileSync(full)) })
    else throw new Error('resource_type_invalid')
  }
  return files
}

function validateBuild(build) {
  if (!build || typeof build.id !== 'string' || !Array.isArray(build.files) || !Number.isFinite(Date.parse(build.createdAt))) {
    throw new Error('resource_manifest_invalid')
  }
  for (const file of build.files) {
    resourcePath('.', file.path)
    if (!/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error('resource_manifest_invalid')
  }
}

// The complete build output is a conservative reference closure: include lazy
// imports, Vite preload arrays, CSS URLs and public files without guessing from
// minified JS text. Inventories distinguish each build from inherited resources.
export function planWebResources({ webDir, previousWebDir, now = Date.now(), compatibilityDays = WEB_COMPATIBILITY_DAYS }) {
  if (!Number.isFinite(now) || !Number.isInteger(compatibilityDays) || compatibilityDays < 1 || compatibilityDays > 30) {
    throw new Error('resource_compatibility_window_invalid')
  }
  const files = inventory(webDir)
  const current = { id: hash(JSON.stringify(files)), createdAt: new Date(now).toISOString(), files }
  let history = []
  if (previousWebDir) {
    const priorPath = path.join(path.dirname(previousWebDir), 'web-resources.json')
    if (existsSync(priorPath)) {
      if (lstatSync(priorPath).size > 32 * 1024 * 1024) throw new Error('resource_manifest_too_large')
      const previous = JSON.parse(readFileSync(priorPath, 'utf8'))
      if (previous.schemaVersion !== 1 || !Array.isArray(previous.history)) throw new Error('resource_manifest_invalid')
      validateBuild(previous.current)
      history = [...previous.history]
      if (previous.current.id !== current.id) {
        history.push({ ...previous.current, expiresAt: new Date(now + compatibilityDays * 86_400_000).toISOString() })
      }
    } else {
      // First upgraded publish: preserve the entire legacy inventory once.
      // Its fixed deadline survives every later publish; never reset it.
      const legacy = inventory(previousWebDir)
      history = [{ id: hash(JSON.stringify(legacy)), createdAt: new Date(now).toISOString(), legacy: true,
        expiresAt: new Date(now + compatibilityDays * 86_400_000).toISOString(), files: legacy }]
    }
  }
  const retained = new Map()
  for (const build of history) {
    validateBuild(build)
    if (!Number.isFinite(Date.parse(build.expiresAt))) throw new Error('resource_manifest_invalid')
    if (Date.parse(build.expiresAt) > now && build.id !== current.id) retained.set(build.id, build)
  }
  const required = new Map()
  const currentByPath = new Map(current.files.map(file => [file.path, file]))
  for (const build of retained.values()) {
    for (const file of build.files) {
      if (file.path === 'index.html') continue
      const newer = currentByPath.get(file.path)
      // The candidate already carries the exact historical bytes at this path.
      // It can satisfy the compatibility URL directly without requiring the
      // previous release to retain another copy of that resource.
      if (newer && newer.sha256 === file.sha256) continue
      if (newer && newer.sha256 !== file.sha256) {
        if (/\.(?:js|mjs|css)$/.test(file.path)) throw new Error(`resource_immutable_name_collision:${file.path}`)
        continue // Fixed-name public downloads intentionally serve the new version.
      }
      checkFile(previousWebDir, file)
      required.set(file.path, file)
    }
  }
  return { schemaVersion: 1, compatibilityDays, current, history: [...retained.values()], required: [...required.values()] }
}

export function writeWebResources(stagingDir, plan) {
  const manifest = { ...plan }
  delete manifest.required
  writeFileSync(path.join(stagingDir, 'web-resources.json'), JSON.stringify(manifest) + '\n', 'utf8')
}
