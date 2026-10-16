import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { quoteImagePayloadContainsToken } from './quote-media-routes.js'

test('ignores malformed quote image entries while matching a token', () => {
  assert.equal(quoteImagePayloadContainsToken([null, 'bad', { file_token: 'img-1' }], 'img-1'), true)
  assert.equal(quoteImagePayloadContainsToken([null, 'bad'], 'img-1'), false)
})

test('bounds quote image token lookup before traversing candidates', () => {
  const images = Array.from({ length: 401 }, (_, index) => ({ file_token: `img-${index}` }))
  assert.equal(quoteImagePayloadContainsToken(images, 'img-399'), true)
  assert.equal(quoteImagePayloadContainsToken(images, 'img-400'), false)
  assert.equal(quoteImagePayloadContainsToken([{ file_token: 'x'.repeat(501) }], 'x'.repeat(501)), false)
})

test('quote image proxy caches Feishu misses while reference images stay local-or-disk only', () => {
  const source = fs.readFileSync(new URL('./quote-media-routes.ts', import.meta.url), 'utf8')
  const quoteHandler = source.slice(source.indexOf("app.get<{ Params: { recordId: string; fileToken: string } }>"), source.indexOf("app.get<{ Params: { category: string; businessId: string; fileToken: string } }>"))
  const referenceHandler = source.slice(source.indexOf("app.get<{ Params: { category: string; businessId: string; fileToken: string } }>"))
  assert.match(quoteHandler, /downloadCachedFeishuMedia/)
  assert.match(quoteHandler, /FEISHU_MEDIA_CACHE_CONTROL/)
  assert.match(referenceHandler, /readCachedFeishuMediaIfPresent/)
  assert.doesNotMatch(referenceHandler, /downloadCachedFeishuMedia/)
  assert.match(source, /resolveReferenceImageDownload/)
  assert.match(source, /download\.extra/)
  assert.match(source, /readLocalReferenceAsset/)
  assert.match(source, /assetId/)
})
