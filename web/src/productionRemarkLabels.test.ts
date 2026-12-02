import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import type { QuoteComment } from './commentModel'
import type { ProductionDetail } from './productionWorkspaceTypes'

// The root test runner has no JSX setting; compile the actual components with the web configuration.
const ssr = register({ namespace: 'production-remark-labels', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { QueryClient, QueryClientProvider } = await ssr.import('@tanstack/react-query', import.meta.url) as typeof import('@tanstack/react-query')
const { CommentFeed } = await ssr.import('./CommentFeed.tsx', import.meta.url) as typeof import('./CommentFeed')
const { ImagePreviewProvider } = await ssr.import('./ImagePreview.tsx', import.meta.url) as typeof import('./ImagePreview')
const { ProductionAssignmentDetails } = await ssr.import('./ProductionAssignmentDetails.tsx', import.meta.url) as typeof import('./ProductionAssignmentDetails')
const { ProductionDetailProductInfo } = await ssr.import('./ProductionDetailProductInfo.tsx', import.meta.url) as typeof import('./ProductionDetailProductInfo')
const { ProductionOrderDialog } = await ssr.import('./ProductionOrderDialog.tsx', import.meta.url) as typeof import('./ProductionOrderDialog')
const { useProductionAssignmentDetails } = await ssr.import('./useProductionAssignmentDetails.ts', import.meta.url) as typeof import('./useProductionAssignmentDetails')

const noop = () => {}
const detail: ProductionDetail = {
  id: 'remark-order', feishuRecordId: null, sku: 'SKU-1', image: null,
  productionRequirements: '业务要求', createMethod: 'manual', createMethodLabel: '系统创建',
  orderType: '样品', status: '待指派跟单员', cadResult: null, sampleResult: null,
  shipped: null, voided: false, complete: false, handler: null, salesperson: null,
  createdAt: '2026-11-07T00:00:00.000Z', cadConfirmedAt: null, sampleConfirmedAt: null,
  sampleReturnedAt: null, remakeResult: null, voidStatus: null, urgency: null,
  remark: '原有生产备注', quoteDetails: null, syncStatus: null, payload: { remark: '原有生产备注' },
}

function Assignment() {
  const draft = useProductionAssignmentDetails(detail, true)
  return h(ProductionAssignmentDetails, { draft, detail, busy: false,
    fields: { orderType: null, urgency: null, quantity: null, handler: null, cad: null, productImages: null, mold: null, completed: 0, total: 0 },
    sku: '', onSkuChange: noop, productionRequirements: '', onProductionRequirementsChange: noop })
}

test('production comment panel renders the renamed remark and preserves other comment types', () => {
  const comments: QuoteComment[] = ['business_note', 'follower_note', 'quoter_note', 'supplier_note', 'private', 'general'].map((type) => ({
    id: type, authorName: '测试用户', authorUnionId: 'test-union', body: `${type}正文`,
    createdAt: '2026-11-07T00:00:00.000Z', attachments: [], mentions: [],
    commentType: type as QuoteComment['commentType'],
  }))
  for (const compact of [false, true]) {
    const html = renderToStaticMarkup(h(ImagePreviewProvider, { children: h(CommentFeed, { comments,
      viewerUnionId: null, canEdit: false, updatingCommentId: null, onEdit: noop, onWithdraw: noop, onPrivatize: noop,
      loading: false, loadFailed: false, feedback: null, remark: detail.remark, compact, children: null }) }))
    assert.match(html, /aria-label="生产单业务备注"/)
    assert.match(html, />生产单业务备注<\/h3>/)
    assert.match(html, /原有生产备注/)
    for (const label of ['生产单业务备注', '工费单跟单备注', '报价员备注', '供应商备注', '私密评论', 'general正文']) assert.ok(html.includes(label), label)
    assert.doesNotMatch(html, />生产单备注</)
  }
})

test('creation and assignment forms render the production business remark label', () => {
  for (const form of [h(ProductionOrderDialog, { quote: null, onClose: noop, onSubmit: async () => {} }), h(Assignment)]) {
    const html = renderToStaticMarkup(h(ImagePreviewProvider, { children: form }))
    assert.match(html, />生产单业务备注<textarea/)
    assert.doesNotMatch(html, />业务备注<textarea/)
  }
})

test('both assignment and subsequent production details display the unchanged remark value with the new label', () => {
  for (const status of ['待指派跟单员', '待确认供应商']) {
    const html = renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient(), children: h(ImagePreviewProvider, { children: h(ProductionDetailProductInfo, { detail: { ...detail, status },
      sku: '', productionRequirements: '', followerSku: '', followerRequirements: '',
      canSalesAct: false, canFollowAct: false, busy: false, onSkuChange: noop, onProductionRequirementsChange: noop,
      onFollowerSkuChange: noop, onFollowerRequirementsChange: noop }) }) }))
    assert.match(html, /生产单业务备注/)
    assert.match(html, /原有生产备注/)
    assert.doesNotMatch(html, />业务备注</)
  }
})
