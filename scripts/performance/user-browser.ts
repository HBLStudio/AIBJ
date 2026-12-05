import { chromium, expect, type Page } from '@playwright/test'
import { mockUiWorkspaces, uiAuditUser } from '../../e2e/ui-workspace-fixtures.js'
import { PRODUCTION_ONBOARDING_VERSION, productionOnboardingStorageKey } from '../../web/src/productionOnboardingModel.js'
import { summarize } from './measurement.js'

const listApi = '/api/production-workspace'
const listPath = '/production-orders'
const detailBusinessId = 'GF202612050001'
const detailApi = `/api/labor-fee-confirmations/${detailBusinessId}`
const searchTerm = 'PERF-HIT'
export const browserWorkload = {
  rows: 600, largePageSize: 500, matchingRows: 240, selectionPageSize: 100, detailImages: 8,
  viewports: [{ width: 1440, height: 900 }, { width: 900, height: 800 }],
}

const records = Array.from({ length: browserWorkload.rows }, (_, index) => {
  const number = index + 1
  const sku = `${number <= browserWorkload.matchingRows ? searchTerm : 'PERF-OTHER'}-${number}`
  return {
    id: `perf-${number}`, businessId: `SC20261205${String(number).padStart(4, '0')}`,
    sku, businessSku: sku, rowHeight: 56, feishuRecordId: null, image: null, productImages: [],
    orderType: '大货', status: '待指派跟单员', createMethod: 'manual', createMethodLabel: '人工创建',
    material: 'S925', style: '戒指', orderQuantity: '25', productionRequirements: '合成生产要求',
    salesperson: { unionId: uiAuditUser.unionId, name: uiAuditUser.name },
    handler: null, quoter: null, purchaser: null, createdAt: '2026-12-05T00:00:00Z',
  }
})

async function preparePage(page: Page, baseURL: string, images: Buffer[]) {
  await page.route(url => url.origin !== baseURL, route => route.abort())
  await mockUiWorkspaces(page, listApi)
  await page.addInitScript(({ key, version }) => {
    localStorage.setItem(key, JSON.stringify({ version, completed: true, started: true }))
  }, { key: productionOnboardingStorageKey(uiAuditUser.unionId), version: PRODUCTION_ONBOARDING_VERSION })
  await page.route(url => url.pathname === listApi, route => {
    const params = new URL(route.request().url()).searchParams
    const query = params.get('query') ?? ''
    const pageNumber = Number(params.get('page') ?? '1')
    const size = Number(params.get('pageSize') ?? '10')
    const available = records.filter(record => record.sku.includes(query))
    const offset = (pageNumber - 1) * size
    return route.fulfill({ json: {
      view: 'all', page: pageNumber, pageSize: size, total: available.length,
      records: available.slice(offset, offset + size),
      permissions: { actions: [], canSeeSupplier: true },
      summary: { all: records.length, todo: records.length, assign: records.length },
    } })
  })
  await page.route(url => url.pathname === detailApi, route => route.fulfill({ json: {
    id: 'perf-detail', feishuRecordId: 'perf-detail', productionQuoteId: 'perf-source', businessId: detailBusinessId,
    sku: 'PERF-HIT-1', quantity: '25', orderType: '大货', material: 'S925', style: '戒指',
    laborType: '原始工费', laborStatus: '报价处理', contractStatus: '未下发', syncStatus: 'synced',
    updatedAt: '2026-12-05T00:00:00Z', cadImages: [], packagingImages: [], logoImages: [],
    productImages: images.map((_image, index) => ({
      url: `${detailApi}/images/perf-${index}.jpg`, fileToken: `perf-${index}`, name: `合成产品图${index + 1}.jpg`,
    })),
  } }))
  await page.route(url => url.pathname.startsWith(`${detailApi}/images/`), route => {
    const match = /perf-(\d+)\.jpg$/.exec(new URL(route.request().url()).pathname)
    const image = images[Number(match?.[1])]
    return image ? route.fulfill({ contentType: 'image/jpeg', body: image }) : route.abort()
  })
}

async function waitForList(page: Page, first: number, last: number, total: number) {
  await expect.poll(async () => {
    return await page.evaluate(id => {
      const pagination = document.querySelector('[data-workspace-pagination] p')
      const row = document.querySelector(`tbody [data-production-record="${id}"] td`)
      return { count: pagination?.textContent, row: Boolean(row?.getBoundingClientRect().height) }
    }, `perf-${first}`).catch(() => null)
  }, { timeout: 45_000, intervals: [25] }).toEqual({ count: `显示 ${first}-${last} 条，共 ${total} 条`, row: true })
}

async function openLargeList(page: Page) {
  await page.goto(`${listPath}?pageSize=${browserWorkload.largePageSize}`, { waitUntil: 'commit' })
  await waitForList(page, 1, browserWorkload.largePageSize, browserWorkload.rows)
  return { elapsedMs: await page.evaluate(() => performance.now()) }
}

async function selectFilteredPages(page: Page) {
  await page.goto(`${listPath}?pageSize=${browserWorkload.selectionPageSize}`, { waitUntil: 'commit' })
  await waitForList(page, 1, browserWorkload.selectionPageSize, browserWorkload.rows)
  const search = page.getByRole('textbox', { name: '搜索', exact: true })
  await search.fill(searchTerm)
  const started = performance.now()
  await search.press('Enter')
  await waitForList(page, 1, browserWorkload.selectionPageSize, browserWorkload.matchingRows)
  const filteredMs = performance.now() - started
  const toggle = page.locator('[data-workspace-select-all="production"]')
  for (let pageStart = 1; pageStart <= browserWorkload.matchingRows; pageStart += browserWorkload.selectionPageSize) {
    const last = Math.min(pageStart + browserWorkload.selectionPageSize - 1, browserWorkload.matchingRows)
    if (pageStart > 1) {
      await page.getByRole('button', { name: '下一页', exact: true }).click()
      await waitForList(page, pageStart, last, browserWorkload.matchingRows)
    }
    await toggle.click()
    const scope = pageStart === 1 ? '当前页' : '含其他页'
    await page.getByText(`已选择 ${last} 条（${scope}）`, { exact: true }).waitFor()
  }
  const elapsedMs = performance.now() - started
  await page.getByRole('button', { name: '上一页', exact: true }).click()
  await waitForList(page, 101, 200, browserWorkload.matchingRows)
  if (!await page.getByRole('checkbox', { name: '选择生产单 SC202612050101', exact: true }).isChecked()) {
    throw new Error('cross_page_selection_lost')
  }
  return { elapsedMs, filteredMs }
}

async function openImageDetail(page: Page) {
  await page.goto(`/labor-fee/${detailBusinessId}`, { waitUntil: 'commit' })
  const elapsedMs = await page.waitForFunction(count => {
    const detail = document.querySelector('#labor-product-info')
    const first = detail?.querySelector<HTMLImageElement>('img[alt="合成产品图1.jpg"]')
    const selectedTab = detail?.querySelector('[role="tab"][aria-selected="true"]')
    if (selectedTab?.textContent?.trim().replace(/\s+/g, '') === `产品图${count}`
      && first?.complete && first.naturalWidth === 320 && first.getBoundingClientRect().height > 0) return performance.now()
  }, browserWorkload.detailImages, { polling: 25 }).then(handle => handle.jsonValue())
  const pane = page.locator('#labor-product-info')
  await pane.getByRole('button', { name: '下一张产品图' }).click()
  await pane.getByRole('img', { name: '合成产品图2.jpg', exact: true }).waitFor()
  return { elapsedMs: Number(elapsedMs) }
}

export async function measureBrowser(baseURL: string, images: Buffer[], warmups: number, runs: number, onScenario: (name: string, width: number) => void) {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const scenarios = []
    for (const viewport of browserWorkload.viewports) {
      for (const [name, action] of Object.entries({ openLargeList, selectFilteredPages, openImageDetail })) {
        onScenario(name, viewport.width)
        const samplesMs: number[] = []
        const filterSamplesMs: number[] = []
        for (let iteration = 0; iteration < warmups + runs; iteration++) {
          const context = await browser.newContext({ baseURL, viewport, deviceScaleFactor: 1, serviceWorkers: 'block' })
          const page = await context.newPage()
          const pageErrors: string[] = []
          page.on('pageerror', error => pageErrors.push(error.message))
          try {
            page.setDefaultTimeout(45_000)
            await preparePage(page, baseURL, images)
            const result = await action(page)
            if (iteration >= warmups) {
              samplesMs.push(result.elapsedMs)
              if ('filteredMs' in result && typeof result.filteredMs === 'number') filterSamplesMs.push(result.filteredMs)
            }
          } catch (error) {
            const state = await page.evaluate(() => ({
              path: location.pathname,
              count: document.querySelector('[data-workspace-pagination] p')?.textContent,
              row: document.querySelector('tbody [data-production-record]')?.getAttribute('data-production-record'),
              detail: document.querySelector('#labor-product-info')?.textContent?.trim().slice(0, 140),
            })).catch(() => ({}))
            throw new Error(`${name} ${viewport.width}px，第 ${iteration + 1} 轮\n${[...pageErrors, JSON.stringify(state)].join('\n')}`, { cause: error })
          } finally {
            await context.close()
          }
        }
        scenarios.push({ name: `${name}@${viewport.width}`, samplesMs, timing: summarize(samplesMs),
          ...(filterSamplesMs.length ? { filterTiming: summarize(filterSamplesMs), filterSamplesMs } : {}),
        })
      }
    }
    return { browserVersion: browser.version(), scenarios }
  } finally {
    await browser.close()
  }
}
