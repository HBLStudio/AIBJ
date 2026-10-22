import assert from 'node:assert/strict'
import test from 'node:test'
import { RECOVERY, undoFields, assertCurrent, normalizeField } from './production-day-recovery.mjs'

const time = RECOVERY.start + 60000
const field = { field_id: 'text', field_name: '要求', type: 1 }
const change = (before, after) => ({ field_id: 'text', before, after })
const event = (rev, operator, before, after, at = time) => ({ rev, operator, create_time: at, field_changes: [change(before, after)] })
const history = items => ({ ok: true, data: { has_more: false, items } })

test('reverses all selected writes while keeping an earlier colleague edit', () => {
  const result = undoFields(history([
    event(4, '多维表格助手', '用户修改', '自动结果', time + 2),
    event(3, 'AIBJ2.0', '同事已改', '用户修改', time + 1),
    event(2, '林梨敏', '旧值', '同事已改', time - 1),
  ]), [field], [], true)
  assert.deepEqual(result.patch, { 要求: '同事已改' })
  assert.deepEqual(result.current, { 要求: '自动结果' })
  assert.deepEqual(result.revisions, [4, 3])
})

test('uses the earliest value across repeated changes and normalizes blank', () => {
  const result = undoFields(history([event(3, 'AIBJ2.0', '中间', '最终'), event(2, 'AIBJ2.0', '', '中间')]), [field], [])
  assert.equal(result.patch.要求, null)
  assert.equal(result.current.要求, '最终')
})

test('refuses incomplete history and a subsequent other-person edit', () => {
  assert.throws(() => undoFields({ ok: true, data: { has_more: true, items: [] } }, [field], []), /incomplete_history/)
  assert.throws(() => undoFields(history([event(3, '同事', '新', '后续', time + 1), event(2, 'AIBJ2.0', '旧', '新')]), [field], []), /later_other_actor/)
})

test('refuses conflict, unknown select option, formula writes and open_id', () => {
  assert.throws(() => assertCurrent({ 要求: '后来改的' }, { 要求: '预期' }, [field], []), /field_conflict/)
  assert.throws(() => normalizeField('opt_unknown', { type: 3 }, []), /missing_option/)
  assert.throws(() => undoFields(history([event(2, 'AIBJ2.0', '旧', '新')]), [{ ...field, type: 20 }], []), /non_writable_field/)
  assert.throws(() => normalizeField([{ id: 'ou_invalid' }], { type: 11 }, []), /union_id/)
})

test('resolves historical person names to unique union_id and attachments to original file tokens', () => {
  assert.deepEqual(normalizeField('原报价员', { type: 11 }, [{ name: '原报价员', feishu_union_id: 'on_original' }]), [{ id: 'on_original' }])
  assert.deepEqual(normalizeField([{ file_token: 'old-image', name: '旧图.png' }], { type: 17 }, []), [{ file_token: 'old-image' }])
  assert.throws(() => normalizeField('同名', { type: 11 }, [{ name: '同名' }, { name: '同名' }]), /ambiguous_person/)
})
