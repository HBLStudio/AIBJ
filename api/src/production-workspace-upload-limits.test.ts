import assert from 'node:assert/strict'
import { stat, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import test from 'node:test'
import type { FastifyRequest } from 'fastify'
import { readProductionWorkspaceUploads, cleanProductionWorkspaceUploads } from './production-workspace-uploads.js'
import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits.js'

test('the actual streamed production upload accepts 1024MB exactly and rejects the next byte', { timeout: 120_000 }, async () => {
  const chunk = Buffer.alloc(16 * 1024 * 1024, 7)
  for (const extra of [false, true]) {
    const request = {
      tmpUploads: [] as string[], log: { warn() {} },
      async *parts() { yield { type: 'file', fieldname: 'productImages', mimetype: 'image/png', filename: '大图.png', file: (async function* () {
        for (let count = 0; count < 64; count++) yield chunk
        if (extra) yield Buffer.from([8])
      })() } },
    } as unknown as FastifyRequest
    try {
      if (extra) await assert.rejects(readProductionWorkspaceUploads(request, true, false), /production_order_attachment_too_large/)
      else {
        const result = await readProductionWorkspaceUploads(request, true, false)
        assert.equal((await stat(result.uploadedFiles[0]!.filepath)).size, PRODUCTION_IMAGE_MAX_BYTES)
      }
    } finally { await cleanProductionWorkspaceUploads(request) }
  }
})

test('a real 32MB image upload preserves its bytes instead of stopping at the previous 16MB', async () => {
  const bytes = Buffer.alloc(32 * 1024 * 1024, 3)
  const request = { tmpUploads: [], log: { warn() {} }, async *parts() {
    yield { type: 'file', fieldname: 'productImages', mimetype: 'image/png', filename: '原图.png', file: (async function* () { yield bytes })() }
  } } as unknown as FastifyRequest
  try {
    const result = await readProductionWorkspaceUploads(request, true, false)
    const saved = await readFile(result.uploadedFiles[0]!.filepath)
    assert.equal(createHash('sha256').update(saved).digest('hex'), createHash('sha256').update(bytes).digest('hex'))
  } finally { await cleanProductionWorkspaceUploads(request) }
})
