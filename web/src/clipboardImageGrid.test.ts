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
