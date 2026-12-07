import assert from 'node:assert/strict'
import test from 'node:test'
import { statusBadgeTone } from './StatusBadge'

test('quote business statuses use distinct badge colors', () => {
  const tones = ['业务确认', '报价审核', '审核通过', '退回业务'].map((status) => statusBadgeTone(status).wrap)
  assert.equal(new Set(tones).size, 4)
  assert.match(statusBadgeTone('业务确认').wrap, /#2d6a7e/)
  assert.match(statusBadgeTone('报价审核').wrap, /#8a5b13/)
  assert.match(statusBadgeTone('审核通过').wrap, /(^|\s)text-brand(\s|$)/)
  assert.match(statusBadgeTone('退回业务').wrap, /warning-surface/)
})

test('labor return statuses share the warning color', () => {
  const tones = ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单'].map((status) => statusBadgeTone(status).wrap)
  assert.equal(new Set(tones).size, 4)
  assert.match(statusBadgeTone('报价处理').wrap, /#2d6a7e/)
  assert.match(statusBadgeTone('老板审核').wrap, /#8a5b13/)
  assert.match(statusBadgeTone('退回报价').wrap, /warning-surface/)
  assert.match(statusBadgeTone('退回跟单').wrap, /warning-surface/)
})

test('unknown status keeps the review tone', () => {
  assert.deepEqual(statusBadgeTone('未知状态'), statusBadgeTone('报价审核'))
})

test('voided status uses the danger tone', () => {
  assert.match(statusBadgeTone('已作废').wrap, /danger-surface/)
  assert.match(statusBadgeTone('已作废').dot, /danger/)
})

test('contract statuses use distinct badge colors', () => {
  const tones = ['未下发', '已下发', '已变更', '已撤回'].map((status) => statusBadgeTone(status).wrap)
  assert.equal(new Set(tones).size, 4)
  assert.match(statusBadgeTone('未下发').wrap, /#8a5b13/)
  assert.match(statusBadgeTone('已下发').wrap, /(^|\s)text-brand(\s|$)/)
  assert.match(statusBadgeTone('已变更').wrap, /#2d6a7e/)
  assert.match(statusBadgeTone('已撤回').wrap, /warning-surface/)
})
