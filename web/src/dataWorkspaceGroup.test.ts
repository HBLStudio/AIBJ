import assert from 'node:assert/strict'
import test from 'node:test'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import {
  dataWorkspaceActiveGroupFields,
  dataWorkspaceDisplayRows,
  dataWorkspaceGroupableColumns,
  dataWorkspaceGroupControlLabel,
  dataWorkspaceGroupedFillTargets,
  dataWorkspaceGroupLabel,
  dataWorkspaceGroupValue,
  isDataWorkspaceGroupableColumn,
  sanitizeDataWorkspaceGroupField,
} from './dataWorkspaceGroup'

function row(id: string, values: Record<string, string>): DataWorkspaceRow {
  return {
    id,
    businessId: id,
    feishuRecordId: null,
    sourceVersion: 1,
    syncStatus: 'synced',
    lastSyncError: null,
    values,
    images: [],
  }
}

test('image columns cannot be used for grouping', () => {
  assert.equal(isDataWorkspaceGroupableColumn('图片'), false)
  assert.equal(isDataWorkspaceGroupableColumn('实物图片'), false)
  assert.equal(isDataWorkspaceGroupableColumn('石头材质'), true)
  assert.equal(isDataWorkspaceGroupableColumn('重复判断'), false)
  assert.deepEqual(
    dataWorkspaceGroupableColumns(['石头ID', '重复判断', '石头材质', '图片', '颜色']),
    ['石头ID', '石头材质', '颜色'],
  )
  assert.equal(sanitizeDataWorkspaceGroupField('图片', ['石头ID', '图片', '颜色']), '')
  assert.equal(sanitizeDataWorkspaceGroupField('颜色', ['石头ID', '图片', '颜色']), '颜色')
  assert.equal(sanitizeDataWorkspaceGroupField('旧别名', ['石头ID', '颜色']), '')
})

test('empty group values use a blank key and 空 label', () => {
  assert.equal(dataWorkspaceGroupValue(row('1', { 颜色: '' }), '颜色'), '')
  assert.equal(dataWorkspaceGroupLabel(''), '空')
  assert.equal(dataWorkspaceGroupLabel('白色'), '白色')
})

test('groups loaded rows by field and can collapse a group', () => {
  const records = [
    row('a', { 商品名: '淡水珠', 单价: '8' }),
    row('b', { 商品名: '测试珍珠', 单价: '10' }),
    row('c', { 商品名: '淡水珠', 单价: '9' }),
  ]
  const expanded = dataWorkspaceDisplayRows(records, '商品名')
  assert.deepEqual(expanded.map((item) => item.kind === 'group' ? `g:${item.key}:${item.count}` : item.record.id), [
    'g:淡水珠:2',
    'a',
    'c',
    'g:测试珍珠:1',
    'b',
  ])
  const collapsed = dataWorkspaceDisplayRows(records, '商品名', new Set(['淡水珠']))
  assert.deepEqual(collapsed.map((item) => item.kind === 'group' ? `g:${item.key}` : item.record.id), [
    'g:淡水珠',
    'g:测试珍珠',
    'b',
  ])
  assert.deepEqual(
    dataWorkspaceDisplayRows(records, '').map((item) => item.kind === 'record' ? item.record.id : item.key),
    ['a', 'b', 'c'],
  )
})

test('selected duplicate columns form one group and override the manual field', () => {
  const records = [
    row('a', { 石头材质: '锆石', 石头形状: '圆形', 石头规格: '0.8' }),
    row('b', { 石头材质: '锆石', 石头形状: '圆形', 石头规格: '0.8' }),
    row('c', { 石头材质: '锆石', 石头形状: '方形', 石头规格: '7*7' }),
    row('d', { 石头材质: '锆石', 石头形状: '', 石头规格: '' }),
  ]
  assert.deepEqual(
    dataWorkspaceActiveGroupFields('颜色', ['石头材质', '石头形状', '石头规格']),
    ['石头材质', '石头形状', '石头规格'],
  )
  assert.deepEqual(dataWorkspaceActiveGroupFields('颜色', []), ['颜色'])
  assert.equal(dataWorkspaceGroupControlLabel(['石头材质', '石头形状']), '分组 · 2列')
  assert.equal(dataWorkspaceGroupControlLabel(['颜色']), '分组 · 颜色')
  assert.equal(dataWorkspaceGroupControlLabel([]), '分组')
  const rows = dataWorkspaceDisplayRows(records, ['石头材质', '石头形状', '石头规格'])
  assert.deepEqual(rows.map((item) => item.kind === 'group' ? `g:${item.parts.join('/')}:${item.count}` : item.record.id), [
    'g:锆石/圆形/0.8:2',
    'a',
    'b',
    'g:锆石/方形/7*7:1',
    'c',
    'g:锆石//:1',
    'd',
  ])
  const first = rows[0]
  assert.equal(first?.kind, 'group')
  if (first?.kind === 'group') assert.equal(dataWorkspaceGroupLabel(first.key), '锆石 / 圆形 / 0.8')
  const blank = rows.find((item) => item.kind === 'group' && item.parts[1] === '')
  assert.equal(blank?.kind, 'group')
  if (blank?.kind === 'group') assert.equal(dataWorkspaceGroupLabel(blank.key), '锆石 / 空 / 空')
})

test('grouped fill walks visible rows and skips group headers', () => {
  const records = [
    row('a', { 商品名: '淡水珠' }),
    row('b', { 商品名: '淡水珠' }),
    row('c', { 商品名: '测试珍珠' }),
  ]
  const rows = dataWorkspaceDisplayRows(records, '商品名')
  assert.deepEqual(
    dataWorkspaceGroupedFillTargets(rows, 1, 4, '商品名', '珍珠费表', '珍珠费ID', '淡水珠').map((item) => item.id),
    ['c'],
  )
})
