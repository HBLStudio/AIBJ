import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import type { ProductionDetail } from './productionWorkspaceTypes'

const ssr = register({ namespace: 'production-mold-confirmation', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { ProductionMoldConfirmation } = await ssr.import('./ProductionMoldConfirmation.tsx', import.meta.url) as typeof import('./ProductionMoldConfirmation')
const { ProductionDetailActions } = await ssr.import('./ProductionDetailActions.tsx', import.meta.url) as typeof import('./ProductionDetailActions')
const detail = { status: '待确认模具影像', orderType: '大货', actions: ['confirm_mold'], moldImages: [] } as unknown as ProductionDetail

test('mold review shared by detail and field panels shows a readable empty state and next handler', () => {
  const html = renderToStaticMarkup(h(ProductionMoldConfirmation, { detail }))
  assert.match(html, /暂无版种影像/)
  assert.match(html, /跟单提交产品影像.*本单跟单员/)
  assert.doesNotMatch(html, /type="file"|退回|退货/)
})

test('mold review exposes submitted photos and videos for inspection without upload controls', () => {
  const html = renderToStaticMarkup(h(ProductionMoldConfirmation, { detail: { ...detail, moldImages: [
    { fileToken: 'photo', name: '版种照片.png', contentType: 'image/png', url: '/mock-photo.png' },
    { fileToken: 'video', name: '版种视频.webm', contentType: 'video/webm', url: '/mock-video.webm' },
  ] } }))
  assert.match(html, /aria-label="查看版种影像 版种照片.png"/)
  assert.match(html, /aria-label="查看版种影像 版种视频.webm"/)
  assert.doesNotMatch(html, /type="file"/)
})

test('desktop field-panel mold confirmation works without mobile capture and keeps void independent', () => {
  const render = (actions: string[]) => renderToStaticMarkup(h(ProductionDetailActions, {
    detail: { ...detail, actions }, action: 'confirm_mold', locked: false, error: null, mobileClient: false,
    hasUnsavedChanges: false, ready: { cad: false, samplePhoto: false, sampleVideo: false, moldPhoto: false, moldVideo: false },
    onAction: async () => true, onOpen: () => {},
  }))
  assert.match(render(['confirm_mold']), />确认版种影像<\/button>/)
  assert.doesNotMatch(render(['confirm_mold']), /退回|退货|重画|处理结果|申请作废/)
  assert.match(render(['confirm_mold', 'void']), />申请作废<\/button>/)
})

test('mobile media submission enables with a photo even when no video is selected', () => {
  const render = (action: 'submit_sample_photos' | 'submit_mold_photos') => renderToStaticMarkup(h(ProductionDetailActions, {
    detail: { ...detail, status: action === 'submit_mold_photos' ? '待提交模具影像' : '待提交样品图', actions: [action] },
    action,
    locked: false,
    error: null,
    mobileClient: true,
    hasUnsavedChanges: false,
    ready: { cad: false, samplePhoto: true, sampleVideo: false, moldPhoto: true, moldVideo: false },
    onAction: async () => true,
    onOpen: () => {},
  }))
  for (const action of ['submit_sample_photos', 'submit_mold_photos'] as const) {
    const html = render(action)
    assert.match(html, />提交<\/button>/)
    assert.doesNotMatch(html, / disabled=""/)
  }
})

test('no-media product step renders desktop and mobile action buttons without requiring photos', () => {
  for (const [orderType, label] of [['大货', '直接入库'], ['样品', '免影像提交确认']] as const) {
    for (const mobileClient of [false, true]) {
      const html = renderToStaticMarkup(h(ProductionDetailActions, {
        detail: { ...detail, orderType, status: '待提交样品图', needsProductImages: false, actions: ['submit_sample_photos'] },
        action: 'submit_sample_photos',
        locked: false,
        error: null,
        mobileClient,
        hasUnsavedChanges: false,
        ready: { cad: false, samplePhoto: false, sampleVideo: false, moldPhoto: false, moldVideo: false },
        onAction: async () => true,
        onOpen: () => {},
      }))
      assert.match(html, new RegExp(`>${label}</button>`))
      assert.doesNotMatch(html, / disabled=""/)
    }
  }
})
