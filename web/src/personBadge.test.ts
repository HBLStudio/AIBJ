import assert from 'node:assert/strict'
import test from 'node:test'
import { quoteReviewCountLabel, uniqueAssignees, uniquePeople } from './PersonBadge'

test('uniquePeople keeps one option per union_id', () => {
  assert.deepEqual(uniquePeople([
    { unionId: 'on_huang', name: '黄彬琳' },
    { unionId: 'on_huang', name: '黄彬琳' },
    { unionId: 'on_ling', name: '黄晓玲' },
  ]), [
    { unionId: 'on_huang', name: '黄彬琳' },
    { unionId: 'on_ling', name: '黄晓玲' },
  ])
})

test('uniquePeople also reads snake_case union_id', () => {
  assert.deepEqual(uniquePeople([
    { union_id: 'on_huang', name: '黄彬琳' },
    { union_id: 'on_huang', name: '黄彬琳' },
  ]), [
    { union_id: 'on_huang', name: '黄彬琳' },
  ])
})

test('uniqueAssignees keeps one row per person even with different union ids', () => {
  assert.deepEqual(uniqueAssignees([
    { unionId: 'on_wang', name: '王沈翔' },
    { unionId: 'on_huang_a', name: '黄彬琳', avatarUrl: '/a.png' },
    { unionId: 'on_huang_b', name: '黄彬琳', avatarUrl: '/b.png' },
    { unionId: 'on_ling', name: '黄晓玲' },
    { unionId: 'on_ling', name: '黄晓玲' },
  ]), [
    { unionId: 'on_wang', name: '王沈翔' },
    { unionId: 'on_huang_a', name: '黄彬琳', avatarUrl: '/a.png' },
    { unionId: 'on_ling', name: '黄晓玲' },
  ])
})

test('uniqueAssignees prefers the row that has a union_id when names collide', () => {
  assert.deepEqual(uniqueAssignees([
    { name: '黄彬琳' },
    { unionId: 'on_huang', name: '黄彬琳', avatarUrl: '/a.png' },
  ]), [
    { unionId: 'on_huang', name: '黄彬琳', avatarUrl: '/a.png' },
  ])
})

test('uniqueAssignees keeps the currently selected duplicate name', () => {
  assert.deepEqual(uniqueAssignees([
    { unionId: 'on_huang_a', name: '黄彬琳' },
    { unionId: 'on_huang_b', name: '黄彬琳' },
  ], ['on_huang_b']), [
    { unionId: 'on_huang_b', name: '黄彬琳' },
  ])
})

test('quoteReviewCountLabel shows a comparable in-review count', () => {
  assert.equal(quoteReviewCountLabel(4), '审核中 4')
  assert.equal(quoteReviewCountLabel(0), '审核中 0')
  assert.equal(quoteReviewCountLabel(undefined), '审核中 0')
  assert.equal(quoteReviewCountLabel(-1), '审核中 0')
})
