import { test, expect, type Page, type Locator } from '@playwright/test'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { makePng } from '../shared/test-image-bytes'

// Real image components, synthetic transport only. Run in both configured projects.
// This proves frontend request selection/fallback, not backend conversion or authorization.
const bytes = { thumb: makePng(256, 128), detail: makePng(1280, 640), original: makePng(1600, 800) }
type ImageRequest = { path: string; preview: string | null; scope: string | null; version: string | null }

async function fixture(page: Page, scenario: string, extra = '') {
  const requests: ImageRequest[] = []
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (!url.pathname.includes('/images/')) return route.fulfill({ status: 503 })
    const path = decodeURIComponent(url.pathname)
    const preview = url.searchParams.get('preview')
    requests.push({ path, preview, scope: url.searchParams.get('scope'), version: url.searchParams.get('v') })
    if (path.endsWith('/broken-original') || (path.endsWith('/broken-preview') && preview)) {
      return route.fulfill({ status: 503, body: 'unavailable' })
    }
    return route.fulfill({ contentType: 'image/png', body: preview === 'thumb' ? bytes.thumb : preview === 'detail' ? bytes.detail : bytes.original })
  })
  const entry = `/@fs/${realpathSync(resolve('e2e/fixtures/image-display-harness.tsx')).replaceAll('\\', '/')}`
  await page.route('**/__image-display.html?*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<html lang="zh-CN"><meta charset="utf-8"><div id="image-display-root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => (type) => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import(${JSON.stringify(entry)});
    </script></html>`,
  }))
  await page.goto(`/__image-display.html?scenario=${scenario}${extra}`)
  await page.getByRole('heading', { name: '图片分级与按需加载 · 合成资料' }).waitFor()
  return requests
}

async function loaded(image: Locator, width: number) {
  await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(width)
}

test('all image lists use thumbnails; hover, viewer and download use originals', async ({ page }) => {
  const requests = await fixture(page, 'lists')
  for (const label of ['quote', 'production', 'labor', 'contract', 'data']) {
    const image = page.getByTestId(label).locator('img').first()
    await image.scrollIntoViewIfNeeded()
    await expect(image).toHaveAttribute('src', /[?&]preview=thumb(?:&|$)/)
    await loaded(image, 256)
  }
  expect(requests.filter((item) => item.preview === 'thumb').every((item) => item.scope === 'test')).toBe(true)
  const download = page.getByTestId('production').getByRole('link').first()
  await expect(download).toHaveAttribute('href', '/api/production-workspace/p1/images/产品图-0?scope=test&v=0')
  const button = page.getByTestId('quote').getByRole('button')
  await button.hover()
  const hover = page.locator('[data-image-hover-preview] img')
  await expect(hover).toHaveAttribute('src', '/api/quotes/q1/images/产品图-0?scope=test&v=0')
  await loaded(hover, 1600)
  await button.click()
  const viewer = page.getByRole('dialog', { name: /^产品图[0-9]+\.png$/ })
  await expect(viewer.locator('img')).toHaveAttribute('src', '/api/quotes/q1/images/产品图-0?scope=test&v=0')
  await loaded(viewer.locator('img'), 1600)
})

test('quote loads bounded neighbours, wraps keyboard order and browses all original images', async ({ page }, testInfo) => {
  const requests = await fixture(page, 'quote')
  const gallery = page.getByRole('region', { name: '产品图预览' })
  await expect(gallery.locator('img')).toHaveCount(3)
  await loaded(gallery.getByRole('img', { name: '产品图1.png' }), 1280)
  await expect.poll(() => requests.filter((item) => item.preview === 'detail').length).toBe(3)
  expect(requests.map((item) => item.path).sort()).toEqual([0, 1, 7].map((i) => `/api/quotes/q1/images/产品图-${i}`).sort())
  await gallery.press('ArrowLeft')
  await expect(page.getByTestId('image-index')).toHaveText('7')
  await gallery.getByRole('button', { name: '放大查看产品图8.png' }).click()
  const viewer = page.getByRole('dialog', { name: /^产品图[0-9]+\.png$/ })
  await expect(viewer.locator('img')).toHaveAttribute('src', '/api/quotes/q1/images/产品图-7?scope=test&v=0')
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('ArrowRight')
    await expect(viewer.locator('img')).toHaveAttribute('src', `/api/quotes/q1/images/产品图-${i}?scope=test&v=0`)
    await expect(page.getByTestId('image-index')).toHaveText(String(i))
  }
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(gallery.getByRole('img', { name: '产品图8.png' })).toHaveAttribute('src', /preview=detail/)
  await page.screenshot({ path: testInfo.outputPath('quote-bounded-images.png') })
})

test('labor fetches selected category only; saved final images and source updates remain usable', async ({ page }, testInfo) => {
  const requests = await fixture(page, 'labor')
  const product = page.getByRole('region', { name: '产品图预览' })
  await expect(product.locator('img')).toHaveCount(3)
  await loaded(product.getByRole('img', { name: '产品图1.png' }), 1280)
  expect(requests.every((item) => item.path.includes('/产品图-'))).toBe(true)
  await page.getByRole('tab', { name: '最终确认图片 2', exact: true }).click()
  const final = page.getByRole('region', { name: '最终确认图片预览' })
  await expect(page.getByRole('region')).toHaveCount(1)
  await expect(final.locator('img')).toHaveCount(2)
  await loaded(final.getByRole('img', { name: '最终确认图片1.png' }), 1280)
  expect(requests.some((item) => /包装图|LOGO图|CAD图/.test(item.path))).toBe(false)
  await page.getByRole('button', { name: '更新已保存图片' }).click()
  await expect(final.getByRole('img', { name: '最终确认图片1.png' })).toHaveAttribute('src', /v=1&preview=detail/)
  await loaded(final.getByRole('img', { name: '最终确认图片1.png' }), 1280)
  await final.press('ArrowRight')
  await expect(page.getByTestId('image-index')).toHaveText('1')
  await final.getByRole('button', { name: '放大查看最终确认图片2.png' }).click()
  await expect(page.getByRole('dialog').locator('img')).toHaveAttribute('src', '/api/labor-fee-confirmations/l1/images/最终确认图片-1?scope=test&v=1')
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('image-index')).toHaveText('0')
  await page.keyboard.press('Escape')
  await page.screenshot({ path: testInfo.outputPath('labor-selected-category.png') })
})

test('production detail uses detail preview without loading other categories; viewer remains original', async ({ page }) => {
  const requests = await fixture(page, 'production')
  const gallery = page.getByRole('region', { name: '产品图预览' })
  await expect(gallery.locator('img')).toHaveCount(1)
  await loaded(gallery.locator('img'), 1280)
  expect(requests.map((item) => item.path)).toEqual(['/api/production-workspace/p1/images/产品图-0'])
  await page.getByRole('tab', { name: 'CAD图 8', exact: true }).click()
  const cad = page.getByRole('region', { name: 'CAD图预览' })
  await loaded(cad.locator('img'), 1280)
  await cad.getByRole('button', { name: '下一项CAD图' }).click()
  await expect(page.getByTestId('image-index')).toHaveText('1')
  await cad.getByRole('button', { name: '放大查看 CAD图2.png' }).click()
  await expect(page.getByRole('dialog').locator('img')).toHaveAttribute('src', '/api/production-workspace/p1/images/CAD图-1?scope=test&v=0')
  expect(requests.some((item) => item.path.includes('/样品图-'))).toBe(false)
})

for (const originalFails of [false, true]) {
  test(`preview failure falls back once and source replacement recovers, originalFails=${originalFails}`, async ({ page }) => {
    const requests = await fixture(page, 'fallback', originalFails ? '&originalFails=1' : '')
    const cell = page.getByTestId('fallback')
    if (originalFails) await expect(cell).toContainText('图片不可用')
    else {
      await loaded(cell.locator('img'), 1600)
      await expect(cell.locator('img')).toHaveAttribute('src', '/api/quotes/q1/images/broken-preview?scope=test')
    }
    expect(requests.map((item) => item.preview)).toEqual(['thumb', null])
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '重新渲染' }).click()
    await expect(page.getByTestId('render-count')).toHaveText('3')
    expect(requests.map((item) => item.preview)).toEqual(['thumb', null])
    await page.getByRole('button', { name: '更新已保存图片' }).click()
    await expect(cell.locator('img')).toHaveAttribute('src', '/api/quotes/q1/images/replacement?scope=test&preview=thumb')
    await loaded(cell.locator('img'), 256)
  })
}
