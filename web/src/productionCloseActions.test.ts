import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import type { ProductionDetail } from './productionWorkspaceTypes'

const ssr = register({ namespace: 'production-close-actions', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { ProductionDetailActions } = await ssr.import('./ProductionDetailActions.tsx', import.meta.url) as typeof import('./ProductionDetailActions')
const { ProductionListActionFields } = await ssr.import('./ProductionListActionFields.tsx', import.meta.url) as typeof import('./ProductionListActionFields')
const { ImagePreviewProvider } = await ssr.import('./ImagePreview.tsx', import.meta.url) as typeof import('./ImagePreview')

const baseDetail = {
  status: '结单待审核',
  orderType: '大货',
  closeStatus: '待审核',
  closeRequestedBy: { unionId: 'on-follower', name: '跟单甲' },
  closeRequestNote: '客户取消剩余数量',
  payload: {},
} as unknown as ProductionDetail

function renderDetailActions(actions: string[]) {
  return renderToStaticMarkup(h(ProductionDetailActions, {
    detail: { ...baseDetail, actions },
    action: null,
    locked: false,
    error: null,
    mobileClient: false,
    hasUnsavedChanges: false,
    ready: { cad: false, samplePhoto: false, sampleVideo: false, moldPhoto: false, moldVideo: false },
    onAction: async () => true,
    onOpen: () => {},
  }))
}

test('detail close controls follow the granted review action instead of assuming both', () => {
  const rejectOnly = renderDetailActions(['reject_close'])
  assert.match(rejectOnly, />拒绝结单<\/button>/)
  assert.doesNotMatch(rejectOnly, />通过结单<\/button>/)

  const approveOnly = renderDetailActions(['approve_close'])
  assert.match(approveOnly, />通过结单<\/button>/)
  assert.doesNotMatch(approveOnly, />拒绝结单<\/button>/)

  const both = renderDetailActions(['approve_close', 'reject_close'])
  assert.match(both, />通过结单<\/button>/)
  assert.match(both, />拒绝结单<\/button>/)

  const request = renderDetailActions(['request_close'])
  assert.match(request, />申请结单<\/button>/)
  assert.doesNotMatch(request, />通过结单<\/button>|>拒绝结单<\/button>/)

  const closed = renderDetailActions([])
  assert.doesNotMatch(closed, />申请结单<\/button>|>通过结单<\/button>|>拒绝结单<\/button>/)
})

test('list review panel shows only the granted close decision and keeps the applicant visible', () => {
  const html = renderToStaticMarkup(h(ImagePreviewProvider, { children: h(ProductionListActionFields, {
    detail: { ...baseDetail, actions: ['reject_close'] },
    action: 'approve_close',
    busy: false,
    files: [],
    onFiles: () => {},
    onPrepare: () => {},
    onCancel: () => {},
  }) }))
  assert.match(html, /结单申请信息/)
  assert.match(html, /跟单甲/)
  assert.match(html, /客户取消剩余数量/)
  assert.match(html, />拒绝申请<\/button>/)
  assert.doesNotMatch(html, />通过结单<\/button>/)
})

test('list request panel explains that the workflow remains unchanged while review is pending', () => {
  const html = renderToStaticMarkup(h(ImagePreviewProvider, { children: h(ProductionListActionFields, {
    detail: { ...baseDetail, status: '工费确认中', closeStatus: '已拒绝', closeReviewNote: '尾数未完成', actions: ['request_close'] },
    action: 'request_close',
    busy: false,
    files: [],
    onFiles: () => {},
    onPrepare: () => {},
    onCancel: () => {},
  }) }))
  assert.match(html, /审核通过前，生产流程保持当前环节不变/)
  assert.match(html, /上次结单申请已被拒绝：尾数未完成/)
  assert.match(html, />提交结单申请<\/button>/)
})
