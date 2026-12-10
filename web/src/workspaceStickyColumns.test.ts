import assert from 'node:assert/strict'
import test from 'node:test'
import {
  WORKSPACE_CHECKBOX_COL_WIDTH,
  WORKSPACE_INDEX_COL_WIDTH,
  isWorkspaceFrozenDataColumn,
  pinWorkspaceFrozenColumns,
  workspaceFrozenColumnLefts,
  workspaceStickyClass,
  workspaceStickyStyle,
  workspaceStickyTone,
} from './workspaceStickyColumns'

test('pins image and materialStyle to the left while keeping their relative order', () => {
  assert.deepEqual(
    pinWorkspaceFrozenColumns(['description', 'materialStyle', 'customer', 'image', 'status']),
    ['materialStyle', 'image', 'description', 'customer', 'status'],
  )
  assert.deepEqual(
    pinWorkspaceFrozenColumns(['image', 'sku', 'status'], ['sku', 'image']),
    ['sku', 'image', 'status'],
  )
  assert.deepEqual(pinWorkspaceFrozenColumns(['customer', 'status']), ['customer', 'status'])
  assert.equal(isWorkspaceFrozenDataColumn('image'), true)
  assert.equal(isWorkspaceFrozenDataColumn('materialStyle'), true)
  assert.equal(isWorkspaceFrozenDataColumn('description'), false)
})

test('places frozen left offsets after the checkbox and index columns', () => {
  const { lefts, lastFrozenId } = workspaceFrozenColumnLefts(
    ['image', 'materialStyle', 'description'],
    (id) => id === 'image' ? 132 : id === 'materialStyle' ? 176 : 300,
  )
  assert.equal(lefts.get('__checkbox'), 0)
  assert.equal(lefts.get('__index'), WORKSPACE_CHECKBOX_COL_WIDTH)
  assert.equal(lefts.get('image'), WORKSPACE_CHECKBOX_COL_WIDTH + WORKSPACE_INDEX_COL_WIDTH)
  assert.equal(lefts.get('materialStyle'), WORKSPACE_CHECKBOX_COL_WIDTH + WORKSPACE_INDEX_COL_WIDTH + 132)
  assert.equal(lastFrozenId, 'materialStyle')
  assert.equal(lefts.has('description'), false)
})

test('keeps checkbox and index frozen when image and materialStyle are hidden', () => {
  const { lefts, lastFrozenId } = workspaceFrozenColumnLefts(['description'], () => 300)
  assert.deepEqual([...lefts.keys()], ['__checkbox', '__index'])
  assert.equal(lastFrozenId, '__index')
})

test('calculates frozen offsets without a checkbox column', () => {
  const { lefts, lastFrozenId } = workspaceFrozenColumnLefts(['sku', 'image', 'businessSku', 'followerSku', 'status'], (id) => id === 'sku' ? 160 : 88, ['sku', 'image'], false)
  assert.equal(lefts.get('__index'), 0)
  assert.equal(lefts.get('sku'), 52)
  assert.equal(lefts.get('image'), 212)
  assert.equal(lastFrozenId, 'image')
  assert.equal(lefts.has('businessSku'), false)
  assert.equal(lefts.has('followerSku'), false)
})

test('sticky classes cover header, last frozen edge and selected fill', () => {
  assert.match(workspaceStickyClass({ header: true, last: true }), /sticky/)
  assert.match(workspaceStickyClass({ header: true, last: true }), /top-0/)
  assert.match(workspaceStickyClass({ header: true, last: true }), /z-\[5\]/)
  assert.match(workspaceStickyClass({ header: true, last: true }), /shadow-\[1px_0_0_var\(--color-border\),/)
  assert.match(workspaceStickyClass({ tone: 'selected' }), /bg-brand-surface/)
  assert.doesNotMatch(workspaceStickyClass({ tone: 'selected' }), /bg-[^ ]+\//)
  assert.match(workspaceStickyClass({ tone: 'withdrawn' }), /bg-\[#fffaf3\]/)
  assert.match(workspaceStickyClass({ tone: 'urgent' }), /bg-danger-surface/)
  assert.match(workspaceStickyClass({ tone: 'urgentSelected' }), /bg-\[#fde8e1\]/)
  assert.equal(workspaceStickyTone({ withdrawn: true }), 'withdrawn')
  assert.equal(workspaceStickyTone({ withdrawn: true, selected: true }), 'selected')
  assert.equal(workspaceStickyTone({ urgent: true }), 'urgent')
  assert.equal(workspaceStickyTone({ urgent: true, selected: true }), 'urgentSelected')
  assert.equal(workspaceStickyTone({ recognizing: true, urgent: true }), 'recognizing')
  assert.deepEqual(workspaceStickyStyle(96), { left: 96 })
  assert.equal(workspaceStickyStyle(undefined), undefined)
})
