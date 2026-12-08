import assert from 'node:assert/strict'
import test from 'node:test'
import {
  fetchLiveAssetSignature,
  forceRefreshApp,
  parseAppAssetSignature,
  parseModuleScriptSrc,
  readDocumentAssetSignature,
  shouldPromptReload,
  versionRefreshUrl,
  VERSION_CHECK_PATH,
} from './appRelease'

const productionHtml = `<!doctype html>
<html lang="zh-CN">
  <head>
    <script type="module" crossorigin src="/assets/index-sxygAn5J.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-Bn7C33Cq.css">
    <link rel="modulepreload" href="/assets/QuotationWorkspace-DbVVDo8p.js">
  </head>
  <body><div id="root"></div></body>
</html>`

const viteHtml = `<!doctype html>
<html lang="zh-CN">
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`

test('parseModuleScriptSrc reads type=module entry regardless of attribute order', () => {
  assert.equal(parseModuleScriptSrc(productionHtml), '/assets/index-sxygAn5J.js')
  assert.equal(parseModuleScriptSrc('<script src="/assets/index-new.js" type="module"></script>'), '/assets/index-new.js')
  assert.equal(parseModuleScriptSrc('<script type="text/javascript" src="/assets/old.js"></script>'), null)
  assert.equal(parseModuleScriptSrc(''), null)
})

test('parseAppAssetSignature prefers hashed assets and falls back to the module entry', () => {
  assert.equal(
    parseAppAssetSignature(productionHtml),
    ['/assets/QuotationWorkspace-DbVVDo8p.js', '/assets/index-Bn7C33Cq.css', '/assets/index-sxygAn5J.js'].join('\n'),
  )
  assert.equal(parseAppAssetSignature(viteHtml), '/src/main.tsx')
  assert.equal(parseAppAssetSignature('<html></html>'), null)
})

test('readDocumentAssetSignature uses loaded asset tags then the module entry', () => {
  const productionDoc = {
    querySelectorAll: () => [
      { getAttribute: (name: string) => name === 'src' ? '/assets/index-sxygAn5J.js' : null },
      { getAttribute: (name: string) => name === 'href' ? '/assets/index-Bn7C33Cq.css' : null },
      { getAttribute: (name: string) => name === 'href' ? '/favicon.ico' : null },
    ],
    querySelector: () => ({ getAttribute: () => '/assets/index-sxygAn5J.js' }),
  }
  assert.equal(
    readDocumentAssetSignature(productionDoc as never),
    ['/assets/index-Bn7C33Cq.css', '/assets/index-sxygAn5J.js'].join('\n'),
  )

  const viteDoc = {
    querySelectorAll: () => [{ getAttribute: (name: string) => name === 'src' ? '/src/main.tsx' : null }],
    querySelector: () => ({ getAttribute: () => '/src/main.tsx' }),
  }
  assert.equal(readDocumentAssetSignature(viteDoc as never), '/src/main.tsx')

  const emptyDoc = { querySelectorAll: () => [], querySelector: () => null }
  assert.equal(readDocumentAssetSignature(emptyDoc as never), null)
})

test('shouldPromptReload only when both signatures exist and differ', () => {
  assert.equal(shouldPromptReload('/assets/a.js', '/assets/b.js'), true)
  assert.equal(shouldPromptReload('/assets/a.js', '/assets/a.js'), false)
  assert.equal(shouldPromptReload(null, '/assets/b.js'), false)
  assert.equal(shouldPromptReload('/assets/a.js', null), false)
  assert.equal(shouldPromptReload(null, null), false)
})

test('fetchLiveAssetSignature reads a fresh index.html and ignores failed checks', async () => {
  const live = await fetchLiveAssetSignature(undefined, async (input, init) => {
    assert.equal(input, VERSION_CHECK_PATH)
    assert.equal(init?.cache, 'no-store')
    return new Response(productionHtml, { status: 200, headers: { 'content-type': 'text/html' } })
  })
  assert.equal(live, parseAppAssetSignature(productionHtml))

  const missing = await fetchLiveAssetSignature(undefined, async () => new Response('not found', { status: 404 }))
  assert.equal(missing, null)
})

test('version refresh bypasses a cached document URL without losing existing query parameters', () => {
  assert.equal(
    versionRefreshUrl('https://quote.example/production-orders?view=mine#top', 1700000000000),
    'https://quote.example/production-orders?view=mine&__aibj_refresh=1700000000000#top',
  )

  const replace = (value: string) => replaced = value
  let replaced = ''
  forceRefreshApp({ href: 'https://quote.example/production-orders', replace })
  assert.match(replaced, /^https:\/\/quote\.example\/production-orders\?__aibj_refresh=\d+$/)
})
