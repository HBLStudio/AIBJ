import assert from 'node:assert/strict'
import test from 'node:test'
import {
  urgentListAccentClass,
  urgentListRowClass,
  urgentListRowSelectedClass,
  urgentListRowTone,
} from './workspaceUrgentRow'

test('urgent rows use coral fill and left accent without inner border', () => {
  assert.match(urgentListRowClass, /bg-danger-surface/)
  assert.equal(urgentListRowClass.includes('inset'), false)
  assert.equal(urgentListRowClass.includes('shadow-'), false)
  assert.equal(urgentListRowSelectedClass.includes('inset'), false)
  assert.equal(urgentListRowSelectedClass.includes('shadow-'), false)
  assert.match(urgentListAccentClass, /border-l-\[3px\]/)
  assert.match(urgentListAccentClass, /#d46a54/)
})

test('selected urgent rows keep coral instead of the default green selection fill', () => {
  assert.equal(urgentListRowTone({ urgent: false, selected: true }), null)
  const selected = urgentListRowTone({ urgent: true, selected: true })
  assert.match(selected?.row ?? '', /#fde8e1/)
  assert.equal(selected?.row.includes('bg-brand-surface'), false)
  const idle = urgentListRowTone({ urgent: true, selected: false })
  assert.match(idle?.row ?? '', /bg-danger-surface/)
})
