import assert from 'node:assert/strict'
import test from 'node:test'
import { commentTypeTag, composerCommentTypeOptions } from './commentTypeTags'

test('maps persisted comment types to visible tags', () => {
  assert.deepEqual(commentTypeTag('quoter_note'), { label: '报价员备注', className: 'border-[#c9b7e9] bg-[#f6f1ff] text-[#6844a3]' })
  assert.deepEqual(commentTypeTag('supplier_note'), { label: '供应商备注', className: 'border-[#8ec9b6] bg-[#eef8f3] text-[#1f6f5a]' })
  assert.equal(commentTypeTag('private')?.label, '私密评论')
  assert.equal(commentTypeTag('business_note')?.label, '生产单业务备注')
  assert.equal(commentTypeTag(undefined, 'business_note')?.label, '生产单业务备注')
  assert.equal(commentTypeTag('follower_note')?.label, '工费单跟单备注')
  assert.equal(commentTypeTag(undefined, 'follower_note')?.label, '工费单跟单备注')
  assert.equal(commentTypeTag('general'), null)
})

test('composer type options default to ordinary comments and always include private', () => {
  assert.deepEqual(composerCommentTypeOptions(false).map((item) => item.value), ['general', 'private'])
  assert.deepEqual(composerCommentTypeOptions(true).map((item) => item.value), ['general', 'quoter_note', 'supplier_note', 'private'])
})
