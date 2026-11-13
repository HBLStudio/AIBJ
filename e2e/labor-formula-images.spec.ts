import { expect, test, type Page } from '@playwright/test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { loadConfig } from '../shared/config'
import { resetFeishuMediaCachesForTests } from '../api/src/feishu-media-cache'
import { resetLaborImageFieldCachesForTests } from '../api/src/labor-image-download-context'
import { mapLaborDetail, mapLaborList } from '../api/src/labor-workspace-map'
import { registerLaborWorkspaceReadRoutes } from '../api/src/labor-workspace-read-routes'
import type { LaborQueryRow } from '../api/src/labor-workspace-access'

const recordId = 'recFormulaBrowser'
const fieldId = 'fldFormulaProduct'
const tableId = 'tblFormulaBrowser'
const fileToken = 'formula-browser-original'
const imageName = '关联生产单产品图.png'
const sku = 'FORMULA-IMAGE-TEST'

async function fixture(page: Page) {
  resetLaborImageFieldCachesForTests()
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-labor-formula-browser-'))
  const image = await sharp({
    create: { width: 600, height: 480, channels: 3, background: '#249b87' },
  }).png().toBuffer()
  const row = {
    id: 'formula-browser-labor', production_quote_id: 'formula-browser-quote',
    feishu_record_id: recordId, production_record_id: 'recProductionBrowser',
    source_base_token: 'baseFormulaBrowser', source_table_id: tableId,
    labor_status: '报价处理', labor_type: '更新工费',
    supplier_name: '测试供应商', quoter_union_id: 'formula-quoter', quoter_name: '测试报价员',
    purchaser_union_id: null, purchaser_name: null, contract_status: '未下发',
    final_amount: 0, sync_status: 'synced', created_at: '2026-11-13', updated_at: '2026-11-13',
    fields: {
      SKU: sku, 材质: 'S925', 款式: '吊坠', 数量: 3,
      产品图: JSON.stringify([{
        file_token: fileToken, name: imageName, size: image.length,
        url: `https://open.feishu.cn/open-apis/drive/v1/medias/${fileToken}/download?extra=${
          encodeURIComponent(JSON.stringify({ bitablePerm: { tableId, rev: 7 } }))
        }`,
      }]),
    },
  } as LaborQueryRow
  const writes: string[] = []
  const imageResponses: number[] = []
  const downloadContexts: unknown[] = []
  let fieldReads = 0
  const pool = {
    query: async (sql: string) => {
      if (!/^\s*(?:SELECT|WITH)\b/i.test(sql)) writes.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'formula-quoter', name: '测试报价员', user_id: 'formula-user', acting_as_role: null }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows: [row] }
      return { rows: [] }
    },
  }
  const config = loadConfig({
    NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'formula_session', BUSINESS_DATA_DIR: directory,
    FEISHU_APP_ID: 'formula-browser-app', FEISHU_APP_SECRET: 'formula-browser-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'baseFormulaBrowser', FEISHU_NEW_QUOTE_TABLE_ID: tableId,
  })
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.hostname !== 'open.feishu.cn') throw new Error('unexpected_external_image_request')
    if (url.pathname.includes('/auth/v3/tenant_access_token')) {
      return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    }
    if (url.pathname === `/open-apis/bitable/v1/apps/baseFormulaBrowser/tables/${tableId}/fields`) {
      fieldReads += 1
      return Response.json({ code: 0, data: { items: [{ field_id: fieldId, field_name: '产品图', type: 20 }], has_more: false } })
    }
    if (url.pathname === `/open-apis/drive/v1/medias/${fileToken}/download`) {
      const extra = url.searchParams.get('extra')
      const context = extra ? JSON.parse(extra) : null
      downloadContexts.push(context)
      const correct = context?.bitablePerm?.tableId === tableId
        && context?.bitablePerm?.rev === 7
        && JSON.stringify(context?.bitablePerm?.attachments) === JSON.stringify({ [fieldId]: { [recordId]: [fileToken] } })
      return correct
        ? new Response(new Uint8Array(image), { status: 200, headers: { 'content-type': 'image/png' } })
        : Response.json({ code: 99991679, msg: 'missing exact attachment permission' }, { status: 403 })
    }
    return Response.json({ code: 99991679, msg: 'unexpected media fallback' }, { status: 403 })
  }
  const app = Fastify()
  await app.register(cookie)
  await registerLaborWorkspaceReadRoutes(app, config, pool as never)
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (request.method() !== 'GET') writes.push(pathname)
    if (pathname === '/api/auth/me') return route.fulfill({ json: { user: { unionId: 'formula-quoter', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }] } } })
    if (pathname.endsWith('/events')) return route.fulfill({ contentType: 'text/event-stream', body: '' })
    if (pathname === '/api/labor-fee-confirmations') {
      return route.fulfill({ json: { records: [mapLaborList(row)], total: 1, summary: { total: 1, byStatus: { 报价处理: 1 } } } })
    }
    if (pathname.includes('/images/')) {
      const response = await app.inject({ method: 'GET', url: pathname, headers: { cookie: 'formula_session=test-session' } })
      imageResponses.push(response.statusCode)
      return route.fulfill({ status: response.statusCode, contentType: String(response.headers['content-type']), body: response.rawPayload })
    }
    if (pathname === `/api/labor-fee-confirmations/${recordId}`) return route.fulfill({ json: mapLaborDetail(row) })
    if (pathname.endsWith('/detail-rows')) return route.fulfill({ json: { initialized: true, rows: [] } })
    return route.fulfill({ json: { records: [], comments: [], periods: [], active: null, recordId: null } })
  })
  return {
    writes, imageResponses, downloadContexts, fieldReads: () => fieldReads,
    close: async () => {
      await app.close()
      globalThis.fetch = originalFetch
      resetFeishuMediaCachesForTests()
      resetLaborImageFieldCachesForTests()
      const resolved = path.resolve(directory)
      if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('aibj-labor-formula-browser-')) {
        throw new Error('unexpected_browser_fixture_directory')
      }
      await fs.rm(resolved, { recursive: true, force: true })
    },
  }
}

test('formula product originals load through the real labor picture route in list, viewer and detail after refresh', async ({ page }, testInfo) => {
  const f = await fixture(page)
  try {
    await page.goto('/labor-fee')
    const thumbnail = page.getByRole('img', { name: `${sku} 产品图`, exact: true })
    await expect(thumbnail).toBeVisible()
    await expect(thumbnail).toHaveJSProperty('naturalWidth', 600)
    await page.getByRole('button', { name: `放大查看 ${sku} 产品图`, exact: true }).click()
    const viewer = page.getByRole('dialog', { name: '图片预览' })
    await expect(viewer.getByRole('img')).toHaveJSProperty('naturalWidth', 600)
    await viewer.getByRole('button', { name: '关闭图片预览' }).click()
    await page.screenshot({ path: testInfo.outputPath('formula-product-list.png'), fullPage: true })
    await page.reload()
    await expect(thumbnail).toHaveJSProperty('naturalWidth', 600)

    await page.goto(`/labor-fee/${recordId}`)
    await expect(page.getByRole('heading', { name: '产品信息', exact: true })).toBeVisible()
    const product = page.getByRole('region', { name: '产品图预览', exact: true })
    await expect(product.getByRole('img', { name: imageName, exact: true })).toHaveJSProperty('naturalWidth', 600)
    await product.getByRole('button', { name: `放大查看${imageName}`, exact: true }).click()
    await expect(viewer.getByRole('img', { name: imageName, exact: true })).toHaveJSProperty('naturalWidth', 600)
    await viewer.getByRole('button', { name: '关闭图片预览' }).click()
    await page.screenshot({ path: testInfo.outputPath('formula-product-detail.png'), fullPage: true })
    await page.reload()
    await expect(product.getByRole('img', { name: imageName, exact: true })).toHaveJSProperty('naturalWidth', 600)
    expect(f.imageResponses.length).toBeGreaterThanOrEqual(4)
    expect(f.imageResponses.every(status => status === 200)).toBe(true)
    expect(f.fieldReads()).toBe(1)
    expect(f.downloadContexts).toHaveLength(1)
    expect(f.writes).toEqual([])
    await testInfo.attach('formula-image-route-evidence', {
      contentType: 'application/json',
      body: Buffer.from(JSON.stringify({
        viewport: page.viewportSize(), imageResponses: f.imageResponses,
        fieldReads: f.fieldReads(), downloadContexts: f.downloadContexts, writes: f.writes,
      }, null, 2)),
    })
  } finally { await f.close() }
})
