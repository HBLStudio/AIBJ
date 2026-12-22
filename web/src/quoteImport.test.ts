import assert from 'node:assert/strict'
import test from 'node:test'
import { EXCEL_IMPORT_PARSE_TIMEOUT_MS, MAX_EXCEL_IMPORT_BYTES, MAX_EXCEL_IMPORT_UNCOMPRESSED_BYTES, MAX_IMAGE_UPLOAD_FILES, assertImageUploadFileCount, excelImportFileTooLargeMessage, imageTooManyMessage, multipartLimitError } from '../../shared/upload-limits'
import { MAX_QUOTE_PRODUCT_IMAGES } from './quoteProductImages'
import { bulkQuoteCreateConfirmMessage, limitDraftImages, MATERIAL_OPTIONS, normalizeMaterial, releaseProductImages, STYLE_OPTIONS } from './quoteImport'

test('new quote menus include all material and style table entries', () => {
  assert.equal(MATERIAL_OPTIONS.length, 12)
  assert.equal(STYLE_OPTIONS.length, 19)
  assert.ok(MATERIAL_OPTIONS.includes('裸石/珍珠/其他'))
  for (const style of ['项圈', '发夹', '脚链（链条+吊坠）', '素链-脚链', '裸石/珍珠/其他'] as const) {
    assert.ok(STYLE_OPTIONS.includes(style))
  }
})

test('keeps 合金 and only strips 银/金 suffixes from other materials', () => {
  assert.equal(normalizeMaterial('合金'), '合金')
  assert.equal(normalizeMaterial('不锈钢'), '不锈钢')
  assert.equal(normalizeMaterial('S925'), 'S925')
  assert.equal(normalizeMaterial('S925银'), 'S925')
  assert.equal(normalizeMaterial('18K金'), '18K')
  assert.equal(normalizeMaterial(' 14K金 '), '14K')
  assert.equal(normalizeMaterial('铜'), '铜')
  assert.equal(normalizeMaterial('PT900'), 'PT900')
  assert.equal(normalizeMaterial('PT950'), 'PT950')
  assert.equal(normalizeMaterial('未知'), '')
  assert.equal(normalizeMaterial(''), '')
})

test('excel import size limits match the relaxed client-side caps', () => {
  assert.equal(MAX_EXCEL_IMPORT_BYTES, 128 * 1024 * 1024)
  assert.equal(MAX_EXCEL_IMPORT_UNCOMPRESSED_BYTES, 256 * 1024 * 1024)
  assert.equal(EXCEL_IMPORT_PARSE_TIMEOUT_MS, 60_000)
  assert.equal(excelImportFileTooLargeMessage(), 'Excel 文件不能超过 128MB。')
})

test('rejects more than 100 upload images before the request is sent', () => {
  assert.equal(imageTooManyMessage(), '一次最多上传 100 张图片，请拆成多批后再提交。')
  assert.equal(multipartLimitError({ code: 'FST_FILES_LIMIT' }), 'image_too_many')
  assert.equal(multipartLimitError({ code: 'FST_REQ_FILE_TOO_LARGE' }), 'image_too_large')
  assert.equal(multipartLimitError({ code: 'ERR_STREAM_PREMATURE_CLOSE' }), null)
  assert.doesNotThrow(() => assertImageUploadFileCount(MAX_IMAGE_UPLOAD_FILES))
  assert.throws(
    () => assertImageUploadFileCount(MAX_IMAGE_UPLOAD_FILES + 1),
    (error: unknown) => error instanceof Error && error.message === imageTooManyMessage(),
  )
})

test('asks for confirmation before submitting many quotes at once', () => {
  assert.equal(bulkQuoteCreateConfirmMessage(9), null)
  assert.match(bulkQuoteCreateConfirmMessage(10) ?? '', /一次提交 10 条报价/)
  assert.match(bulkQuoteCreateConfirmMessage(56) ?? '', /一次提交 56 条报价/)
  assert.match(bulkQuoteCreateConfirmMessage(56) ?? '', /超时/)
})

test('limits draft images and reports truncation', () => {
  const files = [{ name: '1.png' }, { name: '2.png' }, { name: '3.png' }] as File[]
  assert.deepEqual(limitDraftImages(files, 2), { files: files.slice(0, 2), truncated: true })
  assert.deepEqual(limitDraftImages(files, 4), { files, truncated: false })
  const overCap = Array.from({ length: MAX_QUOTE_PRODUCT_IMAGES + 1 }, (_, index) => ({ name: `${index}.png` })) as File[]
  const limited = limitDraftImages(overCap, MAX_QUOTE_PRODUCT_IMAGES)
  assert.equal(limited.files.length, MAX_QUOTE_PRODUCT_IMAGES)
  assert.equal(limited.truncated, true)
  assert.equal(limitDraftImages(overCap.slice(0, 5), MAX_QUOTE_PRODUCT_IMAGES).truncated, false)
})

test('releases only local blob-backed draft images', () => {
  const originalRevoke = URL.revokeObjectURL
  const revoked: string[] = []
  URL.revokeObjectURL = (url: string) => { revoked.push(url) }
  try {
    releaseProductImages([
      {
        id: 'local',
        images: [{ id: 'blob', name: 'local.png', url: 'blob:local', file: {} as File }],
        customer: '',
        sku: '',
        productionRequirement: '',
        material: '',
        style: '',
        source: 'image',
      },
      {
        id: 'external',
        images: [
          { id: 'data', name: 'embedded.png', url: 'data:image/png;base64,abc' },
          { id: 'remote', name: 'remote.png', url: 'https://example.com/remote.png' },
        ],
        customer: '',
        sku: '',
        productionRequirement: '',
        material: '',
        style: '',
        source: 'excel',
      },
    ])
    assert.deepEqual(revoked, ['blob:local'])
  } finally {
    URL.revokeObjectURL = originalRevoke
  }
})
