import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { assembleReferenceImages, normalizeReferenceImageField, referenceImageIdentity } from './reference-data-images.js'
import { ReferenceDataError } from './reference-data.js'

test('identifies Feishu tokens, attachment tokens and local assets', () => {
  assert.equal(referenceImageIdentity({ asset_id: 'a1', file_token: 'tok' }), 'asset:a1')
  assert.equal(referenceImageIdentity({ file_token: 'tok' }), 'token:tok')
  assert.equal(referenceImageIdentity({ attachmentToken: 'att' }), 'token:att')
  assert.equal(referenceImageIdentity({ name: 'x.png' }), '')
})

test('assembles append, replace, delete and an empty image field', () => {
  const current = [
    { asset_id: 'a', name: 'a.png' },
    { file_token: 'b', name: 'b.png' },
  ]
  assert.deepEqual(
    assembleReferenceImages(current, ['asset:a', 'token:b'], [{ asset_id: 'c' }], [2]).map((image) => image.asset_id ?? image.file_token),
    ['a', 'b', 'c'],
  )
  assert.deepEqual(
    assembleReferenceImages(current, ['token:b'], [{ asset_id: 'c' }], [0]).map((image) => image.asset_id ?? image.file_token),
    ['c', 'b'],
  )
  assert.deepEqual(assembleReferenceImages(current, ['token:b'], [], []).map((image) => image.file_token), ['b'])
  assert.deepEqual(assembleReferenceImages(current, [], [], []), [])
  assert.throws(
    () => assembleReferenceImages(current, ['asset:missing'], [], []),
    (error: unknown) => error instanceof ReferenceDataError && error.code === 'reference_images_invalid',
  )
})

test('normalizes a single image object into a list', () => {
  assert.deepEqual(normalizeReferenceImageField({ file_token: 'tok' }), [{ file_token: 'tok' }])
  assert.deepEqual(normalizeReferenceImageField(null), [])
})

test('data workspace image route is registered separately from field PUT', () => {
  const routes = fs.readFileSync(new URL('./reference-data-routes.ts', import.meta.url), 'utf8')
  assert.match(routes, /\/api\/data\/tables\/:category\/records\/:id\/images/)
  assert.match(routes, /applyReferenceRecordImages/)
  assert.match(routes, /multipart_required/)
})

test('stone image edits stay local and can fork inherited generic images', () => {
  const source = fs.readFileSync(new URL('./reference-data-images.ts', import.meta.url), 'utf8')
  assert.match(source, /loadGenericStoneImages/)
  assert.match(source, /forkInheritedStoneImages/)
  assert.match(source, /writeToFeishu: false/)
  assert.doesNotMatch(source, /sync_status = 'pending'/)
})
