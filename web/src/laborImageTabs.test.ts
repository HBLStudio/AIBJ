import assert from 'node:assert/strict'
import test from 'node:test'
import { LABOR_IMAGE_TABS, firstLaborImageTab, laborAllImages, laborImageTabEnabled, laborImageTabLabel, laborImagesFor, laborWarmPreviewImages } from './laborImageTabs'

const sample = { url: '/img.png', name: 'img.png' }
const logo = { url: '/logo.png', name: 'logo.png' }
const cad = { url: '/cad.png', name: 'cad.png' }
const extraCad = { url: '/cad-2.png', name: 'cad-2.png' }

test('labor image tabs append final confirmation pictures after cad', () => {
  assert.deepEqual(LABOR_IMAGE_TABS.map((tab) => tab.id), ['product', 'packaging', 'logo', 'cad', 'finalConfirmation'])
  assert.deepEqual(LABOR_IMAGE_TABS.map((tab) => tab.label), ['产品图', '包装图', 'LOGO图', 'CAD图', '最终确认图片'])
})

test('final confirmation pictures support selection, warming and missing older responses', () => {
  const final = { url: '/final.png', name: '最终确认图片.png' }
  const extraFinal = { url: '/final-2.png', name: '最终确认图片2.png' }
  const empty = { productImages: [], packagingImages: [], logoImages: [], cadImages: [] }
  const detail = { ...empty, finalConfirmationImages: [final, extraFinal] }
  assert.deepEqual(laborImagesFor(detail, 'finalConfirmation'), [final, extraFinal])
  assert.equal(firstLaborImageTab(detail), 'finalConfirmation')
  assert.deepEqual(laborAllImages(detail), [final, extraFinal])
  assert.deepEqual(laborWarmPreviewImages(detail, 'finalConfirmation', 0), [extraFinal])
  assert.deepEqual(laborImagesFor(empty, 'finalConfirmation'), [])
  assert.equal(firstLaborImageTab({ ...detail, cadImages: [cad] }), 'cad')
  assert.equal(laborImageTabLabel('最终确认图片', []), '最终确认图片（无）')
})

test('appends （无） only when a labor image tab has no attachments', () => {
  assert.equal(laborImageTabLabel('CAD图', []), 'CAD图（无）')
  assert.equal(laborImageTabLabel('CAD图', undefined), 'CAD图（无）')
  assert.equal(laborImageTabLabel('产品图', [sample]), '产品图')
  assert.equal(laborImageTabLabel('产品图', [sample, sample]), '产品图 2')
  assert.equal(laborImageTabEnabled([]), false)
  assert.equal(laborImageTabEnabled(undefined), false)
  assert.equal(laborImageTabEnabled([sample]), true)
})

test('selects the first labor image tab that has attachments', () => {
  assert.equal(firstLaborImageTab({ productImages: [], packagingImages: [], logoImages: [], cadImages: [] }), 'product')
  assert.equal(firstLaborImageTab({ productImages: [], packagingImages: [sample], logoImages: [sample], cadImages: [] }), 'packaging')
  assert.equal(firstLaborImageTab({ productImages: [], packagingImages: [], logoImages: [sample], cadImages: [sample] }), 'logo')
  assert.equal(laborImagesFor({ productImages: [sample], packagingImages: [], logoImages: [], cadImages: [] }, 'product').length, 1)
  assert.equal(laborImagesFor({ productImages: [], packagingImages: [sample], logoImages: [], cadImages: [] }, 'packaging').length, 1)
  assert.equal(laborImagesFor({ productImages: [sample], packagingImages: [], logoImages: [], cadImages: [] }, 'cad').length, 0)
})

test('collects unique labor images and warms images not already in the preview stack', () => {
  const packaging = { url: '/pack.png', name: 'pack.png' }
  const detail = { productImages: [sample], packagingImages: [packaging], logoImages: [logo], cadImages: [cad, extraCad] }
  assert.deepEqual(laborAllImages(detail).map((image) => image.url), ['/img.png', '/pack.png', '/logo.png', '/cad.png', '/cad-2.png'])
  assert.deepEqual(laborWarmPreviewImages(detail, 'product', 0).map((image) => image.url), ['/cad-2.png'])
  assert.deepEqual(laborWarmPreviewImages(detail, 'cad', 0).map((image) => image.url), ['/cad-2.png'])
  assert.deepEqual(laborWarmPreviewImages(detail, 'cad', 1).map((image) => image.url), ['/cad.png'])
})
