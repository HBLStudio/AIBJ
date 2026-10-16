/* global process, console */

import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const DEFAULT_MAX_ENTRY_BYTES = 380 * 1024

export function findWebEntryAsset(html) {
  const match = html.match(/<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*>/i)
  if (!match?.[1]) throw new Error('web_entry_asset_not_found')
  return decodeURIComponent(match[1])
}

export function parseMaxEntryBytes(value = process.env.WEB_ENTRY_MAX_KB) {
  if (value === undefined || value.trim() === '') return DEFAULT_MAX_ENTRY_BYTES
  const kilobytes = Number(value)
  if (!Number.isFinite(kilobytes) || kilobytes <= 0) throw new Error('WEB_ENTRY_MAX_KB must be a positive number')
  return Math.floor(kilobytes * 1024)
}

export async function checkWebBundle({ distDir = path.resolve('web', 'dist'), maxBytes = parseMaxEntryBytes() } = {}) {
  const html = await readFile(path.join(distDir, 'index.html'), 'utf8')
  const assetUrl = findWebEntryAsset(html)
  const assetPath = path.resolve(distDir, assetUrl.replace(/^\/+/, ''))
  const normalizedDistDir = path.resolve(distDir) + path.sep
  if (!assetPath.startsWith(normalizedDistDir)) throw new Error('web_entry_asset_outside_dist')
  const bytes = (await stat(assetPath)).size
  const kilobytes = (bytes / 1024).toFixed(2)
  const limitKilobytes = (maxBytes / 1024).toFixed(2)
  console.info(`Web entry bundle: ${kilobytes} KiB / ${limitKilobytes} KiB`)
  if (bytes > maxBytes) throw new Error(`web_entry_bundle_too_large: ${kilobytes} KiB > ${limitKilobytes} KiB`)
  return { assetPath, bytes, maxBytes }
}

async function main() {
  await checkWebBundle()
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
