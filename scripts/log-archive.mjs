/* global Buffer, process */
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

export const DEFAULT_LOG_POLICY = { maxFileBytes: 16 * 1024 * 1024, maxLiveBytes: 256 * 1024 * 1024, maxArchiveBytes: 512 * 1024 * 1024, archiveRetentionDays: 30 }
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
let sequence = 0
const lastPruned = new Map()
// Windows can report delete-pending lock handles as EPERM/EACCES rather than
// EEXIST/ENOENT. Retrying is bounded; a real ACL denial still fails closed.
const sharingRace = error => process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)
export class ManagedLogAppendError extends Error {
  constructor(message, writtenBytes, options) {
    super(message, options)
    this.name = 'ManagedLogAppendError'
    this.writtenBytes = writtenBytes
  }
}

function safeDirectory(directory) {
  mkdirSync(directory, { recursive: true })
  if (lstatSync(directory).isSymbolicLink()) throw new Error('log_directory_link_rejected')
}

function files(directory, suffix) {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { withFileTypes: true }).filter(item => item.isFile() && item.name.endsWith(suffix))
    .map(item => ({ name: item.name, path: path.join(directory, item.name), ...statSync(path.join(directory, item.name)) }))
    .sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name))
}

function locked(directory, run) {
  safeDirectory(directory)
  const lock = path.join(directory, '.rotation-lock')
  const deadline = Date.now() + 10_000
  while (true) {
    try {
      const fd = openSync(lock, 'wx')
      try { writeFileSync(fd, String(process.pid)) } finally { closeSync(fd) }
      break
    } catch (error) {
      if (error.code !== 'EEXIST' && !sharingRace(error)) throw error
      // Probes are diagnostic only. An observed dead/empty owner can already
      // have been replaced by a live owner at this same path. Never unlink a
      // competing lock online, including after ESRCH or a publication delay.
      // A residual lock requires stopped-writer maintenance; callers fail bounded.
      try {
        const owner = Number(readFileSync(lock, 'utf8'))
        if (Number.isInteger(owner) && owner > 0) {
          try { process.kill(owner, 0) } catch (probe) {
            if (probe.code !== 'ESRCH' && probe.code !== 'EPERM') throw probe
          }
        }
      } catch (probe) { if (probe.code !== 'ENOENT' && !sharingRace(probe)) throw probe }
      if (Date.now() >= deadline) throw new Error('log_rotation_lock_timeout')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
  try { return run() } finally { unlinkSync(lock) }
}

function durableFile(file, contents) {
  const fd = openSync(file, 'wx')
  try { writeFileSync(fd, contents); fsyncSync(fd) } finally { closeSync(fd) }
}

export function archiveClosedLog(file, { encode = gzipSync } = {}) {
  if (lstatSync(file).isSymbolicLink() || !lstatSync(file).isFile()) throw new Error('log_file_link_rejected')
  const before = statSync(file)
  const original = readFileSync(file)
  const directory = path.join(path.dirname(file), 'archive')
  safeDirectory(directory)
  const id = `${Date.now()}-${String(sequence++).padStart(8, '0')}-${process.pid}-${randomUUID()}`
  const archive = path.join(directory, `${id}.gz`)
  const temporary = `${archive}.tmp`
  const manifest = `${archive}.json`
  try {
    durableFile(temporary, encode(original))
    let restored
    try { restored = gunzipSync(readFileSync(temporary)) } catch { throw new Error('archive_verification_failed') }
    if (!original.equals(restored)) throw new Error('archive_verification_failed')
    const after = statSync(file)
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || digest(readFileSync(file)) !== digest(original)) {
      throw new Error('archive_source_changed')
    }
    renameSync(temporary, archive)
    durableFile(manifest, JSON.stringify({ schemaVersion: 1, source: path.basename(file), bytes: original.length, sha256: digest(original), archivedAt: new Date().toISOString() }) + '\n')
    // Raw content is removed only after the on-disk archive was decoded and
    // checked, and its manifest was flushed. On any failure keep the original.
    unlinkSync(file)
    return { archive, manifest }
  } finally { if (existsSync(temporary)) unlinkSync(temporary) }
}

function pruneArchives(directory, policy) {
  const archiveDir = path.join(directory, 'archive')
  const archives = files(archiveDir, '.gz')
  let total = files(archiveDir, '.gz').reduce((sum, file) => sum + file.size, 0) +
    files(archiveDir, '.json').reduce((sum, file) => sum + file.size, 0)
  const cutoff = Date.now() - policy.archiveRetentionDays * 86_400_000
  for (const file of archives) {
    if (file.mtimeMs >= cutoff && total <= policy.maxArchiveBytes) continue
    const manifestPath = `${file.path}.json`
    // Never discard an unverified orphan or a damaged archive as "retention".
    const metadata = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const original = gunzipSync(readFileSync(file.path))
    if (original.length !== metadata.bytes || digest(original) !== metadata.sha256) throw new Error('archive_retention_verification_failed')
    const metadataBytes = statSync(manifestPath).size
    unlinkSync(file.path)
    unlinkSync(manifestPath)
    total -= file.size + metadataBytes
  }
}

export function appendManagedLog(directory, name, bytes, options = {}) {
  if (!/^[a-zA-Z0-9._-]+\.log$/.test(name) || name.includes('..')) throw new Error('log_name_invalid')
  const policy = { ...DEFAULT_LOG_POLICY, ...options }
  if (![policy.maxFileBytes, policy.maxLiveBytes, policy.maxArchiveBytes].every(value => Number.isSafeInteger(value) && value > 0) ||
      policy.maxFileBytes > policy.maxLiveBytes) throw new Error('log_policy_invalid')
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  let committed = 0
  try {
    return locked(directory, () => {
      const file = path.join(directory, name)
      if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error('log_file_link_rejected')
      for (let offset = 0; offset < input.length;) {
        const size = existsSync(file) ? statSync(file).size : 0
        // Keep normal writes intact; only a write larger than a whole segment
        // needs byte splitting. Multibyte content is preserved byte for byte.
        let rotated = false
        if (size && size + Math.min(input.length - offset, policy.maxFileBytes) > policy.maxFileBytes) {
          archiveClosedLog(file)
          rotated = true
        }
        const current = existsSync(file) ? statSync(file).size : 0
        const end = Math.min(input.length, offset + policy.maxFileBytes - current)
        try {
          appendFileSync(file, input.subarray(offset, end))
        } catch (error) {
          let partial = 0
          try { partial = Math.max(0, statSync(file).size - current) } catch { }
          const progress = offset + Math.min(partial, end - offset)
          throw new ManagedLogAppendError(error.message, progress, { cause: error })
        }
        committed = offset = end
        let live = files(directory, '.log')
        let total = live.reduce((sum, item) => sum + item.size, 0)
        while (total > policy.maxLiveBytes) {
          const oldest = live.shift()
          archiveClosedLog(oldest.path)
          rotated = true
          total -= oldest.size
        }
        // Retention changes when an archive is added or during an age sweep;
        // avoid listing every historical archive for each ordinary log line.
        if (rotated || Date.now() - (lastPruned.get(directory) ?? 0) >= 30_000) {
          pruneArchives(directory, policy)
          lastPruned.set(directory, Date.now())
        }
      }
    })
  } catch (error) {
    if (error instanceof ManagedLogAppendError) throw error
    throw new ManagedLogAppendError(error.message, committed, { cause: error })
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const file = args.includes('--archive-file') ? args[args.indexOf('--archive-file') + 1] : ''
  const prune = args.includes('--prune-directory') ? args[args.indexOf('--prune-directory') + 1] : ''
  try {
    if (!file && !prune) throw new Error('usage: --archive-file <closed-log> | --prune-directory <managed-log-directory>')
    const directory = prune ? path.resolve(prune) : path.dirname(path.resolve(file))
    locked(directory, () => { if (file) archiveClosedLog(file); pruneArchives(directory, DEFAULT_LOG_POLICY) })
    process.stdout.write(file ? 'Archived and verified closed log\n' : 'Managed archive retention verified\n')
  } catch (error) { process.stderr.write(`${error.code ?? 'log_archive_failed'}\n`); process.exitCode = 1 }
}
