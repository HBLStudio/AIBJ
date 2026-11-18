/* global Buffer, process, queueMicrotask */
import path from 'node:path'
import { appendManagedLog } from './log-archive.mjs'

// Loaded before the real API/Worker entry using --import. The business process
// retains its PID, signal handling and release-owned drain/stop protocol.
const directory = process.env.AIBJ_MANAGED_LOG_DIR
if (directory) {
  const fallbackDirectory = process.env.AIBJ_MANAGED_LOG_FALLBACK_DIR
  const originals = new Map([process.stdout, process.stderr].map(stream => [stream, stream.write.bind(stream)]))
  let degraded = false
  let fallbackFailed = false
  let diagnosisWritten = false
  let unboundedDiagnosisWritten = false
  for (const [stream, key] of [[process.stdout, 'AIBJ_MANAGED_LOG_OUT'], [process.stderr, 'AIBJ_MANAGED_LOG_ERR']]) {
    const name = process.env[key]
    if (!name || path.basename(name) !== name) throw new Error('managed_log_configuration_invalid')
    const original = originals.get(stream)
    stream.write = function (...args) {
      let [chunk, encoding, callback] = args
      if (typeof encoding === 'function') { callback = encoding; encoding = undefined }
      const bytes = Buffer.isBuffer(chunk) || chunk instanceof Uint8Array ? Buffer.from(chunk) : Buffer.from(chunk, encoding)
      const writeOriginal = () => original(...args)
      const writeFallback = failure => {
        if (!fallbackDirectory || fallbackFailed) return false
        const writtenBytes = Number.isSafeInteger(failure?.writtenBytes) && failure.writtenBytes >= 0
          ? Math.min(failure.writtenBytes, bytes.length)
          : 0
        try {
          const remaining = bytes.subarray(writtenBytes)
          if (remaining.length) appendManagedLog(fallbackDirectory, name, remaining)
          return true
        } catch {
          fallbackFailed = true
          return false
        }
      }
      const reportDegraded = () => {
        if (diagnosisWritten) return
        diagnosisWritten = true
        const message = fallbackDirectory
          ? 'managed_logging_degraded: maintenance required; using bounded fallback store\n'
          : 'managed_logging_degraded: maintenance required; original stdout/stderr fallback is unbounded\n'
        try { originals.get(process.stderr)(message) } catch { /* diagnostic is best effort */ }
      }
      const reportUnbounded = () => {
        if (!fallbackDirectory || !fallbackFailed || unboundedDiagnosisWritten) return
        unboundedDiagnosisWritten = true
        try { originals.get(process.stderr)('managed_logging_unbounded: bounded fallback store is unavailable\n') } catch { /* diagnostic is best effort */ }
      }
      if (degraded) {
        if (writeFallback(null)) {
          if (callback) queueMicrotask(() => callback())
          return true
        }
        reportUnbounded()
        return writeOriginal()
      }
      try {
        appendManagedLog(directory, name, bytes)
      } catch (error) {
        degraded = true
        reportDegraded()
        if (writeFallback(error)) {
          if (callback) queueMicrotask(() => callback())
          return true
        }
        reportUnbounded()
        return writeOriginal()
      }
      if (callback) queueMicrotask(() => callback())
      return true
    }
  }
}
