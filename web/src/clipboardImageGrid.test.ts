import assert from 'node:assert/strict'
import test from 'node:test'
import { clipboardImageFilesByCell, type ClipboardHtmlTable } from './clipboardImageGrid'

function dataTransfer(files: File[]): DataTransfer {
  return { files, items: [] } as unknown as DataTransfer
}

test('maps image files to copied source rows and columns without merging cells', () => {
  const files = [
    new File(['a'], 'row-1-left.png', { type: 'image/png' }),
    new File(['b'], 'row-1-right.png', { type: 'image/png' }),
    new File(['c'], 'row-2.png', { type: 'image/png' }),
  ]
  const table: ClipboardHtmlTable = {
    cells: [['', ''], ['', '']],
    imagePositions: [
      { row: 0, column: 0 }, { row: 0, column: 1 }, { row: 1, column: 0 },
    ],
  }
  const grid = clipboardImageFilesByCell(dataTransfer(files), table, 2, 2)
  assert.deepEqual(grid.map((row) => row.map((cell) => cell.map((file) => file.name))), [
    [['row-1-left.png'], ['row-1-right.png']], [['row-2.png'], []],
  ])
})

test('falls back to the copied rectangle when Excel omits image nodes from HTML', () => {
  const files = [
    new File(['a'], 'row-1.png', { type: 'image/png' }),
    new File(['b'], 'row-2.png', { type: 'image/png' }),
  ]
  const grid = clipboardImageFilesByCell(dataTransfer(files), null, 2, 1)
  assert.deepEqual(grid.map((row) => row.map((cell) => cell.map((file) => file.name))), [[['row-1.png']], [['row-2.png']]])
})

test('does not append flattened clipboard bitmaps when each HTML cell already has its own image', () => {
  const inlineFiles = Array.from({ length: 5 }, (_, index) => new File([`cell-${index}`], `cell-${index}.png`, { type: 'image/png' }))
  const flattenedFiles = [
    new File(['flattened-a'], 'clipboard-a.png', { type: 'image/png' }),
    new File(['flattened-b'], 'clipboard-b.png', { type: 'image/png' }),
  ]
  const table: ClipboardHtmlTable = {
    cells: inlineFiles.map(() => ['']),
    imagePositions: inlineFiles.map((inlineFile, row) => ({ row, column: 0, inlineFile })),
  }

  const grid = clipboardImageFilesByCell(dataTransfer(flattenedFiles), table, 5, 1)
  assert.deepEqual(grid.map((row) => row.map((cell) => cell.map((file) => file.name))), inlineFiles.map((file) => [[file.name]]))
})

test('only maps separate clipboard files when each unpositioned HTML image has a matching file', () => {
  const files = [new File(['first'], 'first.png', { type: 'image/png' })]
  const table: ClipboardHtmlTable = {
    cells: [[''], [''], ['']],
    imagePositions: [{ row: 0, column: 0 }, { row: 1, column: 0 }, { row: 2, column: 0 }],
  }

  const grid = clipboardImageFilesByCell(dataTransfer(files), table, 3, 1)
  assert.deepEqual(grid.map((row) => row.map((cell) => cell.map((file) => file.name))), [[[]], [[]], [[]]])
})

test('fills only HTML image cells without inline data when file count matches all image cells', () => {
  const inlineFile = new File(['inline'], 'inline.png', { type: 'image/png' })
  const files = [
    new File(['copy-1'], 'copy-1.png', { type: 'image/png' }),
    new File(['copy-2'], 'copy-2.png', { type: 'image/png' }),
    new File(['copy-3'], 'copy-3.png', { type: 'image/png' }),
  ]
  const table: ClipboardHtmlTable = {
    cells: [[''], [''], ['']],
    imagePositions: [{ row: 0, column: 0, inlineFile }, { row: 1, column: 0 }, { row: 2, column: 0 }],
  }

  const grid = clipboardImageFilesByCell(dataTransfer(files), table, 3, 1)
  assert.deepEqual(grid.map((row) => row.map((cell) => cell.map((file) => file.name))), [[['inline.png']], [['copy-2.png']], [['copy-3.png']]])
})
