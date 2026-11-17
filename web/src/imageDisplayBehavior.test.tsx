import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import type { LaborDetail } from './laborTypes'
import type { QuoteRow } from './quoteTypes'

const ssr = register({ namespace: 'image-display-behavior', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { ImagePreviewProvider } = await ssr.import('./ImagePreview.tsx', import.meta.url) as typeof import('./ImagePreview')
const { DetailImageGallery } = await ssr.import('./DetailImageGallery.tsx', import.meta.url) as typeof import('./DetailImageGallery')
const { LaborDetailImagePane } = await ssr.import('./LaborDetailImagePane.tsx', import.meta.url) as typeof import('./LaborDetailImagePane')
const { QuoteListProductThumb } = await ssr.import('./QuoteListProductThumb.tsx', import.meta.url) as typeof import('./QuoteListProductThumb')
const { ProductionListAttachments } = await ssr.import('./ProductionListAttachments.tsx', import.meta.url) as typeof import('./ProductionListAttachments')
const { ProductionAttachmentGallery } = await ssr.import('./ProductionAttachmentGallery.tsx', import.meta.url) as typeof import('./ProductionAttachmentGallery')
const { DataWorkspaceImageCell } = await ssr.import('./DataWorkspaceImageCell.tsx', import.meta.url) as typeof import('./DataWorkspaceImageCell')
const { displayValue } = await ssr.import('./laborWorkspacePresentation.tsx', import.meta.url) as typeof import('./laborWorkspacePresentation')
const { contractCell } = await ssr.import('./ContractListCell.tsx', import.meta.url) as typeof import('./ContractListCell')
const { ProductionWorkflowMediaCell } = await ssr.import('./ProductionWorkflowMediaCell.tsx', import.meta.url) as typeof import('./ProductionWorkflowMediaCell')
const { DataWorkspaceImageField } = await ssr.import('./DataWorkspaceImageField.tsx', import.meta.url) as typeof import('./DataWorkspaceImageField')

function render(node: ReactNode) {
  return renderToStaticMarkup(h(ImagePreviewProvider, { children: node }))
}
function sources(html: string) {
  return [...html.matchAll(/<img\b[^>]* src="([^"]+)"/g)].map((match) => match[1].replaceAll('&amp;', '&'))
}
const images = Array.from({ length: 12 }, (_, i) => ({
  url: `/api/quotes/q1/images/image-${i}?scope=test`,
  name: `产品图${i + 1}.png`, id: `image-${i}`,
}))
const noop = () => {}

test('detail renders only current image and two neighbours using detail previews', () => {
  const html = render(h(DetailImageGallery, { images, index: 5, listLabel: '产品图', onSelect: noop }))
  assert.deepEqual(sources(html).sort(), [4, 5, 6].map((i) => `/api/quotes/q1/images/image-${i}?scope=test&preview=detail`).sort())
  assert.match(html, /6 \/ 12/)
})

test('inactive detail does not create image elements or fetch hidden categories', () => {
  const html = render(h(DetailImageGallery, { images, index: 0, active: false, listLabel: '产品图', onSelect: noop }))
  assert.deepEqual(sources(html), [])
})

test('labor mounts images only from selected category and preserves saved images', () => {
  const detail = {
    productImages: images,
    packagingImages: [{ url: '/api/labor-fee-confirmations/l1/images/package', name: '包装.png' }],
    logoImages: [{ url: '/api/labor-fee-confirmations/l1/images/logo', name: 'LOGO.png' }],
    cadImages: [{ url: '/api/labor-fee-confirmations/l1/images/cad', name: 'CAD.png' }],
    finalConfirmationImages: [{ url: '/api/labor-fee-confirmations/l1/images/final', name: '已保存.png' }],
  } as unknown as LaborDetail
  const props = { detail, imageIndex: 0, onSelectTab: noop, onSelectImage: noop, showFinalConfirmationImages: true }
  const html = render(h(LaborDetailImagePane, { ...props, imageTab: 'finalConfirmation' }))
  assert.deepEqual(sources(html), ['/api/labor-fee-confirmations/l1/images/final?preview=detail'])
  assert.match(html, /产品图 12/)
  assert.match(html, /LOGO图/)
})

test('quote, production, labor and data list images request thumbnails', () => {
  const quote = { item: '戒指', images: [images[0]], status: '报价审核' } as QuoteRow
  assert.deepEqual(sources(render(h(QuoteListProductThumb, { quote, nowMs: 0 }))), ['/api/quotes/q1/images/image-0?scope=test&preview=thumb'])
  const files = [{ url: '/api/production-workspace/p1/images/pic', name: '产品.png', fileToken: 'pic', contentType: 'image/png' }]
  const html = render(h(ProductionListAttachments, { files, download: false }))
  assert.deepEqual(sources(html), ['/api/production-workspace/p1/images/pic?preview=thumb'])
  assert.match(html, /href="\/api\/production-workspace\/p1\/images\/pic"/)
  assert.deepEqual(sources(render(displayValue('image', { image: '/api/labor-fee-confirmations/l1/images/pic', sku: '合成', laborStatus: '' } as Parameters<typeof displayValue>[1]))), ['/api/labor-fee-confirmations/l1/images/pic?preview=thumb'])
  assert.deepEqual(sources(render(h(DataWorkspaceImageCell, {
    column: '图片', images: [{ id: 'ref', url: '/api/reference-records/stone/r1/images/pic', name: '资料.png', label: '资料' }],
    readOnly: true, onSave: noop, onError: noop,
  }))), ['/api/reference-records/stone/r1/images/pic?preview=thumb'])
})

test('production detail uses detail preview and keeps original download and video addresses', () => {
  const files = [{ url: '/api/production-workspace/p1/images/pic', name: '产品.png', fileToken: 'pic', contentType: 'image/png' }]
  assert.deepEqual(sources(render(h(ProductionAttachmentGallery, { images: files, index: 0, label: '产品图', onSelect: noop }))), ['/api/production-workspace/p1/images/pic?preview=detail'])
  const video = render(h(ProductionAttachmentGallery, { images: [{ ...files[0], name: '影像.mp4', contentType: 'video/mp4' }], index: 0, label: '版种影像', onSelect: noop }))
  assert.match(video, /<video[^>]+src="\/api\/production-workspace\/p1\/images\/pic"/)
  assert.doesNotMatch(video, /preview=/)
})

test('production read-only attachment viewer keeps original resolution', () => {
  const files = [{ url: '/api/production-workspace/p1/images/pic', name: '产品.png', fileToken: 'pic', contentType: 'image/png' }]
  assert.deepEqual(sources(render(h(ProductionAttachmentGallery, { images: files, index: 0, label: '版种影像', onSelect: noop, zoom: false }))), ['/api/production-workspace/p1/images/pic'])
})

test('contract thumbnails use previews', () => {
  assert.deepEqual(sources(render(contractCell('image', {
    image: '/api/supplier-contracts/c1/images/pic', sku: '合成',
  } as Parameters<typeof contractCell>[1]))), ['/api/supplier-contracts/c1/images/pic?preview=thumb'])
})

test('production workflow thumbnails use previews', () => {
  const files = [{ url: '/api/production-workspace/p1/images/pic', name: '产品.png', fileToken: 'pic', contentType: 'image/png' }]
  assert.deepEqual(sources(render(h(ProductionWorkflowMediaCell, { files, label: '版种影像' }))), ['/api/production-workspace/p1/images/pic?preview=thumb'])
})

test('saved data images use detail size', () => {
  assert.deepEqual(sources(render(h(DataWorkspaceImageField, {
    column: '图片', images: [{ id: 'ref', url: '/api/reference-records/stone/r1/images/pic', name: '资料.png', label: '资料' }],
    onSave: noop, onError: noop,
  }))), ['/api/reference-records/stone/r1/images/pic?preview=detail'])
})

test('wrapped detail neighbours are bounded and duplicate-free for one or two images', () => {
  const renderAt = (count: number, index: number) => sources(render(h(DetailImageGallery, {
    images: images.slice(0, count), index, listLabel: '产品图', onSelect: noop,
  })))
  assert.equal(renderAt(0, 0).length, 0)
  assert.equal(renderAt(1, 0).length, 1)
  assert.equal(renderAt(2, -1).length, 2)
  assert.deepEqual(renderAt(12, 12).sort(), [0, 1, 11].map((i) => `/api/quotes/q1/images/image-${i}?scope=test&preview=detail`).sort())
})
