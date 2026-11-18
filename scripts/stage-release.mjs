import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, realpathSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import console from 'node:console'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { planWebResources, resourcePath, writeWebResources } from './release-web-resources.mjs'

const linkFallbackErrors = new Set(['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS', 'EMLINK'])

function overlaps(left, right) {
  const relative = path.relative(left, right)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))
}

function walkFiles(source, destination, copy) {
  mkdirSync(destination, { recursive: true })
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name)
    const to = path.join(destination, entry.name)
    if (entry.isSymbolicLink()) throw new Error(`Release inputs cannot contain symbolic links: ${from}`)
    if (entry.isDirectory()) walkFiles(from, to, copy)
    else if (entry.isFile()) copy(from, to)
    else throw new Error(`Unsupported release input: ${from}`)
  }
}

export function stageRelease({ backendDir, webDir, previousWebDir, stagingDir, linkFile = linkSync, now, compatibilityDays }) {
  let ancestor = path.resolve(stagingDir)
  const suffix = []
  while (!existsSync(ancestor)) { suffix.unshift(path.basename(ancestor)); ancestor = path.dirname(ancestor) }
  const target = path.join(realpathSync(ancestor), ...suffix)
  for (const input of [backendDir, webDir, previousWebDir].filter(Boolean)) {
    const source = realpathSync(input)
    if (overlaps(source, target) || overlaps(target, source)) throw new Error('Release inputs and staging directory must not overlap')
  }
  if (existsSync(target) && readdirSync(target).length) throw new Error('Release staging directory must be empty')
  const resources = planWebResources({ webDir, previousWebDir, now, compatibilityDays })
  mkdirSync(target, { recursive: true })
  const result = { backendFiles: 0, currentWebFiles: 0, hardlinked: 0, copiedHistorical: 0 }
  walkFiles(backendDir, path.join(target, 'dist'), (from, to) => {
    copyFileSync(from, to)
    result.backendFiles++
  })
  const stagedWeb = path.join(target, 'web')
  if (previousWebDir) {
    for (const file of resources.required) {
      const from = resourcePath(previousWebDir, file.path)
      const to = resourcePath(stagedWeb, file.path)
      mkdirSync(path.dirname(to), { recursive: true })
      try {
        linkFile(from, to)
        result.hardlinked++
      } catch (error) {
        if (!linkFallbackErrors.has(error.code)) throw error
        copyFileSync(from, to)
        result.copiedHistorical++
      }
    }
  }
  walkFiles(webDir, stagedWeb, (from, to) => {
    // Historical files share an inode with the older release. Unlink before
    // copying so index.html and any same-name file cannot mutate that release.
    if (existsSync(to)) unlinkSync(to)
    copyFileSync(from, to)
    result.currentWebFiles++
  })
  writeWebResources(target, resources)
  return result
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , backendDir, webDir, stagingDir, previousWebDir] = process.argv
  if (!backendDir || !webDir || !stagingDir) throw new Error('Usage: stage-release.mjs <dist> <web-dist> <empty-staging> [previous-web]')
  const startedAt = performance.now()
  const result = stageRelease({ backendDir, webDir, stagingDir, previousWebDir })
  console.info(`[publish] staging: ${JSON.stringify({ ...result, seconds: Number(((performance.now() - startedAt) / 1000).toFixed(2)) })}`)
}
