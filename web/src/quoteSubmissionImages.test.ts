import assert from 'node:assert/strict'
import test from 'node:test'
import { makePng, ONE_BY_ONE_PNG } from '../../shared/test-image-bytes'
import { IMAGE_TOO_SMALL_MESSAGE } from './uploadLimits'
import { IMAGE_FILE_UNREADABLE_MESSAGE } from './quoteProductImages'
import { draftImageToUploadFile } from './quoteSubmissionImages'

test('rejects a 1x1 product image before compressing for submit', async () => {
  const file = new File([ONE_BY_ONE_PNG], 'image3.jpeg', { type: 'image/jpeg' })
  await assert.rejects(
    () => draftImageToUploadFile({ id: 'img-1', name: 'image3.jpeg', url: 'blob:local', file }, 'image-0.png'),
    (error: unknown) => error instanceof Error && error.message === IMAGE_TOO_SMALL_MESSAGE,
  )
})

test('normalizes small real PNG files with missing or incorrect MIME before submission', async () => {
  for (const type of ['', 'application/octet-stream', 'text/plain', 'image/jpeg']) {
    const file = new File([new Uint8Array(makePng(64, 64))], 'excel-image.jpg', { type })
    const result = await draftImageToUploadFile({ id: 'img', name: file.name, url: 'blob:test', file }, 'fallback.png')
    assert.equal(result.type, 'image/png')
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), new Uint8Array(await file.arrayBuffer()))
  }
})

test('accepts real remote images despite a generic HTTP content type, rejecting disguised non-images', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array(makePng(64, 64)), { headers: { 'content-type': 'application/octet-stream' } }))
  const file = await draftImageToUploadFile({ id: 'remote', name: 'remote.jpg', url: 'https://example.test/image' }, 'fallback.png')
  assert.equal(file.type, 'image/png')
  await assert.rejects(draftImageToUploadFile({ id: 'bad', name: 'fake.png', url: '', file: new File(['<html>error</html>'], 'fake.png', { type: 'image/png' }) }, 'fallback.png'), /图片格式无法识别/)
})

test('turns browser NotReadableError into a readable Chinese message', async () => {
  const expired = new File([new Uint8Array(makePng(64, 64))], 'a1817420280fe29d40beeb5ea61c16de.jpg', { type: 'image/jpeg' })
  const failRead = async () => {
    throw new DOMException('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.', 'NotReadableError')
  }
  Object.defineProperty(expired, 'slice', {
    value: () => ({ arrayBuffer: failRead }),
  })
  await assert.rejects(
    () => draftImageToUploadFile({ id: 'expired', name: expired.name, url: 'blob:expired', file: expired }, 'image-0.png'),
    (error: unknown) => error instanceof Error && error.message === IMAGE_FILE_UNREADABLE_MESSAGE,
  )
})
