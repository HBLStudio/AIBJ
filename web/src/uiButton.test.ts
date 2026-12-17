import assert from 'node:assert/strict'
import test from 'node:test'
import { uiButtonClass } from './UiButton'
import {
  LABOR_DETAIL_TOOLBAR_ORDER,
  LABOR_LIST_ACTION_ORDER,
  QUOTE_DETAIL_ACTION_ORDER,
  QUOTE_LIST_ACTION_ORDER,
  laborToolbarActionVariant,
  listBatchActionVariant,
} from './workspaceActionBar'

test('toolbar variants share height, radius and disabled cursor', () => {
  for (const variant of ['primary', 'secondary', 'warning', 'danger'] as const) {
    const className = uiButtonClass(variant)
    assert.match(className, /h-9/)
    assert.match(className, /rounded-control/)
    assert.match(className, /text-sm/)
    assert.match(className, /disabled:cursor-not-allowed/)
  }
})

test('primary is filled green; secondary, warning and danger stay outlined', () => {
  assert.match(uiButtonClass('primary'), /bg-brand/)
  assert.doesNotMatch(uiButtonClass('primary'), /(?:^|\s)border(?:\s|$)/)
  assert.match(uiButtonClass('secondary'), /(?:^|\s)border(?:\s|$)/)
  assert.match(uiButtonClass('secondary'), /bg-surface/)
  assert.match(uiButtonClass('warning'), /(?:^|\s)border(?:\s|$)/)
  assert.match(uiButtonClass('warning'), /text-warning/)
  assert.match(uiButtonClass('danger'), /(?:^|\s)border(?:\s|$)/)
  assert.match(uiButtonClass('danger'), /text-danger/)
})

test('list batch actions use outline except the create button on the right', () => {
  assert.equal(listBatchActionVariant('utility'), 'secondary')
  assert.equal(listBatchActionVariant('forward'), 'secondary')
  assert.equal(listBatchActionVariant('destructive'), 'danger')
  assert.equal(listBatchActionVariant('create'), 'primary')
})

test('detail forward actions are primary; save stays secondary', () => {
  assert.equal(laborToolbarActionVariant('save'), 'secondary')
  assert.equal(laborToolbarActionVariant('submit_review'), 'primary')
  assert.equal(laborToolbarActionVariant('urgent'), 'secondary')
  assert.equal(laborToolbarActionVariant('approve'), 'primary')
  assert.equal(laborToolbarActionVariant('return'), 'warning')
  assert.equal(laborToolbarActionVariant('return_to_follower'), 'warning')
  assert.equal(laborToolbarActionVariant('withdraw_review'), 'warning')
  assert.equal(laborToolbarActionVariant('withdraw_approval'), 'warning')
})

test('quote and labor lists share export → workspace action → forward → sync → destructive order', () => {
  assert.deepEqual([...QUOTE_LIST_ACTION_ORDER], ['export', 'order', 'submit', 'review', 'sync', 'copy', 'delete'])
  assert.deepEqual([...LABOR_LIST_ACTION_ORDER], ['export', 'edit', 'submit', 'urgent', 'approve', 'sync', 'return_to_follower', 'return', 'withdraw_review', 'withdraw_approval'])
})

test('detail toolbars put sync and save before the forward action, then returns and withdraws', () => {
  assert.deepEqual([...QUOTE_DETAIL_ACTION_ORDER], ['sync', 'save', 'workflow'])
  assert.deepEqual([...LABOR_DETAIL_TOOLBAR_ORDER], [
    'save',
    'submit_review',
    'urgent',
    'approve',
    'return_to_follower',
    'return',
    'withdraw_review',
    'withdraw_approval',
    'update_labor',
  ])
})
