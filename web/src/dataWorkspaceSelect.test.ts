import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DATA_WORKSPACE_SELECT_TONES,
  dataWorkspaceSelectItemLabel,
  dataWorkspaceSelectItemValue,
  dataWorkspaceSelectItems,
  dataWorkspaceSelectTone,
  dataWorkspaceSelectToneIndex,
  isDataWorkspaceSelectAddItem,
} from './dataWorkspaceSelect'

test('colors the same option the same way and spreads different names', () => {
  assert.equal(dataWorkspaceSelectTone('S925'), dataWorkspaceSelectTone('S925'))
  assert.equal(dataWorkspaceSelectToneIndex('S925'), dataWorkspaceSelectToneIndex('S925'))
  assert.equal(
    DATA_WORKSPACE_SELECT_TONES[dataWorkspaceSelectToneIndex('S925')],
    dataWorkspaceSelectTone('S925'),
  )
  assert.notEqual(dataWorkspaceSelectToneIndex('S925'), dataWorkspaceSelectToneIndex('9K'))
})

test('distinguishes urgent and normal delivery with semantic colors', () => {
  assert.equal(dataWorkspaceSelectToneIndex('紧急'), 3)
  assert.equal(dataWorkspaceSelectToneIndex('正常交期'), 1)
  assert.equal(dataWorkspaceSelectTone('紧急'), 'bg-[#fde2e2] text-[#c02a26]')
  assert.equal(dataWorkspaceSelectTone('正常交期'), 'bg-[#d9f5d6] text-[#237b18]')
})

test('filters options and offers adding a new name', () => {
  const options = ['测试珍珠', '淡水珠']
  assert.deepEqual(dataWorkspaceSelectItems(options, '').filtered, options)
  assert.equal(dataWorkspaceSelectItems(options, '').canAdd, false)
  assert.deepEqual(dataWorkspaceSelectItems(options, '淡').filtered, ['淡水珠'])
  const adding = dataWorkspaceSelectItems(options, '  新珍珠  ')
  assert.equal(adding.canAdd, true)
  assert.equal(adding.trimmed, '新珍珠')
  assert.equal(adding.items.at(-1), '__add__:新珍珠')
  assert.equal(isDataWorkspaceSelectAddItem(adding.items.at(-1) ?? ''), true)
  assert.equal(dataWorkspaceSelectItemLabel(adding.items.at(-1) ?? '', '  新珍珠  '), '添加「新珍珠」')
  assert.equal(dataWorkspaceSelectItemValue(adding.items.at(-1) ?? '', '  新珍珠  '), '新珍珠')
  assert.equal(dataWorkspaceSelectItems(options, '测试珍珠').canAdd, false)
})
