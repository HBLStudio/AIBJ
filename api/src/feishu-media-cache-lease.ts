import crypto from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

// Cooperative, host-local protocol: every participant must share the same PID
// namespace. Old versions ignore it; remote/shared-host directories are unsupported.
async function liveLeases(directory: string) {
  const live: string[] = []
  for (const name of await fs.readdir(directory)) {
    const owner = /^([1-9]\d*)\.[a-f0-9-]+\.(read|write)$/.exec(name)
    let dead = false
    if (owner) {
      try { process.kill(Number(owner[1]), 0) } catch (error) {
        dead = (error as NodeJS.ErrnoException).code === 'ESRCH'
      }
    }
    // Never expire a live operation by age; PID reuse/unknown ownership stays conservative.
    if (dead) await fs.rm(path.join(directory, name), { force: true })
    else live.push(name)
  }
  return live
}

export async function removeDeadEntryLeases(directory: string) {
  await liveLeases(directory).then(() => fs.rmdir(directory)).catch(() => undefined)
}

export function isLeaseStorageError(error: unknown) {
  return ['EACCES', 'EPERM', 'ENOSPC', 'EROFS'].includes((error as NodeJS.ErrnoException | null)?.code ?? '')
}

export function sameFileVersion(left: BigIntStats, right: BigIntStats) {
  return (['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'birthtimeNs'] as const).every(key => left[key] === right[key])
}

// No published marker is possible here: local activity is protected by the
// caller; cooperating peers can still mutate, so reject any observed change.
export async function readWithoutEntryLease<T>(directory: string, id: string, read: () => Promise<T>) {
  const readable = async () => {
    try {
      const owners = await fs.readdir(path.join(directory, `${id}.leases`))
      return owners.every(name => /^[1-9]\d*\.[a-f0-9-]+\.read$/.test(name))
    } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' }
  }
  try {
    if (!await readable()) return null
    const files = ['bin', 'json'].map(ext => path.join(directory, `${id}.${ext}`))
    const before = await Promise.all(files.map(file => fs.stat(file, { bigint: true })))
    const result = await read()
    const after = await Promise.all(files.map(file => fs.stat(file, { bigint: true })))
    if (!before.every((stat, index) => sameFileVersion(stat, after[index])) || !await readable()) return null
    return result
  } catch { return null }
}

// Null is an immediate cache bypass on contention or unknown locking failures.
// Read-only storage failures throw to let cache readers verify existing files.
// Shared reads can coexist; an exclusive writer/cleaner blocks cold disk peeks.
export async function entryLease(directory: string, id: string, mode: 'read' | 'write') {
  const leases = path.join(directory, `${id}.leases`)
  const marker = `${process.pid}.${crypto.randomUUID()}.${mode}`
  const release = async () => {
    await fs.rm(path.join(leases, marker), { force: true }).catch(() => undefined)
    await fs.rmdir(leases).catch(() => undefined) // Empty only: never remove another owner's marker.
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await fs.mkdir(leases, { recursive: true })
      try { await fs.writeFile(path.join(leases, marker), '', { flag: 'wx' }) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      const owners = await liveLeases(leases)
      // Publish before checking: either contender sees the other or both back off.
      if (owners.every(name => name === marker || (mode === 'read' && name.endsWith('.read')))) return release
    } catch (error) {
      await release()
      if (mode === 'read' && isLeaseStorageError(error)) throw error
      return null
    }
    await release()
    return null
  }
  return null
}
