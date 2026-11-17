import assert from 'node:assert/strict'
import test from 'node:test'
import { imageDisplayUrl, fallbackImageToOriginal } from './imageDisplayUrl'

test('only same-system authorized image routes receive display size; query and hash survive', () => {
  for (const path of [
    '/api/quotes/q1/images/token',
    '/api/production-workspace/p1/images/token',
    '/api/labor-fee-confirmations/l1/images/token',
    '/api/supplier-contracts/c1/images/token',
    '/api/reference-records/%E7%9F%B3%E5%A4%B4/r1/images/token',
  ]) {
    assert.equal(imageDisplayUrl(path, 'thumb'), `${path}?preview=thumb`)
    assert.equal(imageDisplayUrl(`${path}?scope=test&v=0#image`, 'detail'), `${path}?scope=test&v=0&preview=detail#image`)
  }
  assert.equal(imageDisplayUrl('/api/quotes/q/images/t?preview=thumb&scope=test', 'detail'), '/api/quotes/q/images/t?preview=detail&scope=test')
  assert.equal(imageDisplayUrl('https://app.test/api/quotes/q/images/t?v=2', 'thumb', 'https://app.test'), 'https://app.test/api/quotes/q/images/t?v=2&preview=thumb')
})

test('external, blob, data and non-whitelisted routes stay byte-for-byte unchanged', () => {
  for (const url of [
    '', 'blob:https://app.test/uuid', 'data:image/png;base64,AA==',
    'https://other.test/api/quotes/q/images/t?x=1',
    '//other.test/api/quotes/q/images/t',
    '/\\other.test/api/quotes/q/images/t',
    'https://app.test.evil.test/api/quotes/q/images/t',
    '/api/quotes/q/images', '/api/quotes/q/images/t/extra',
    '/api/quotes/q/attachments/t', '/api/legacy-records/labor/l/images/t',
    '/api/data/tables/a/records/b/images/t', '/uploads/p.png',
    '/api/reference-records/r1/images/t',
    'api/quotes/q/images/t', './api/quotes/q/images/t',
  ]) assert.equal(imageDisplayUrl(url, 'thumb', 'https://app.test'), url)
})

test('failed preview falls back once, original failure does not retry or loop', () => {
  const original = '/api/quotes/q/images/t?scope=test#one'
  const preview = `${original.split('#')[0]}&preview=thumb#one`
  let src = preview
  const writes: string[] = []
  const image = {
    getAttribute: () => src,
    setAttribute: (_name: string, value: string) => { src = value; writes.push(value) },
  }
  assert.equal(fallbackImageToOriginal(image, original, preview), true)
  assert.equal(src, original)
  assert.equal(fallbackImageToOriginal(image, original, preview), false)
  assert.equal(fallbackImageToOriginal(image, original, original), false)
  assert.deepEqual(writes, [original])
  // An old error must not replace a new image selected in the same cell.
  src = '/api/quotes/q/images/new?preview=thumb'
  assert.equal(fallbackImageToOriginal(image, original, preview), false)
  assert.equal(src, '/api/quotes/q/images/new?preview=thumb')
})
