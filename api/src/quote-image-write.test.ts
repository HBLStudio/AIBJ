import assert from 'node:assert/strict'
import test from 'node:test'
import { makePng, ONE_BY_ONE_PNG } from '../../shared/test-image-bytes.js'
import {
  assembleQuoteImages,
  defaultQuoteImageInsertAt,
  parseQuoteImageInsertAt,
  parseQuoteImageKeep,
  resolveQuoteImageFileTokens,
  validateQuoteImageUploads,
} from './quote-image-write.js'

test('parses keep ids and rejects malformed values', () => {
  assert.deepEqual(parseQuoteImageKeep('["asset:a1","token:t1"]'), ['asset:a1', 'token:t1'])
  assert.deepEqual(parseQuoteImageKeep('[]'), [])
  assert.equal(parseQuoteImageKeep('["open:x"]'), null)
  assert.equal(parseQuoteImageKeep('{id:"asset:a1"}'), null)
  assert.equal(parseQuoteImageKeep('not-json'), null)
})

test('parses insert positions including an empty list when no files are added', () => {
  assert.deepEqual(parseQuoteImageInsertAt(undefined, 0, 2), [])
  assert.deepEqual(parseQuoteImageInsertAt('[]', 0, 2), [])
  assert.equal(parseQuoteImageInsertAt('[0]', 0, 2), null)
  assert.deepEqual(parseQuoteImageInsertAt(undefined, 2, 3), [3, 4])
  assert.deepEqual(parseQuoteImageInsertAt('[0,2]', 2, 1), [0, 2])
  assert.equal(parseQuoteImageInsertAt('[0]', 2, 1), null)
  assert.deepEqual(defaultQuoteImageInsertAt(1, 0), [0])
})

test('assembles append, insert, replace and delete without dropping the last image', () => {
  const current = [
    { asset_id: 'a', name: 'a.png' },
    { file_token: 'b', name: 'b.png' },
  ]
  assert.deepEqual(
    assembleQuoteImages(current, ['asset:a', 'token:b'], [{ asset_id: 'c' }], [2]).map((image) => image.asset_id ?? image.file_token),
    ['a', 'b', 'c'],
  )
  assert.deepEqual(
    assembleQuoteImages(current, ['asset:a', 'token:b'], [{ asset_id: 'c' }], [1]).map((image) => image.asset_id ?? image.file_token),
    ['a', 'c', 'b'],
  )
  assert.deepEqual(
    assembleQuoteImages(current, ['token:b'], [{ asset_id: 'c' }], [0]).map((image) => image.asset_id ?? image.file_token),
    ['c', 'b'],
  )
  assert.deepEqual(
    assembleQuoteImages(current, ['token:b'], [], []).map((image) => image.asset_id ?? image.file_token),
    ['b'],
  )
  assert.throws(() => assembleQuoteImages(current, [], [], []), /quote_images_required/)
  assert.throws(() => assembleQuoteImages(current, ['asset:missing'], [], []), /quote_images_invalid/)
  assert.throws(() => assembleQuoteImages(current, ['asset:a', 'asset:a'], [], []), /quote_images_invalid/)
})

test('rejects product images that are smaller than the minimum edge', () => {
  assert.throws(
    () => validateQuoteImageUploads([{ filename: 'image3.jpeg', mimetype: 'image/jpeg', buffer: ONE_BY_ONE_PNG }]),
    /image_too_small/,
  )
  assert.doesNotThrow(() => validateQuoteImageUploads([{ filename: 'ok.png', mimetype: 'image/png', buffer: makePng(32, 32) }]))
})

test('uploads local assets that still lack a Feishu token', async () => {
  const uploads: string[] = []
  const resolved = await resolveQuoteImageFileTokens(
    [
      { asset_id: 'local-1', name: 'a.png' },
      { file_token: 'keep-token', name: 'b.png' },
    ],
    async (assetId) => assetId === 'local-1'
      ? { buffer: Buffer.from('img'), contentType: 'image/png', filename: 'a.png' }
      : null,
    async (image) => {
      uploads.push(image.filename)
      return 'new-token'
    },
  )
  assert.deepEqual(uploads, ['a.png'])
  assert.deepEqual(resolved.tokens, ['new-token', 'keep-token'])
  assert.equal(resolved.images[0]?.file_token, 'new-token')
})
