import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'

// Test-only extraction from the exact installed WinSW 2.12 self-contained bundle.
// No executable or dependency is downloaded, patched or installed.
export const REVIEWED_WINSW_SHA256 = '05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da'

export function winSWComponentSkipReason(platform, binary) {
  if (platform !== 'win32') return 'requires Windows and the reviewed WinSW installation'
  if (!existsSync(binary)) return `reviewed WinSW is not installed at ${binary}; no download or replacement`
  return false
}

export async function extractWinSWLoggingAssemblies(binary, destination) {
  const bytes = await readFile(binary)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== REVIEWED_WINSW_SHA256) {
    throw new Error('winsw_probe_binary_not_reviewed')
  }
  const marker = bytes.indexOf(Uint8Array.from([
    0x8b, 0x12, 0x02, 0xb9, 0x6a, 0x61, 0x20, 0x38, 0x72, 0x7b, 0x93, 0x02, 0x14, 0xd7, 0xa0, 0x32,
    0x13, 0xf5, 0xb9, 0xe6, 0xef, 0xae, 0x33, 0x18, 0xee, 0x3b, 0x2d, 0xce, 0x24, 0xb3, 0x6a, 0xae,
  ]))
  if (marker < 8) throw new Error('winsw_probe_bundle_missing')
  let offset = Number(bytes.readBigInt64LE(marker - 8))
  const major = bytes.readUInt32LE(offset)
  const count = bytes.readUInt32LE(offset + 8)
  if (major !== 6 || count > 1000) throw new Error('winsw_probe_bundle_incompatible')
  offset += 12
  const text = () => {
    let length = 0, shift = 0, value
    do {
      value = bytes[offset++]
      length |= (value & 127) << shift
      shift += 7
      if (shift > 28) throw new Error('winsw_probe_bundle_invalid')
    } while (value & 128)
    const name = bytes.subarray(offset, offset + length).toString('utf8')
    offset += length
    return name
  }
  text()
  offset += 40 // deps/runtimeconfig locations and bundle flags
  const wanted = new Set(['log4net.dll', 'WinSW.Core.dll', 'WinSW.dll', 'System.Diagnostics.EventLog.dll'])
  const extracted = []
  for (let i = 0; i < count; i++) {
    const start = Number(bytes.readBigInt64LE(offset))
    const size = Number(bytes.readBigInt64LE(offset + 8))
    const compressed = Number(bytes.readBigInt64LE(offset + 16))
    offset += 25
    const name = text()
    if (!wanted.has(name)) continue
    if (!Number.isSafeInteger(start + size) || start < 0 || start + (compressed || size) > bytes.length) {
      throw new Error('winsw_probe_bundle_entry_invalid')
    }
    const raw = bytes.subarray(start, start + (compressed || size))
    const contents = compressed ? inflateRawSync(raw) : raw
    if (contents.length !== size) throw new Error('winsw_probe_bundle_entry_size')
    await writeFile(path.join(destination, name), contents, { flag: 'wx' })
    extracted.push(name)
  }
  if (wanted.size !== extracted.length) throw new Error('winsw_probe_assembly_missing')
  return { sha256, assemblies: extracted }
}
