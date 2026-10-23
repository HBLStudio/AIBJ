import assert from 'node:assert/strict'
import test from 'node:test'
import { assertExistingComment, planExportComments, SOURCE_KEY } from './backfill-legacy-quote-export-comments.js'

type Target = Parameters<typeof planExportComments>[0][number]
const quote: Target = {
  id: '00000000-0000-4000-8000-000000000001', feishu_record_id: 'rec-test',
  status: 'quote_review', deleted_at: null, created_at: new Date('2026-09-09T00:00:00Z'),
  author_union_id: 'on-quoter', quoter_user_name: '报价员甲',
  payload: { fields: { 旧系统ID: 'rec-old', 材质: 'S925', 银价: 15,
    报价员: [{ id: 'on-quoter', id_type: 'union_id', name: '报价员甲' }] } },
}

test('plans one general comment per quote and preserves the complete export text', () => {
  const body = ['银价：15', '采购成本：0', '报价人：报价员甲', '报价员备注：第一行', '第二行'].join(String.fromCharCode(10))
  const result = planExportComments([quote], [{ quoteDetails: body }])
  assert.equal(result.length, 1)
  assert.equal(result[0]!.body, body)
  assert.equal(result[0]!.authorUnionId, 'on-quoter')
  assert.equal(result[0]!.authorName, '报价员甲')
  assert.equal(result[0]!.commentType, 'general')
  assert.equal(result[0]!.sourceKey, SOURCE_KEY)
  assert.notEqual(SOURCE_KEY, 'legacy_quote_details')
})

test('rejects approved, deleted and non-legacy quotes', () => {
  for (const invalid of [
    { ...quote, status: 'approved' }, { ...quote, deleted_at: new Date() },
    { ...quote, payload: { fields: { 旧系统ID: ' ' } } },
  ]) assert.throws(() => planExportComments([invalid], [{ quoteDetails: '正文' }]), /ineligible_quote/)
})

test('requires the assigned quoter union_id and matching local user', () => {
  for (const invalid of [
    { ...quote, author_union_id: null }, { ...quote, author_union_id: 'on-another' },
    { ...quote, quoter_user_name: ' ' },
    { ...quote, payload: { fields: { 旧系统ID: 'rec-old', 报价员: [{ id: 'ou_open' }] } } },
  ]) assert.throws(() => planExportComments([invalid], [{ quoteDetails: '正文' }]), /assigned_quoter_missing/)
})

test('rejects mismatched or empty export rows', () => {
  assert.deepEqual(planExportComments([], []), [])
  assert.throws(() => planExportComments([quote], []), /export_row_count_mismatch/)
  assert.throws(() => planExportComments([quote], [{ quoteDetails: ' ' }]), /export_details_empty/)
})

test('reruns accept matching comments and reject changed content, author or permissions', () => {
  const expected = planExportComments([quote], [{ quoteDetails: '正文' }])[0]!
  const actual = { author_union_id: expected.authorUnionId, author_name: expected.authorName,
    body: expected.body, comment_type: 'general', withdrawn_at: null, approval_action: null }
  assert.doesNotThrow(() => assertExistingComment(actual, expected))
  for (const patch of [{ body: '已修改' }, { author_union_id: 'on-other' }, { author_name: '别人' },
    { comment_type: 'private' }, { withdrawn_at: new Date() }, { approval_action: 'approve' }]) {
    assert.throws(() => assertExistingComment({ ...actual, ...patch }, expected))
  }
})
