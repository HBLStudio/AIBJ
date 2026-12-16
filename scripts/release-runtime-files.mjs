import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

export async function mapRuntimeFiles(items, action) {
  const results = new Array(items.length)
  let next = 0
  let failure
  async function run() {
    while (next < items.length && !failure) {
      const index = next++
      try {
        results[index] = await action(items[index])
      } catch (error) {
        failure ??= { error }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, 6) }, run))
  if (failure) throw failure.error
  return results
}

export function within(root, relative) {
  if (typeof relative !== 'string' || relative.includes('\\') || path.isAbsolute(relative)) throw new Error('runtime_path_invalid')
  const result = path.resolve(root, relative)
  if (!result.startsWith(path.resolve(root) + path.sep)) throw new Error('runtime_path_outside_snapshot')
  return result
}

export async function digest(file) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}

export async function safeFile(root, relative) {
  const file = within(root, relative)
  const resolvedRoot = await realpath(root)
  const resolved = await realpath(file)
  if (!resolved.startsWith(resolvedRoot + path.sep) || (await lstat(file)).isSymbolicLink()) throw new Error('runtime_file_link_rejected')
  return file
}

export async function copyTree(source, target, files, prefix, skipDependencies = false) {
  const pending = []
  await collectTree(source, target, pending, prefix, skipDependencies)
  const copied = await mapRuntimeFiles(pending, async ({ from, to, relative }) =>
    copyVerified(from, to, relative))
  for (const item of copied) files.push(item)
}

async function collectTree(source, target, pending, prefix, skipDependencies) {
  if ((await lstat(source)).isSymbolicLink()) throw new Error('runtime_input_link_rejected')
  await mkdir(target, { recursive: true })
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (skipDependencies && entry.name === 'node_modules') continue
    const from = path.join(source, entry.name)
    const to = path.join(target, entry.name)
    const relative = `${prefix}/${entry.name}`
    if (entry.isSymbolicLink()) throw new Error('runtime_input_link_rejected')
    if (entry.isDirectory()) await collectTree(from, to, pending, relative, skipDependencies)
    else if (entry.isFile()) pending.push({ from, to, relative })
    else throw new Error('runtime_input_type_invalid')
  }
}

export async function copyChecked(source, target, files, relative) {
  await mkdir(path.dirname(target), { recursive: true })
  files.push(await copyVerified(source, target, relative))
}

async function copyVerified(source, target, relative) {
  const before = await stat(source)
  const sourceHash = await digest(source)
  await copyFile(source, target)
  const after = await stat(source)
  const hash = await digest(target)
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || hash !== sourceHash || await digest(source) !== sourceHash) {
    throw new Error('runtime_source_changed_during_copy')
  }
  return { path: relative, bytes: after.size, sha256: hash }
}
