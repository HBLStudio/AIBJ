import assert from 'node:assert/strict'
import test from 'node:test'
import { statusBadgeTone } from './StatusBadge'

test('quote business statuses use distinct badge colors', () => {
  const tones = ['业务确认', '报价审核', '审核通过', '退回业务'].map((status) => statusBadgeTone(status).wrap)
  assert.equal(new Set(tones).size, 4)
  assert.match(statusBadgeTone('业务确认').wrap, /#2d6a7e/)
  assert.match(statusBadgeTone('报价审核').wrap, /#8a5b13/)
  assert.match(statusBadgeTone('审核通过').wrap, /#087f68/)
  assert.match(statusBadgeTone('退回业务').wrap, /#a94a36/)
})

test('labor statuses use distinct badge colors', () => {
  const tones = ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单'].map((status) => statusBadgeTone(status).wrap)
  assert.equal(new Set(tones).size, 5)
  assert.match(statusBadgeTone('报价处理').wrap, /#2d6a7e/)
  assert.match(statusBadgeTone('老板审核').wrap, /#8a5b13/)
  assert.match(statusBadgeTone('退回报价').wrap, /#a94a36/)
  assert.match(statusBadgeTone('退回跟单').wrap, /#6844a3/)
})

test('unknown status keeps the review tone', () => {
  assert.deepEqual(statusBadgeTone('未知状态'), statusBadgeTone('报价审核'))
})

test('contract statuses use distinct badge colors', () => {
  const tones = ['未下发', '已下发', '已变更', '已撤回'].map((status) => statusBadgeTone(status).wrap)
  assert.equal(new Set(tones).size, 3)
  assert.match(statusBadgeTone('未下发').wrap, /#8a5b13/)
  assert.match(statusBadgeTone('已下发').wrap, /#087f68/)
  assert.match(statusBadgeTone('已变更').wrap, /#2d6a7e/)
  assert.match(statusBadgeTone('已撤回').wrap, /#8a5b13/)
})
