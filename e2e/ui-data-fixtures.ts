import { expect, type Page } from '@playwright/test'
import type { DataWorkspaceRow } from '../web/src/dataWorkspaceRecords'

// Synthetic record and PNG from the isolated 2026-11-06 UI audit.
export const dataCategory = '珍珠费表'
export const dataRecordId = '11111111-1111-4111-8111-111111111111'
export const imageFile = (name = 'audit-dot.png') => ({
  name,
  mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6Kj0AAAAASUVORK5CYII=', 'base64'),
})

export async function setupDataRecovery(page: Page) {
  const initialRecord: DataWorkspaceRow = {
    id: dataRecordId, businessId: 'ZZF-0001', feishuRecordId: null, sourceVersion: 1,
    syncStatus: 'synced', lastSyncError: null,
    values: { 珍珠费ID: 'ZZF-0001', 商品名: '已有淡水珠', 整条单价: '10' }, images: [],
  }
  const store = {
    records: [initialRecord],
    posts: [] as Record<string, string>[],
    uploads: [] as { id: string; column: string; version: number; names: string[] }[],
    deletes: [] as string[],
    uploadFailures: {} as Record<string, number>,
    lostUploadResponses: {} as Record<string, number>,
    postFailures: 0,
    deleteFailures: 0,
    holdUpload: null as Promise<void> | null,
    unexpectedWrites: [] as string[],
    pageErrors: [] as string[],
  }
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 1
      close() { this.readyState = 2 }
    } as unknown as typeof EventSource
  })
  page.on('pageerror', (error) => store.pageErrors.push(error.message))
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = decodeURIComponent(new URL(request.url()).pathname)
    const method = request.method()
    const recordsPath = `/api/data/tables/${dataCategory}/records`
    if (path === '/api/auth/me') return route.fulfill({ json: { user: {
      unionId: 'ui-data-recovery-user', name: '测试报价员', enName: null, email: null, avatarUrl: null,
      roles: [{ code: 'quoter', name: '报价员' }],
    } } })
    if (path.startsWith('/api/test-images/')) return route.fulfill({ contentType: 'image/png', body: imageFile().buffer })
    if (path === recordsPath && method === 'POST') {
      store.posts.push(request.postDataJSON().fields)
      if (store.postFailures-- > 0) return route.fulfill({ status: 503, json: { error: 'reference_save_failed' } })
      const record = {
        ...initialRecord, id: '22222222-2222-4222-8222-222222222222', businessId: 'ZZF-0002',
        syncStatus: 'pending', values: { 珍珠费ID: 'ZZF-0002', ...request.postDataJSON().fields },
      }
      store.records.push(record)
      return route.fulfill({ json: { record } })
    }
    if (path.startsWith(`${recordsPath}/`) && path.endsWith('/images') && method === 'PUT') {
      const form = await new Request(request.url(), {
        method, headers: request.headers(), body: new Uint8Array(request.postDataBuffer()!),
      }).formData()
      const id = path.split('/').at(-2)!
      const column = String(form.get('column'))
      const version = Number(form.get('sourceVersion'))
      const names = form.getAll('file').map((file) => (file as File).name)
      store.uploads.push({ id, column, version, names })
      if (store.holdUpload) await store.holdUpload
      if ((store.uploadFailures[column] ?? 0) > 0) {
        store.uploadFailures[column]--
        return route.fulfill({ status: 503, json: { error: 'reference_images_update_failed' } })
      }
      const record = store.records.find((item) => item.id === id)!
      if (version !== record.sourceVersion) return route.fulfill({ status: 409, json: { error: 'reference_version_conflict' } })
      record.images = [...record.images.filter((image) => image.label !== column), ...names.map((name, index) => ({
        id: `${column}-${index}`, label: column, name, url: `/api/test-images/${encodeURIComponent(name)}`,
      }))]
      record.sourceVersion++
      if ((store.lostUploadResponses[column] ?? 0) > 0) {
        store.lostUploadResponses[column]--
        return route.abort('failed')
      }
      return route.fulfill({ json: { record } })
    }
    if (path.startsWith(`${recordsPath}/`) && method === 'DELETE') {
      const id = path.split('/').at(-1)!
      store.deletes.push(id)
      if (store.deleteFailures-- > 0) return route.fulfill({ status: 503, json: { error: 'reference_delete_failed' } })
      store.records = store.records.filter((record) => record.id !== id)
      return route.fulfill({ json: { ok: true } })
    }
    if (method !== 'GET') {
      store.unexpectedWrites.push(`${method} ${path}`)
      return route.fulfill({ status: 503, json: { error: 'unexpected_test_write' } })
    }
    if (path === '/api/data/tables') return route.fulfill({ json: { tables: [{
      category: dataCategory, idField: '珍珠费ID', total: store.records.length, pending: 0,
      permissions: { canRead: true, canEdit: true, canManage: false },
    }] } })
    if (path === recordsPath) return route.fulfill({ json: {
      category: dataCategory, idField: '珍珠费ID', records: store.records,
      columns: ['珍珠费ID', '商品名', '整条单价', '图片', '图样', '附件'],
      filterFields: [{ label: '商品名', type: 'text', options: [] }, { label: '整条单价', type: 'number', options: [] }],
      page: 1, pageSize: 200, total: store.records.length, hasMore: false,
    } })
    if (path.endsWith('/duplicate-marks')) return route.fulfill({ json: { ids: [] } })
    return route.fulfill({ json: { views: [], records: [], notifications: [], unreadCount: 0, users: [], total: 0 } })
  })
  await page.goto('/data')
  await expect(page.locator('[data-workspace-cell][data-column="商品名"]')).toHaveText('已有淡水珠', { timeout: 30_000 })
  return store
}

export async function openDataCreate(page: Page) {
  await page.getByRole('button', { name: '新增', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: `新增${dataCategory}记录`, exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}
