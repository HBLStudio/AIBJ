import assert from 'node:assert/strict'
import test from 'node:test'
import { buildLegacyQuoteComment, type LegacyCommentSource } from './legacy-quote-comment-source.js'
import { planExportComments } from './backfill-legacy-quote-export-comments.js'

const source: LegacyCommentSource = { recordId: 'old-record', versionId: '9114', quoterName: '旧报价员',
  approvedAt: '2026-09-04T07:25:50Z',
  reviewData: { 银价: '15.5', 倒模重量: '40', 版费: '450', 报价员备注: ['旧系统第一行', '第二行'].join(String.fromCharCode(10)) },
  frozenMetrics: { frozenAtApproval: true, silverPrice: '15.5', totalWeight: '40.00', procurementCost: '1399.555', versionFee: '450' } }

test('historical comment uses linked legacy frozen amounts, approval date and complete old remark', () => {
  assert.equal(buildLegacyQuoteComment(source), [
    '银价：15.5', '预估银重：40g', '采购成本：1399.555', '版费：450元不含样',
    '报价人：旧报价员', '报价日期：2026/09/04', '报价员备注：旧系统第一行', '第二行',
  ].join(String.fromCharCode(10)))
})

test('missing historical amounts stay missing and never use new prices or fabricate zero', () => {
  const body = buildLegacyQuoteComment({ ...source, frozenMetrics: null, approvedAt: null,
    reviewData: { 银价: '15.5', 倒模重量: '3.5', 半成品重量: '0.2', 版费: 0, 采购成本: 0 } })
  assert.match(body, /预估银重：3.7g/)
  assert.match(body, /采购成本：0/)
  assert.match(body, /版费：0元不含样/)
  assert.match(body, /报价日期：-/)
  assert.match(buildLegacyQuoteComment({ ...source, frozenMetrics: null }), /采购成本：-/)
  assert.throws(() => buildLegacyQuoteComment({ ...source, frozenMetrics: { frozenAtApproval: false } }), /not_frozen/)
})

test('comment plan keeps legacy amounts even when current quote has different silver, weight, amount and note', () => {
  const quote = { id: 'quote-id', feishu_record_id: 'new-id', status: 'quote_review', deleted_at: null,
    created_at: new Date(), author_union_id: 'on-quoter', quoter_user_name: '当前指派报价员',
    payload: { fields: { 旧系统ID: source.recordId, 银价: 13.5, 倒模重量: 30, 采购成本: 9999,
      报价员备注: '新系统备注', 报价员: [{ id: 'on-quoter', id_type: 'union_id' }] } } }
  const [comment] = planExportComments([quote], [{ quoteDetails: buildLegacyQuoteComment(source) }])
  assert.equal(comment!.authorName, '当前指派报价员')
  assert.match(comment!.body, /采购成本：1399.555/)
  assert.match(comment!.body, /预估银重：40g/)
  assert.match(comment!.body, /报价人：旧报价员/)
  assert.doesNotMatch(comment!.body, /13.5|9999|新系统备注/)
})
