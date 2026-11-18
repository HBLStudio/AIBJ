/* global Buffer, process */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { appendManagedLog } from './log-archive.mjs'

function readOptions(argv) {
  const separator = argv.indexOf('--')
  const optionArgs = separator === -1 ? argv : argv.slice(0, separator)
  const childArgs = separator === -1 ? [] : argv.slice(separator + 1)
  const values = new Map()
  for (let index = 0; index < optionArgs.length; index++) {
    const name = optionArgs[index]
    if (!name.startsWith('--') || index + 1 >= optionArgs.length || optionArgs[index + 1].startsWith('--')) {
      throw new Error('service_log_wrapper_arguments_invalid')
    }
    values.set(name, optionArgs[++index])
  }
  const command = values.get('--command')
  const directory = values.get('--log-dir')
  const fallbackDirectory = values.get('--fallback-dir') ??
    path.join(path.dirname(directory ?? '.'), `${path.basename(directory ?? 'service')}-fallback`)
  const output = values.get('--out')
  const error = values.get('--err')
  if (!command || !directory || !output || !error || !childArgs.length) {
    throw new Error('service_log_wrapper_arguments_missing')
  }
  for (const name of [output, error]) {
    if (path.basename(name) !== name || !/^[a-zA-Z0-9._-]+\.log$/.test(name)) {
      throw new Error('service_log_wrapper_log_name_invalid')
    }
  }
  const numeric = name => {
    const value = values.get(name)
    if (value === undefined) return undefined
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error('service_log_wrapper_policy_invalid')
    return parsed
  }
  const policy = {}
  for (const [name, property] of [
    ['--max-file-bytes', 'maxFileBytes'],
    ['--max-live-bytes', 'maxLiveBytes'],
    ['--max-archive-bytes', 'maxArchiveBytes'],
  ]) {
    const value = numeric(name)
    if (value !== undefined) policy[property] = value
  }
  return { command, childArgs, directory, fallbackDirectory, output, error, policy }
}

function fallbackWrite(stream, bytes) {
  try {
    stream.write(bytes)
  } catch {
    // The child is already being stopped or the wrapper's diagnostic handle
    // is unavailable. There is no second output channel to preserve here.
  }
}

async function main() {
  const { command, childArgs, directory, fallbackDirectory, output, error, policy } = readOptions(process.argv.slice(2))
  let degraded = false
  let diagnosisWritten = false
  let unboundedDiagnosisWritten = false
  const child = spawn(command, childArgs, {
    cwd: process.cwd(),
    env: process.env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let lastError = null
  const capture = (stream, name, bytes) => {
    try {
      if (!degraded) {
        appendManagedLog(directory, name, bytes, policy)
        return
      }
    } catch (error) {
      degraded = true
      lastError = error
    }
    if (!diagnosisWritten) {
      diagnosisWritten = true
      fallbackWrite(process.stderr, Buffer.from('managed_service_logging_degraded: primary store failed; using bounded fallback store\n'))
    }
    const writtenBytes = Number.isSafeInteger(lastError?.writtenBytes) && lastError.writtenBytes >= 0
      ? Math.min(lastError.writtenBytes, bytes.length)
      : 0
    const remaining = bytes.subarray(writtenBytes)
    try {
      if (remaining.length) appendManagedLog(fallbackDirectory, name, remaining, policy)
      return
    } catch {
      if (!unboundedDiagnosisWritten) {
        unboundedDiagnosisWritten = true
        fallbackWrite(process.stderr, Buffer.from('managed_service_logging_unbounded: bounded fallback store is unavailable\n'))
      }
      fallbackWrite(stream, bytes)
    } finally {
      lastError = null
    }
  }
  child.stdout.on('data', bytes => capture(process.stdout, output, Buffer.from(bytes)))
  child.stderr.on('data', bytes => capture(process.stderr, error, Buffer.from(bytes)))

  let stopping = false
  const forward = signal => {
    if (stopping) return
    stopping = true
    try { child.kill(signal) } catch { /* the child may have already exited */ }
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => forward(signal))

  await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => resolve({ code, signal }))
  }).then(({ code, signal }) => {
    if (signal) process.exitCode = 1
    else process.exitCode = code ?? 1
  })
}

try {
  await main()
} catch (error) {
  process.stderr.write(`${error?.message ?? 'service_log_wrapper_failed'}\n`)
  process.exitCode = 1
}
