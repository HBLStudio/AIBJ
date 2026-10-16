import assert from 'node:assert/strict'
import test from 'node:test'
import {
  dataWorkspaceCellImages,
  dataWorkspaceImageIds,
  planDataWorkspaceImageAdd,
  planDataWorkspaceImageDelete,
  planDataWorkspaceImageReplace,
  resolveCreateDialogImagePasteColumn,
  resolveDataWorkspaceImagePasteTarget,
} from './dataWorkspaceImages'

const png = (name: string) => new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' })
const images = [
  { url: '/a.png', name: 'A', id: 'asset:a', label: '图片' },
  { url: '/b.png', name: 'B', id: 'token:b', label: '图片' },
]

test('requires every visible reference image to have a stable id before editing', () => {
  assert.deepEqual(dataWorkspaceImageIds(images), ['asset:a', 'token:b'])
  assert.equal(dataWorkspaceImageIds([{ url: '/a.png', name: 'A', label: '图片' }]), null)
})

test('plans append, replace and deleting the last reference image', () => {
  const added = planDataWorkspaceImageAdd(images, [png('c.png')])
  assert.ok(!('error' in added))
  if (!('error' in added)) {
    assert.deepEqual(added.keepIds, ['asset:a', 'token:b'])
    assert.deepEqual(added.insertAt, [2])
  }

  const replaced = planDataWorkspaceImageReplace(images, 0, png('new.png'))
  assert.ok(!('error' in replaced))
  if (!('error' in replaced)) {
    assert.deepEqual(replaced.keepIds, ['token:b'])
    assert.deepEqual(replaced.insertAt, [0])
  }

  const deleted = planDataWorkspaceImageDelete(images, 0)
  assert.ok(!('error' in deleted))
  if (!('error' in deleted)) {
    assert.deepEqual(deleted.keepIds, ['token:b'])
    assert.deepEqual(deleted.insertAt, [])
  }

  const last = planDataWorkspaceImageDelete([images[0]!], 0)
  assert.ok(!('error' in last))
  if (!('error' in last)) assert.deepEqual(last.keepIds, [])
})

test('rejects non-image files before building a reference upload plan', () => {
  const plan = planDataWorkspaceImageAdd(images, [new File([new Uint8Array([1])], 'notes.txt', { type: 'text/plain' })])
  assert.ok('error' in plan)
  if ('error' in plan) assert.equal(plan.error, '图片格式不支持，请重新选择图片。')
})

test('matches images by column label and falls back to any image field', () => {
  const record = {
    images: [
      { url: '/a.png', name: 'A', id: 'asset:a', label: '图片' },
      { url: '/logo.png', name: 'Logo', id: 'asset:logo', label: 'LOGO图' },
    ],
  }
  assert.deepEqual(dataWorkspaceCellImages(record, '图片').map((item) => item.id), ['asset:a'])
  assert.deepEqual(dataWorkspaceCellImages(record, '产品图片').map((item) => item.id), ['asset:a'])
  assert.equal(dataWorkspaceCellImages(record, '单价').length, 0)
})

test('routes clipboard paste to the hovered image cell, else the selected one', () => {
  const hovered = { recordId: 'row-2', column: '图片' }
  const selected = { recordId: 'row-1', column: '图片' }
  assert.deepEqual(resolveDataWorkspaceImagePasteTarget(hovered, selected), hovered)
  assert.deepEqual(resolveDataWorkspaceImagePasteTarget(null, selected), selected)
  assert.equal(resolveDataWorkspaceImagePasteTarget(null, { recordId: 'row-1', column: '单价' }), null)
  assert.equal(resolveDataWorkspaceImagePasteTarget({ recordId: 'row-2', column: '单价' }, selected), selected)
  assert.equal(resolveDataWorkspaceImagePasteTarget(null, null), null)
})

test('create dialog paste uses hovered image column, else the first image field', () => {
  assert.equal(resolveCreateDialogImagePasteColumn('LOGO图', ['图片', 'LOGO图']), 'LOGO图')
  assert.equal(resolveCreateDialogImagePasteColumn(null, ['图片', 'LOGO图']), '图片')
  assert.equal(resolveCreateDialogImagePasteColumn('单价', ['图片']), '图片')
  assert.equal(resolveCreateDialogImagePasteColumn(null, []), null)
})
