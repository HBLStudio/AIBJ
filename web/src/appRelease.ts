export const VERSION_CHECK_INTERVAL_MS = 30_000
export const VERSION_CHECK_PATH = '/index.html'
export const VERSION_REFRESH_PARAM = '__aibj_refresh'

export function parseModuleScriptSrc(html: string) {
  for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = match[1] ?? ''
    if (!/\btype\s*=\s*["']module["']/i.test(attrs)) continue
    const src = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]?.trim()
    if (src) return src
  }
  return null
}

export function parseAppAssetSignature(html: string) {
  const assets = [...html.matchAll(/\b(?:src|href)=["'](\/assets\/[^"']+)["']/gi)].map((match) => match[1])
  if (assets.length) return [...new Set(assets)].sort().join('\n')
  return parseModuleScriptSrc(html)
}

export function readDocumentAssetSignature(doc: Pick<Document, 'querySelectorAll' | 'querySelector'>) {
  const assets = [...doc.querySelectorAll('script[src], link[href]')]
    .map((element) => element.getAttribute('src') ?? element.getAttribute('href'))
    .filter((href): href is string => Boolean(href?.startsWith('/assets/')))
  if (assets.length) return [...new Set(assets)].sort().join('\n')
  return doc.querySelector('script[type="module"][src]')?.getAttribute('src')?.trim() || null
}

export function shouldPromptReload(bootSignature: string | null | undefined, liveSignature: string | null | undefined) {
  return Boolean(bootSignature && liveSignature && bootSignature !== liveSignature)
}

export async function fetchLiveAssetSignature(signal?: AbortSignal, fetcher: typeof fetch = fetch) {
  const response = await fetcher(VERSION_CHECK_PATH, {
    cache: 'no-store',
    headers: { Accept: 'text/html' },
    signal,
  })
  if (!response.ok) return null
  return parseAppAssetSignature(await response.text())
}

export function versionRefreshUrl(href: string, now = Date.now()) {
  const url = new URL(href)
  url.searchParams.set(VERSION_REFRESH_PARAM, String(now))
  return url.toString()
}

export function forceRefreshApp(locationObject: Pick<Location, 'href' | 'replace'> = window.location) {
  locationObject.replace(versionRefreshUrl(locationObject.href))
}
