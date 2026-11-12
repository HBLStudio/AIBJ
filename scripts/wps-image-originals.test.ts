import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, link, symlink, truncate } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { crc32 } from 'node:zlib'

const fingerprint = { width: 101, height: 113, sha256: 'a'.repeat(64) }
async function setup() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-wps-test-'))
  const cache = path.join(directory, 'ksohtml')
  await mkdir(cache)
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')
  const files = ['clip_cell_image2.png', 'clip_cell_image3.png'].map(name => path.join(cache, name))
  await Promise.all(files.map(file => writeFile(file, bytes)))
  const refs = files.map(file => pathToFileURL(file).href)
  const snapshot = { html: `<table>${refs.map(src => `<tr><td><img src="${src}"></td></tr>`).join('')}</table>`, sequence: 12, ...fingerprint }
  return { directory, cache, files, refs, snapshot, bytes }
}

test('WPS originals use explicit native references and preserve exact file bytes', async () => {
  const { readWpsOriginals } = await import('./wps-image-originals')
  const f = await setup()
  const result = await readWpsOriginals({ references: [...f.refs].reverse(), fingerprint }, f.snapshot, { cacheDirectory: f.cache, sequence: async () => 12 })
  assert.deepEqual(result.map(item => item.name), ['clip_cell_image3.png', 'clip_cell_image2.png'])
  for (const item of result) assert.deepEqual(Buffer.from(item.base64, 'base64'), f.bytes)
})

test('streamed WPS originals above 16MB preserve complete PNG bytes without a giant base64 result', async () => {
  const { readWpsOriginals } = await import('./wps-image-originals')
  const f = await setup()
  const padding = Buffer.alloc(32 * 1024 * 1024 + 12)
  padding.writeUInt32BE(padding.length - 12, 0); padding.write('tEXt', 4)
  padding.writeUInt32BE(crc32(padding.subarray(4, -4)), padding.length - 4)
  const bytes = Buffer.concat([f.bytes.subarray(0, -12), padding, f.bytes.subarray(-12)])
  await writeFile(f.files[0]!, bytes)
  let read = 0
  const result = await readWpsOriginals({ references: [f.refs[0]!], fingerprint, stream: true }, f.snapshot, {
    cacheDirectory: f.cache, sequence: async () => 12,
    async onImage(image) { assert.deepEqual(image.bytes, bytes); read++; },
  })
  assert.deepEqual(result, [])
  assert.equal(read, 1)
})

test('clipboard image, sequence and exact reference mismatches reject the whole read', async () => {
  const { readWpsOriginals } = await import('./wps-image-originals')
  const f = await setup()
  const options = { cacheDirectory: f.cache, sequence: async () => 12 }
  await assert.rejects(readWpsOriginals({ references: f.refs, fingerprint: { ...fingerprint, sha256: 'b'.repeat(64) } }, f.snapshot, options), /剪贴板/)
  await assert.rejects(readWpsOriginals({ references: f.refs, fingerprint }, f.snapshot, { ...options, sequence: async () => 13 }), /剪贴板/)
  await assert.rejects(readWpsOriginals({ references: [f.refs[0]!.replace('image2', 'image999')], fingerprint }, f.snapshot, options), /剪贴板/)
})

test('only current WPS cache PNGs are readable, never a workbook or an outside file', async () => {
  const { readWpsOriginals } = await import('./wps-image-originals')
  const f = await setup()
  const outside = path.join(f.directory, 'clip_cell_image4.png')
  await writeFile(outside, f.bytes)
  for (const source of [pathToFileURL(outside).href, pathToFileURL(path.join(f.cache, 'book.xlsx')).href, 'file://other-host/share/clip_cell_image2.png']) {
    await assert.rejects(readWpsOriginals({ references: [source], fingerprint }, { ...f.snapshot, html: `<img src="${source}">` }, { cacheDirectory: f.cache, sequence: async () => 12 }), /WPS|原图/)
  }
  await writeFile(f.files[0]!, 'not PNG')
  await assert.rejects(readWpsOriginals({ references: f.refs, fingerprint }, f.snapshot, { cacheDirectory: f.cache, sequence: async () => 12 }), /图片/)
  assert.equal((await readFile(outside)).byteLength, f.bytes.length)
})

test('hardlinks, redirected cache and oversized originals never return image data', async () => {
  const { readWpsOriginals } = await import('./wps-image-originals')
  const f = await setup()
  const outside = path.join(f.directory, 'outside.png')
  await writeFile(outside, f.bytes)
  const linked = path.join(f.cache, 'clip_cell_image4.png')
  await link(outside, linked)
  const reference = pathToFileURL(linked).href
  await assert.rejects(readWpsOriginals({ references: [reference], fingerprint }, { ...f.snapshot, html: `<img src="${reference}">` }, { cacheDirectory: f.cache, sequence: async () => 12 }), /图片/)
  const alias = path.join(f.directory, 'redirect')
  await symlink(f.cache, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const aliasReference = pathToFileURL(path.join(alias, 'clip_cell_image2.png')).href
  await assert.rejects(readWpsOriginals({ references: [aliasReference], fingerprint }, { ...f.snapshot, html: `<img src="${aliasReference}">` }, { cacheDirectory: alias, sequence: async () => 12 }), /WPS/)
  await truncate(f.files[0]!, 1024 * 1024 * 1024 + 1)
  try { await assert.rejects(readWpsOriginals({ references: f.refs, fingerprint }, f.snapshot, { cacheDirectory: f.cache, sequence: async () => 12 }), /1024MB/) }
  finally { await truncate(f.files[0]!, 0) }
})

test('truncated PNG or corrupt image chunk is rejected before returning original bytes', async () => {
  const { readWpsOriginals } = await import('./wps-image-originals')
  const f = await setup()
  for (const bytes of [f.bytes.subarray(0, 33), Buffer.from(f.bytes)]) {
    if (bytes.length > 33) bytes[45] = bytes[45]! ^ 0xff
    await writeFile(f.files[0]!, bytes)
    await assert.rejects(readWpsOriginals({ references: [f.refs[0]!], fingerprint }, f.snapshot, { cacheDirectory: f.cache, sequence: async () => 12 }), /损坏|图片/)
  }
})
