import assert from 'node:assert/strict'
import test from 'node:test'
import { readWpsImageStream } from './productionWpsImageStream'
import { WPS_IMAGE_CHUNK_BYTES } from '../../shared/production-image-limits'

const reference = 'file:///C:/Temp/ksohtml/clip_cell_image2.png'
const image = (size = 40) => ({ type: 'image', reference, name: 'clip_cell_image2.png', size })
const chunk = (size = 40, offset = 0) => ({ type: 'chunk', offset, base64: Buffer.alloc(size, 7).toString('base64') })
const done = (size = 40) => ({ type: 'done', count: 1, total: size })
const response = (values: unknown[]) => new Response(values.map(value => JSON.stringify(value) + '\n').join(''), { headers: { 'Content-Type': 'application/x-ndjson' } })

test('WPS originals above the old 16MB total preserve every byte across network chunks', async () => {
  const size = 17 * 1024 * 1024 + 1
  let part = -1
  const stream = new ReadableStream({ pull(controller) {
    const value = part === -1 ? image(size) : part * WPS_IMAGE_CHUNK_BYTES < size
      ? chunk(Math.min(WPS_IMAGE_CHUNK_BYTES, size - part * WPS_IMAGE_CHUNK_BYTES), part * WPS_IMAGE_CHUNK_BYTES) : done(size)
    controller.enqueue(new TextEncoder().encode(JSON.stringify(value) + '\n'))
    if (value.type === 'done') controller.close()
    part++
  } })
  const files = await readWpsImageStream(new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } }), [reference])
  assert.equal(files[0]!.size, size)
  assert.deepEqual(Buffer.from(await files[0]!.arrayBuffer()), Buffer.alloc(size, 7))
})

test('truncation, duplicates, wrong references, chunk positions, revocation and over-1024MB never return partial files', async () => {
  for (const values of [
    [image(), chunk()], [image(), chunk(39), done()], [image(), chunk(40, 1), done()],
    [image(), chunk(), image(), chunk(), done()], [{ ...image(), reference: 'file:///other.png' }, chunk(), done()],
    [image(), chunk(), { type: 'error', error: '图片助手授权已撤销，请重新授权' }],
    [image(1024 * 1024 * 1024 + 1)], [image(), chunk(), done(), done()],
  ]) await assert.rejects(readWpsImageStream(response(values), [reference]), /WPS|授权|1024MB/)
})

test('a network boundary inside a JSON line is decoded correctly', async () => {
  const bytes = new TextEncoder().encode([image(), chunk(), done()].map(value => JSON.stringify(value) + '\n').join(''))
  const stream = new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close() } })
  assert.equal((await readWpsImageStream(new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } }), [reference]))[0]!.size, 40)
})
