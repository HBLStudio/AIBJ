import assert from 'node:assert/strict'
import test from 'node:test'
import { readBoundedProductionAttachment } from './production-upload-buffer.js'

test('stops consuming a non-product attachment immediately after its remaining byte budget is exceeded', async () => {
  let read = 0
  let closed = false
  async function* chunks() {
    try {
      for (let index = 0; index < 8; index++) { read++; yield Buffer.alloc(1024 * 1024) }
    } finally { closed = true }
  }
  await assert.rejects(readBoundedProductionAttachment(chunks(), 3 * 1024 * 1024), /production_order_attachments_too_large/)
  assert.equal(read, 4)
  assert.equal(closed, true)
})

test('preserves all attachment bytes at the exact remaining budget', async () => {
  async function* chunks() { yield Buffer.from('logo'); yield Buffer.from('-bytes') }
  assert.deepEqual(await readBoundedProductionAttachment(chunks(), 10), Buffer.from('logo-bytes'))
})
