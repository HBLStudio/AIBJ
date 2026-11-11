import { expect, test, type Page } from '@playwright/test'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII='

async function extract(page: Page, html: string, options: { cells?: string[][]; files?: string[] } = {}) {
  return page.evaluate(async ({ html, options }) => {
    const path = '/src/productionImageClipboard.ts'
    const module = await import(path).catch(() => null)
    if (!module) return { images: [], issues: [], moduleMissing: true }
    const dataPath = '/src/productionClipboardData.ts'
    const { parseProductionClipboardData } = await import(dataPath)
    const files = (options.files ?? []).map((name) => new File(['bytes-' + name], name, { type: 'image/png' }))
    const cells = options.cells ?? parseProductionClipboardData('', html).cells
    const result = await module.resolveProductionImageClipboard({ text: '', html, files }, cells)
    return {
      ...result,
      images: await Promise.all(result.images.map(async (image: { row: number; column: number; files: File[] }) => ({
        row: image.row, column: image.column,
        files: await Promise.all(image.files.map(async (file) => ({ name: file.name, size: file.size, type: file.type, bytes: Array.from(new Uint8Array(await file.arrayBuffer())) }))),
      }))),
    }
  }, { html, options })
}

test.beforeEach(async ({ page }) => {
  await page.route('**/__production_image_parser_test__', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }))
  await page.goto('/__production_image_parser_test__')
})

test('merged occupied positions and empty cells align with the existing production matrix parser', async ({ page }) => {
  const result = await extract(page, `<table><tr><td rowspan="2">SKU</td><td></td><td><img src="${png}"></td></tr><tr><td colspan="2"></td></tr><tr><td></td><td></td><td><img src="${png}"><img src="${png}"></td></tr></table>`)
  expect(result.images.map(({ row, column, files }) => [row, column, files.length])).toEqual([[0, 2, 1], [2, 2, 2]])
  expect(result.issues).toEqual([])
})

test('cross-row image merges are rejected at every occupied position, while other cells remain aligned', async ({ page }) => {
  const result = await extract(page, `<table><tr><td rowspan="2"><img src="${png}"></td><td></td></tr><tr><td><img src="${png}"></td></tr></table>`)
  expect(result.images.map(({ row, column }) => [row, column])).toEqual([[1, 1]])
  expect(result.issues.map(({ row, column }) => [row, column])).toEqual([[0, 0], [1, 0]])
  expect(result.issues.every(({ reason }) => /合并.*多行.*保留原图/.test(reason))).toBe(true)
})

test('rowspan zero, absent rows and blank columns keep their occupied source positions', async ({ page }) => {
  const result = await extract(page, `<table><tr><td rowspan="0">A</td><td></td></tr><tr><td><img src="${png}"></td></tr></table>`)
  expect(result.images.map(({ row, column }) => [row, column])).toEqual([[1, 1]])
  expect(result.issues).toEqual([])
})

test('Office conditional VML and explicitly linked fallback are one picture; actual same-cell pictures stay grouped', async ({ page }) => {
  const result = await extract(page, `<table><tr><td><!--[if gte vml 1]><v:shape id="_x0000_s1"><v:imagedata src="file:///tmp/a.png"/></v:shape><![endif]--><![if !vml]><img v:shapes="_x0000_s1" src="${png}"><![endif]><img src="${png}"></td></tr></table>`)
  expect(result.images.map(({ files }) => files.length)).toEqual([2])
  expect(result.issues).toEqual([])
  const mirrored = await extract(page, `<table><tr><td><v:imagedata src="${png}"></v:imagedata><img src="${png}"></td></tr></table>`)
  expect(mirrored.images[0]!.files).toHaveLength(1)
})

test('local and cid references use unique filenames even when actual files are in reversed order', async ({ page }) => {
  const result = await extract(page, '<table><tr><td><img src="file:///tmp/a.png"><img src="cid:b.png@123"></td><td><img src="sheet.files/c.png"></td></tr></table>', { files: ['c.png', 'b.png', 'a.png'] })
  expect(result.images.map(({ files }) => files.map(({ name }) => name))).toEqual([['a.png', 'b.png'], ['c.png']])
  expect(result.issues).toEqual([])
  const unknown = await extract(page, '<table><tr><td><img src="file:///tmp/a.png"></td><td><img src="file:///tmp/b.png"></td></tr></table>', { files: ['image.png', 'other.png'] })
  expect(unknown.images).toEqual([])
  expect(unknown.issues).toHaveLength(2)
  expect(unknown.issues.every(({ reason }) => /明确对应.*从原Excel读取图片.*保留原图/.test(reason))).toBe(true)
})

test('partial failures, invalid inline data and embedded objects never produce a partial replacement', async ({ page }) => {
  const result = await extract(page, `<table><tr><td><img src="${png}"><img src="file:///tmp/missing.png"></td><td><object data="something"></object></td><td><svg><image href="${png}"/></svg></td><td><img src="data:image/png;base64,%%%"></td><td><img></td><td><img src="data:image/png;base64,"></td></tr></table>`)
  expect(result.images).toEqual([])
  expect(result.issues.map(({ column }) => column)).toEqual([0, 1, 2, 3, 4, 5])
  expect(result.issues.every(({ reason }) => /保留原图/.test(reason))).toBe(true)
})

test('a flattened standalone bitmap cannot be spread over empty HTML cells', async ({ page }) => {
  const result = await extract(page, '<table><tr><td></td><td></td></tr></table>', { files: ['image.png'] })
  expect(result.images).toEqual([])
  expect(result.issues).toHaveLength(2)
  const single = await extract(page, '<p>图片</p>', { cells: [['']], files: ['a.png', 'b.png'] })
  expect(single.images.map(({ files }) => files.length)).toEqual([2])
})

test('source dimension mismatches, nested tables and unpositioned outside objects protect all cells', async ({ page }) => {
  for (const html of [
    `<table><tr><td><img src="${png}"></td><td></td></tr></table>`,
    `<table><tr><td><table><tr><td><img src="${png}"></td></tr></table></td></tr></table>`,
    `<table><tr><td><img src="${png}"></td></tr></table><img src="${png}">`,
  ]) {
    const result = await extract(page, html, { cells: [['']] })
    expect(result.images).toEqual([])
    expect(result.issues.length).toBeGreaterThan(0)
    expect(result.issues.every(({ reason }) => /保留原图/.test(reason))).toBe(true)
  }
})

test('same-origin protected images and browser blob URLs fetch safely; outside URLs never fetch', async ({ page }) => {
  let protectedReads = 0
  let deniedReads = 0
  await page.route('**/api/production-workspace/order/images/token', async (route) => {
    protectedReads++
    await route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(png.split(',')[1]!, 'base64') })
  })
  await page.route('https://outside.invalid/**', async (route) => { deniedReads++; await route.abort() })
  const good = await extract(page, '<table><tr><td><img src="/api/production-workspace/order/images/token"></td></tr></table>')
  expect(good.images).toHaveLength(1)
  expect(good.issues).toEqual([])
  expect(protectedReads).toBe(1)
  const outside = await extract(page, '<table><tr><td><img src="https://outside.invalid/a.png"></td><td><img src="/api/auth/me"></td></tr></table>')
  expect(outside.images).toEqual([])
  expect(outside.issues).toHaveLength(2)
  expect(deniedReads).toBe(0)
  const blob = await page.evaluate(async () => {
    const path = '/src/productionImageClipboard.ts'
    const { resolveProductionImageClipboard } = await import(path)
    const url = URL.createObjectURL(new Blob(['blob-image'], { type: 'image/png' }))
    try {
      const result = await resolveProductionImageClipboard({ text: '', html: `<img src="${url}">`, files: [] }, [['']])
      return { size: result.images[0]?.files[0]?.size, issues: result.issues }
    } finally { URL.revokeObjectURL(url) }
  })
  expect(blob).toEqual({ size: 10, issues: [] })
})

test('permission errors, redirects, nonimages and over-cap responses preserve originals', async ({ page }) => {
  for (const [id, status, type, body, headers] of [
    ['expired', 401, 'application/json', '{}', {}],
    ['denied', 403, 'application/json', '{}', {}],
    ['gone', 404, 'application/json', '{}', {}],
    ['redirect', 302, 'text/plain', '', { location: 'https://outside.invalid/image.png' }],
    ['text', 200, 'text/html', '<html>login</html>', {}],
    ['huge', 200, 'image/png', 'x', { 'content-length': String(16 * 1024 * 1024 + 1) }],
  ] as const) {
    await page.route(`**/api/quotes/q/images/${id}`, (route) => route.fulfill({ status, contentType: type, body, headers }))
    const result = await extract(page, `<img src="/api/quotes/q/images/${id}">`, { cells: [['']] })
    expect(result.images, id).toEqual([])
    expect(result.issues[0]?.reason, id).toMatch(/保留原图/)
    if (id === 'expired') expect(result.issues[0]!.reason).toContain('登录')
    if (id === 'denied') expect(result.issues[0]!.reason).toContain('权限')
    if (id === 'huge') expect(result.issues[0]!.reason).toContain('16MB')
  }
})

test('percent-encoded inline images are supported and unknown paths do not use detached bitmap files', async ({ page }) => {
  const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><text>中文</text></svg>')
  const good = await extract(page, `<img src="${svg}">`, { cells: [['']] })
  expect(good.images[0]?.files[0]?.type).toBe('image/svg+xml')
  expect(good.issues).toEqual([])
  const bad = await extract(page, '<img src="C:\\missing\\unavailable.png">', { cells: [['']], files: ['image.png'] })
  expect(bad.images).toEqual([])
  expect(bad.issues[0]!.reason).toMatch(/明确对应.*从原Excel读取图片.*保留原图/)
})

test('large valid inline data decodes without recursive regex limits and empty decoded data stays rejected', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/src/productionImageClipboard.ts'
    const { resolveProductionImageClipboard } = await import(path)
    const size = 1024 * 1024
    const html = `<img src="data:image/png;base64,${btoa('a'.repeat(size))}">`
    const good = await resolveProductionImageClipboard({ text: '', html, files: [] }, [['']])
    const empty = await resolveProductionImageClipboard({ text: '', html: '<img src="data:image/png;base64,   ">', files: [] }, [['']])
    return { size: good.images[0]?.files[0]?.size, issues: good.issues, empty }
  })
  expect(result.size).toBe(1024 * 1024)
  expect(result.issues).toEqual([])
  expect(result.empty.images).toEqual([])
  expect(result.empty.issues[0]?.reason).toMatch(/保留原图/)
})

test('streaming images without content length stop at the byte cap and cancel the reader', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/src/productionImageClipboard.ts'
    const { resolveProductionImageClipboard } = await import(path)
    const original = window.fetch
    let canceled = false
    let pulls = 0
    window.fetch = async () => new Response(new ReadableStream<Uint8Array>({
      pull(controller) { pulls++; controller.enqueue(new Uint8Array(1024 * 1024)) },
      cancel() { canceled = true },
    }), { headers: { 'content-type': 'image/png' } })
    try {
      const result = await resolveProductionImageClipboard({ text: '', html: '<img src="/api/quotes/q/images/large">', files: [] }, [['']])
      return { result, canceled, pulls }
    } finally { window.fetch = original }
  })
  expect(result.result.images).toEqual([])
  expect(result.result.issues[0]?.reason).toMatch(/16MB.*保留原图/)
  expect(result.canceled).toBe(true)
  expect(result.pulls).toBeLessThanOrEqual(19)
})

test('a hanging protected image read times out, aborts and keeps the original', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/src/productionImageClipboard.ts'
    const { resolveProductionImageClipboard } = await import(path)
    const original = window.fetch
    let signal: AbortSignal | null | undefined
    window.fetch = async (input, init) => {
      if (!String(input).includes('/api/quotes/q/images/hang')) return original(input, init)
      signal = init?.signal
      return new Promise<Response>(() => {})
    }
    try {
      const result = await resolveProductionImageClipboard({ text: '', html: '<img src="/api/quotes/q/images/hang">', files: [] }, [['']])
      return { result, aborted: signal?.aborted }
    } finally { window.fetch = original }
  })
  expect(result.result.images).toEqual([])
  expect(result.result.issues[0]?.reason).toMatch(/超时.*保留原图/)
  expect(result.aborted).toBe(true)
})

test('an Office bitmap referring to multiple shapes is ambiguous and cannot duplicate individual pictures', async ({ page }) => {
  const result = await extract(page, `<table><tr><td><v:shape id="a"><v:imagedata src="${png}"/></v:shape><v:shape id="b"><v:imagedata src="${png}"/></v:shape><img v:shapes="a b" src="${png}"></td></tr></table>`)
  expect(result.images).toEqual([])
  expect(result.issues[0]?.reason).toMatch(/多个.*图形.*保留原图/)
})

test('inline image metadata such as a declared character set retains the actual bytes', async ({ page }) => {
  const result = await extract(page, `<img src="${png.replace(';base64,', ';charset=utf-8;base64,')}">`, { cells: [['']] })
  expect(result.images[0]?.files[0]?.size).toBe(68)
  expect(result.issues).toEqual([])
})

test('cross-column image merges reject every occupied column without shifting the next picture', async ({ page }) => {
  const result = await extract(page, `<table><tr><td colspan="2"><img src="${png}"></td><td><img src="${png}"></td></tr></table>`)
  expect(result.images.map(({ row, column }) => [row, column])).toEqual([[0, 2]])
  expect(result.issues.map(({ row, column }) => [row, column])).toEqual([[0, 0], [0, 1]])
  expect(result.issues.every(({ reason }) => /合并.*多列.*保留原图/.test(reason))).toBe(true)
})
