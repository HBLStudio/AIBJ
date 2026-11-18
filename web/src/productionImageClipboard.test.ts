import assert from 'node:assert/strict'
import test from 'node:test'

async function parser() {
  const module = await import('./productionImageClipboard').catch(() => null)
  assert.ok(module, '生产图片剪贴板提取模块应存在')
  return module
}

test('standalone files remain one group in a sole source cell', async () => {
  const { resolveProductionImageClipboard } = await parser()
  const files = [new File(['a'], '甲.png', { type: 'image/png' }), new File(['b'], '乙.png', { type: 'image/png' })]
  const result = await resolveProductionImageClipboard({ text: '', html: '', files }, [['']])
  assert.deepEqual(result, { images: [{ row: 0, column: 0, files }], issues: [] })
})

test('one paste accepts exactly 1024MB and rejects the first extra byte without changing its target', async () => {
  const { resolveProductionImageClipboard } = await parser()
  const file = Object.defineProperty(new File(['x'], '原图.png', { type: 'image/png' }), 'size', { value: 1024 * 1024 * 1024 })
  const result = await resolveProductionImageClipboard({ text: '', html: '', files: [file] }, [['原图']])
  assert.equal(result.images[0]?.files[0], file)
  assert.deepEqual(result.issues, [])
  const exceeded = await resolveProductionImageClipboard({ text: '', html: '', files: [file, new File(['x'], '多余.png', { type: 'image/png' })] }, [['原图']])
  assert.deepEqual(exceeded.images, [])
  assert.match(exceeded.issues[0]!.reason, /1024MB.*保留原图/)
})

test('standalone files never get distributed over a multi-cell source grid', async () => {
  const { resolveProductionImageClipboard } = await parser()
  const files = [new File(['a'], 'image.png', { type: 'image/png' })]
  const result = await resolveProductionImageClipboard({ text: '\t\n\t', html: '', files }, [['', ''], ['', '']])
  assert.deepEqual(result.images, [])
  assert.deepEqual(result.issues.map(({ row, column }) => [row, column]), [[0, 0], [0, 1], [1, 0], [1, 1]])
  assert.ok(result.issues.every(({ reason }) => /无法确定.*单元格.*保留原图/.test(reason)))
})

test('standalone bitmap accompanying a text matrix is ignored instead of marking text cells as image issues', async () => {
  const { resolveProductionImageClipboard } = await parser()
  const file = new File(['bitmap'], '区域显示.png', { type: 'image/png' })
  const result = await resolveProductionImageClipboard({ text: '100\n测试\n....', html: '', files: [file] }, [['100'], ['测试'], ['....']])
  assert.deepEqual(result, { images: [], issues: [] })
})

test('file references match only one explicitly named real file, never bitmap count or order', async () => {
  const { productionClipboardReferencedFile: match } = await parser()
  const a = new File(['a'], '甲.png', { type: 'image/png' })
  const b = new File(['b'], 'image001.png', { type: 'image/png' })
  const bitmap = new File(['c'], 'image.png', { type: 'image/png' })
  assert.equal(match('file:///C:/临时/%E7%94%B2.png', [b, a]), a)
  assert.equal(match('C:\\临时\\甲.png', [a]), a)
  assert.equal(match('sheet.files/image001.png', [a, b]), b)
  assert.equal(match('cid:image001.png@01DABB', [a, b]), b)
  assert.equal(match('cid:unknown', [bitmap]), undefined)
  assert.equal(match('file:///C:/临时/image001.png', [bitmap]), undefined)
  assert.equal(match('file:///C:/临时/甲.png', [a, new File(['other'], '甲.png', { type: 'image/png' })]), undefined)
  assert.equal(match('https://other.invalid/甲.png', [a]), undefined)
  assert.equal(match('/api/production-workspace/a/images/甲.png', [a]), undefined)
  assert.equal(match('file:///C:/bad%ZZ.png', [a]), undefined)
})

test('only same-origin protected media routes and local blob URLs are fetchable', async () => {
  const { productionClipboardFetchUrl: url } = await parser()
  const origin = 'https://quote.example'
  assert.equal(url('/api/production-workspace/order/images/token', origin), origin + '/api/production-workspace/order/images/token')
  assert.equal(url(origin + '/api/quotes/q/images/t', origin), origin + '/api/quotes/q/images/t')
  assert.equal(url('blob:' + origin + '/id', origin), 'blob:' + origin + '/id')
  for (const value of ['https://other.invalid/api/quotes/q/images/t', '//other.invalid/api/quotes/q/images/t', '/api/auth/me', '/logo.png', 'javascript:alert(1)', 'blob:https://other.invalid/id', 'file:///C:/a.png', origin + '/api/quotes/q/images/a%2fb', origin + '/api/quotes/q/images/%2e%2e']) {
    assert.equal(url(value, origin), undefined, value)
  }
})

test('file limits fail the whole source cell and never mutate the supplied snapshot', async () => {
  const { resolveProductionImageClipboard } = await parser()
  for (const files of [
    [Object.defineProperty(new File(['x'], '大图.png', { type: 'image/png' }), 'size', { value: 1024 * 1024 * 1024 + 1 })],
    Array.from({ length: 11 }, (_, i) => new File(['a'], `${i}.png`, { type: 'image/png' })),
    [new File(['x'], '文档.txt', { type: 'text/plain' })],
    [new File([], '空图.png', { type: 'image/png' })],
  ]) {
    const cells = [['原图']]
    const result = await resolveProductionImageClipboard({ text: '', html: '', files }, cells)
    assert.deepEqual(result.images, [])
    assert.match(result.issues[0]!.reason, /保留原图/)
    assert.deepEqual(cells, [['原图']])
    assert.ok(files.length > 0)
  }
})

test('empty clipboard has no image replacement and HTML cannot silently fall back without a DOM parser', async () => {
  const { resolveProductionImageClipboard } = await parser()
  assert.deepEqual(await resolveProductionImageClipboard({ text: '\t', html: '', files: [] }, [['', '']]), { images: [], issues: [] })
  const result = await resolveProductionImageClipboard({ text: '', html: '<img src="file:///a.png">', files: [new File(['a'], 'a.png', { type: 'image/png' })] }, [['']])
  assert.deepEqual(result.images, [])
  assert.match(result.issues[0]!.reason, /浏览器.*解析.*保留原图/)
})

test('inline images allow character-set metadata while preserving exact decoded bytes', async () => {
  const { productionClipboardInlineFile: decode } = await parser()
  const file = decode('data:image/png;charset=utf-8;base64,AQID')
  assert.equal(file.type, 'image/png')
  assert.deepEqual(Array.from(new Uint8Array(await file.arrayBuffer())), [1, 2, 3])
})

test('inline empty and malformed payloads fail explicitly, and declared or streamed bytes remain capped', async () => {
  const { productionClipboardInlineFile: decode } = await parser()
  for (const value of ['data:image/png;base64,', 'data:image/png;base64,   ', 'data:image/png;base64,%%%', 'data:image/png;base64,A', 'data:image/png;base64,AQ=', 'data:image/png,%ZZ', 'data:text/plain;base64,AQID']) {
    assert.throws(() => decode(value), /图片|编码|格式/, value)
  }
  assert.throws(() => decode('data:image/png;base64,AQID', 2), /1024MB/)
  assert.throws(() => decode('data:image/png,%01%02%03', 2), /1024MB/)
  const bytes = await decode('data:image/png,%01%02%FF').arrayBuffer()
  assert.deepEqual(Array.from(new Uint8Array(bytes)), [1, 2, 255])
})
