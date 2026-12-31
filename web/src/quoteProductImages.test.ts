import assert from 'node:assert/strict'
import test from 'node:test'
import { makePng, ONE_BY_ONE_PNG } from '../../shared/test-image-bytes'
import { IMAGE_TOO_SMALL_MESSAGE } from './uploadLimits'
import {
  filterQuoteImageFiles,
  IMAGE_FILE_UNREADABLE_MESSAGE,
  inspectAndSnapshotImageFile,
  planQuoteCadImageReplace,
  planQuoteImageAdd,
  planQuoteImageDelete,
  planQuoteImageReplace,
  quoteProductImageIds,
} from './quoteProductImages'

const PNG32 = makePng(32, 32)
const png = (name: string) => new File([PNG32], name, { type: 'image/png' })
const images = [
  { url: '/a.png', name: 'A', id: 'asset:a' },
  { url: '/b.png', name: 'B', id: 'token:b' },
]

test('requires every visible image to have a stable id before editing', () => {
  assert.deepEqual(quoteProductImageIds(images), ['asset:a', 'token:b'])
  assert.equal(quoteProductImageIds([{ url: '/a.png', name: 'A' }]), null)
})

test('plans append, replace and delete while keeping at least one image', async () => {
  const added = await planQuoteImageAdd(images, [png('c.png')])
  assert.ok(!('error' in added))
  if (!('error' in added)) {
    assert.deepEqual(added.keepIds, ['asset:a', 'token:b'])
    assert.deepEqual(added.insertAt, [2])
    assert.equal(added.nextIndex, 2)
  }

  const replaced = await planQuoteImageReplace(images, 0, png('new.png'))
  assert.ok(!('error' in replaced))
  if (!('error' in replaced)) {
    assert.deepEqual(replaced.keepIds, ['token:b'])
    assert.deepEqual(replaced.insertAt, [0])
    assert.equal(replaced.nextIndex, 0)
  }

  const deleted = planQuoteImageDelete(images, 0)
  assert.ok(!('error' in deleted))
  if (!('error' in deleted)) {
    assert.deepEqual(deleted.keepIds, ['token:b'])
    assert.deepEqual(deleted.insertAt, [])
    assert.equal(deleted.nextIndex, 0)
  }

  const last = planQuoteImageDelete([images[0]!], 0)
  assert.ok('error' in last)
  if ('error' in last) assert.equal(last.error, '请至少保留一张产品图片。')
})

test('plans one CAD replacement while keeping other CAD images and permits the first CAD upload', async () => {
  const replaced = await planQuoteCadImageReplace(images, 1, png('new-cad.png'))
  assert.ok(!('error' in replaced))
  if (!('error' in replaced)) {
    assert.deepEqual(replaced.keepIds, ['asset:a'])
    assert.deepEqual(replaced.insertAt, [1])
    assert.equal(replaced.nextIndex, 1)
  }

  const first = await planQuoteCadImageReplace([], 0, png('first-cad.png'))
  assert.ok(!('error' in first))
  if (!('error' in first)) {
    assert.deepEqual(first.keepIds, [])
    assert.deepEqual(first.insertAt, [0])
    assert.equal(first.nextIndex, 0)
  }
})

test('rejects non-image files before building an upload plan', async () => {
  const filtered = await filterQuoteImageFiles([new File([new Uint8Array([1])], 'notes.txt', { type: 'text/plain' })], { currentCount: 1 })
  assert.deepEqual(filtered.files, [])
  assert.equal(filtered.error, '产品图片格式不支持，请重新选择图片。')
})

test('rejects 1x1 product images before building an upload plan', async () => {
  const filtered = await filterQuoteImageFiles([new File([ONE_BY_ONE_PNG], 'image3.jpeg', { type: 'image/jpeg' })], { currentCount: 0 })
  assert.deepEqual(filtered.files, [])
  assert.equal(filtered.error, IMAGE_TOO_SMALL_MESSAGE)
})

test('snapshots local files into memory so later disk invalidation does not break reading', async () => {
  const source = png('wechat-cache.png')
  let invalidated = false
  const originalArrayBuffer = source.arrayBuffer.bind(source)
  Object.defineProperty(source, 'arrayBuffer', {
    value: async () => {
      if (invalidated) throw new DOMException('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.', 'NotReadableError')
      return originalArrayBuffer()
    },
  })
  const inspected = await inspectAndSnapshotImageFile(source)
  assert.equal(inspected.status, 'ok')
  invalidated = true
  if (inspected.status === 'ok') {
    assert.equal(inspected.file.name, 'wechat-cache.png')
    assert.deepEqual(new Uint8Array(await inspected.file.arrayBuffer()), new Uint8Array(PNG32))
  }
})

test('reports unreadable local files distinctly from too-small images', async () => {
  const unreadable = png('expired.png')
  Object.defineProperty(unreadable, 'arrayBuffer', {
    value: async () => {
      throw new DOMException('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.', 'NotReadableError')
    },
  })
  assert.deepEqual(await inspectAndSnapshotImageFile(unreadable), { status: 'unreadable' })
  const filtered = await filterQuoteImageFiles([unreadable], { currentCount: 0 })
  assert.deepEqual(filtered.files, [])
  assert.equal(filtered.error, IMAGE_FILE_UNREADABLE_MESSAGE)
})
