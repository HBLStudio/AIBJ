import assert from 'node:assert/strict'
import test from 'node:test'
import { excelFileFromClipboard } from './excelClipboard'

function clipboard(files: File[] = [], itemFiles: File[] = []) {
  const items = itemFiles.map((file) => ({ kind: 'file', getAsFile: () => file }))
  return { files, items } as unknown as DataTransfer
}

test('uses a copied Excel file unchanged', () => {
  const file = new File([new Uint8Array([1, 2, 3])], 'orders.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  assert.equal(excelFileFromClipboard(clipboard([file])), file)
})

test('reads Excel files exposed through clipboard items', () => {
  const file = new File([new Uint8Array([1])], 'orders.xls')
  assert.equal(excelFileFromClipboard(clipboard([], [file])), file)
})

test('rejects cell data and non-Excel files with a file-specific message', () => {
  assert.throws(() => excelFileFromClipboard({ files: [], items: [], getData: () => 'SKU\t备注' } as unknown as DataTransfer), /没有 Excel 文件/)
  const file = new File(['image'], 'image.png', { type: 'image/png' })
  assert.throws(() => excelFileFromClipboard(clipboard([file])), /没有 Excel 文件/)
})

test('rejects oversized Excel files before handing them to a parser', () => {
  const file = new File([new Uint8Array(128 * 1024 * 1024 + 1)], 'large.xlsx')
  assert.throws(() => excelFileFromClipboard(clipboard([file])), /128MB/)
})
