import fs from 'node:fs'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

// Test-only scheduling of real fs operations and real kill(pid, 0) probes.
// No fake ESRCH, mocked lock bytes, production directory, or forced termination.
const [directory, role, moduleUrl, predecessor] = process.argv.slice(2)
const relative = path.relative(os.tmpdir(), directory)
if (relative.includes(path.sep) || !relative.startsWith('aibj-log-lock-race-')) throw new Error('unsafe_race_fixture')
const originalRead = fs.readFileSync
const originalAppend = fs.appendFileSync
const originalKill = process.kill.bind(process)
const lock = path.join(directory, '.rotation-lock')
let captured = false
function marker(name, value = {}) {
  const target = path.join(directory, `${role}-${name}.json`)
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
  fs.writeFileSync(temporary, JSON.stringify({ role, pid: process.pid, ...value }))
  fs.renameSync(temporary, target)
}
function wait(name) {
  const deadline = Date.now() + 20_000
  while (!fs.existsSync(path.join(directory, name))) {
    if (Date.now() > deadline) throw new Error(`fixture_wait_timeout:${name}`)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
  }
}
fs.readFileSync = function (file, ...args) {
  const bytes = originalRead(file, ...args)
  if (role === 'reader' && captured && file === lock) marker('observed-owner', { owner: Number(bytes.toString()) })
  return bytes
}
process.kill = function (pid, signal) {
  if (role === 'reader' && !captured && pid === Number(predecessor) && signal === 0) {
    captured = true
    marker('captured-owner', { owner: pid })
    wait('release-reader-probe')
  }
  // The predecessor has really exited before this probe resumes.
  try { return originalKill(pid, signal) } catch (error) {
    marker('probe-error', { code: error.code, owner: pid })
    throw error
  }
}
fs.appendFileSync = function (file, ...args) {
  if (file === path.join(directory, 'api.out.log')) {
    marker('entered', { lockOwner: Number(originalRead(lock, 'utf8')) })
    wait(`release-${role}-body`)
  }
  return originalAppend(file, ...args)
}
syncBuiltinESMExports()
try {
  const { appendManagedLog } = await import(moduleUrl)
  appendManagedLog(directory, 'api.out.log', Buffer.from(`${role}\n`), {
    maxFileBytes: 128, maxLiveBytes: 256, maxArchiveBytes: 65536,
  })
  marker('result', { ok: true })
} catch (error) {
  marker('result', { ok: false, code: error.code, message: error.message })
  process.exitCode = 1
}
