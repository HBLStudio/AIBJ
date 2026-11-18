import assert from 'node:assert/strict'
import test from 'node:test'
import { isMobileProductionClient, isMobileProductionRequest, isProductionImageAttachment, isProductionVideoAttachment, missingProductionSampleMedia, productionHasSampleImage, productionHasSampleVideo } from './production-media.js'

test('recognizes uploaded sample videos by MIME type or extension', () => {
  assert.equal(isProductionVideoAttachment({ name: 'sample.mp4', content_type: 'application/octet-stream' }), true)
  assert.equal(isProductionVideoAttachment({ name: 'sample', content_type: 'video/quicktime' }), true)
  assert.equal(isProductionVideoAttachment({ name: 'sample.jpg', content_type: 'image/jpeg' }), false)
})

test('requires a video in either local sample attachments or Feishu fields', () => {
  assert.equal(productionHasSampleVideo({ sampleImages: [{ name: 'sample.mp4', content_type: 'video/mp4' }] }), true)
  assert.equal(productionHasSampleVideo({ sampleImages: [{ name: 'sample.jpg', content_type: 'image/jpeg' }] }), false)
  assert.equal(productionHasSampleVideo({ fields: { 样品实物图: [{ name: 'sample.mov' }] } }), true)
})

test('classifies sample photos separately from videos', () => {
  assert.equal(isProductionImageAttachment({ name: 'sample.HEIC', content_type: 'application/octet-stream' }), true)
  assert.equal(isProductionImageAttachment({ name: 'sample', content_type: 'image/jpeg' }), true)
  assert.equal(isProductionImageAttachment({ name: 'sample.mp4', content_type: 'video/mp4' }), false)
  assert.equal(productionHasSampleImage({ sampleImages: [{ name: 'sample.jpg' }] }), true)
  assert.equal(productionHasSampleImage({ sampleImages: [{ name: 'sample.mp4' }] }), false)
})

test('sample submission requires a photo but allows the video to be omitted', () => {
  assert.equal(missingProductionSampleMedia({ sampleImages: [{ name: 'sample.mp4', content_type: 'video/mp4' }] }), 'photo')
  assert.equal(missingProductionSampleMedia({ sampleImages: [{ name: 'sample.jpg', content_type: 'image/jpeg' }] }), null)
  assert.equal(missingProductionSampleMedia({ sampleImages: [
    { name: 'sample.jpg', content_type: 'image/jpeg' },
    { name: 'sample.mp4', content_type: 'video/mp4' },
  ] }), null)
})

test('recognizes phones and touch iPads as mobile production clients', () => {
  assert.equal(isMobileProductionClient('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), true)
  assert.equal(isMobileProductionClient('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 'MacIntel', 5), true)
  assert.equal(isMobileProductionClient('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0), false)
})

test('accepts the explicit mobile request marker for iPad desktop user agents', () => {
  assert.equal(isMobileProductionRequest('Mozilla/5.0 (Macintosh; Intel Mac OS X)', '1'), true)
  assert.equal(isMobileProductionRequest('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', '1'), true)
  assert.equal(isMobileProductionRequest('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', ''), false)
})
