/* global process */

import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BACKUP_MANIFEST_VERSION = 1

async function walkFiles(root, current = root) {
  const entries = await readdir(current, { withFileTypes: true })
  const files = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(current, entry.name)
    if (entry.isDirectory()) files.push(...await walkFiles(root, absolute))
    else if (entry.isFile()) files.push(absolute)
  }
  return files
}

async function fileDigest(filePath) {
  const contents = await readFile(filePath)
  return { bytes: contents.byteLength, sha256: createHash('sha256').update(contents).digest('hex') }
}

export async function createBusinessDataManifest(dataDir) {
  const root = path.resolve(dataDir)
  const files = []
  for (const absolute of await walkFiles(root)) {
    const digest = await fileDigest(absolute)
    files.push({ path: path.relative(root, absolute).split(path.sep).join('/'), ...digest })
  }
  return {
    manifestVersion: BACKUP_MANIFEST_VERSION,
    kind: 'aibj.business-data',
    createdAt: new Date().toISOString(),
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    files,
  }
}

export async function compareBusinessDataManifest(dataDir, manifest) {
  if (!manifest || manifest.manifestVersion !== BACKUP_MANIFEST_VERSION || manifest.kind !== 'aibj.business-data') {
    throw new Error('backup_manifest_version_invalid')
  }
  const actual = await createBusinessDataManifest(dataDir)
  const expectedByPath = new Map(manifest.files.map((file) => [file.path, file]))
  const actualByPath = new Map(actual.files.map((file) => [file.path, file]))
  const missing = [...expectedByPath.keys()].filter((filePath) => !actualByPath.has(filePath))
  const unexpected = [...actualByPath.keys()].filter((filePath) => !expectedByPath.has(filePath))
  const changed = [...expectedByPath.keys()].filter((filePath) => {
    const expected = expectedByPath.get(filePath)
    const current = actualByPath.get(filePath)
    return current && (expected.bytes !== current.bytes || expected.sha256 !== current.sha256)
  })
  return { ok: missing.length === 0 && unexpected.length === 0 && changed.length === 0, missing, unexpected, changed, actual }
}

function argumentValue(args, name) {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

async function main() {
  const args = process.argv.slice(2)
  const dataDir = argumentValue(args, '--data-dir')
  const manifestPath = argumentValue(args, '--manifest')
  if (!dataDir || !manifestPath) throw new Error('usage: backup-scope --data-dir <dir> --manifest <file> [--verify]')
  if (args.includes('--verify')) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const result = await compareBusinessDataManifest(dataDir, manifest)
    process.stdout.write(`${JSON.stringify({ ok: result.ok, missing: result.missing, unexpected: result.unexpected, changed: result.changed })}\n`)
    if (!result.ok) process.exitCode = 1
    return
  }
  const manifest = await createBusinessDataManifest(dataDir)
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  const metadata = await stat(dataDir)
  process.stdout.write(`${JSON.stringify({ ok: true, manifest: manifestPath, dataDir: dataDir, directoryModifiedAt: metadata.mtime.toISOString(), fileCount: manifest.fileCount, totalBytes: manifest.totalBytes })}\n`)
}

async function isMainModule() {
  if (!process.argv[1]) return false
  try {
    const [entryPath, modulePath] = await Promise.all([realpath(path.resolve(process.argv[1])), realpath(fileURLToPath(import.meta.url))])
    return entryPath === modulePath
  } catch {
    return false
  }
}

if (await isMainModule()) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })}\n`)
    process.exitCode = 1
  })
}
