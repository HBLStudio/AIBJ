import assert from 'node:assert/strict'
import test from 'node:test'
import { RequestTimeoutError } from './apiClient'
import { downloadBlob, downloadStaticFile } from './downloadFile'

function replaceFetch(t: test.TestContext, implementation: typeof fetch) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = implementation
  t.after(() => { globalThis.fetch = originalFetch })
}

function installDownloadDom(t: test.TestContext) {
  const clicks: Array<{ href: string; download: string }> = []
  const blobs: Blob[] = []
  const originalDocument = globalThis.document
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  URL.createObjectURL = (blob: Blob) => {
    blobs.push(blob)
    return 'blob:template'
  }
  URL.revokeObjectURL = () => {}
  const anchors: Array<{ href: string; download: string; rel: string; click: () => void }> = []
  globalThis.document = {
    createElement() {
      const link = {
        href: '',
        download: '',
        rel: '',
        click() { clicks.push({ href: link.href, download: link.download }) },
        remove() {},
      }
      anchors.push(link)
      return link
    },
    body: {
      appendChild(node: unknown) { return node },
    },
  } as unknown as Document
  t.after(() => {
    globalThis.document = originalDocument
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
  })
  return { clicks, blobs }
}

const xlsxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4])

test('downloadBlob saves spreadsheet exports as octet-stream', (t) => {
  const { clicks, blobs } = installDownloadDom(t)
  const source = new Blob([xlsxBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  downloadBlob(source, '确认工费_20260917.xlsx')
  assert.equal(blobs.length, 1)
  assert.equal(blobs[0]?.type, 'application/octet-stream')
  assert.notEqual(blobs[0], source)
  assert.deepEqual(clicks, [{ href: 'blob:template', download: '确认工费_20260917.xlsx' }])
})

test('downloadStaticFile saves an octet-stream blob and does not navigate to the xlsx URL', async (t) => {
  const seen: string[] = []
  replaceFetch(t, (async (input: RequestInfo | URL) => {
    seen.push(String(input))
    return new Response(xlsxBytes, {
      status: 200,
      headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    })
  }) as typeof fetch)
  const { clicks, blobs } = installDownloadDom(t)
  await downloadStaticFile('/设计开发生产单模板.xlsx', '设计开发生产单模板.xlsx')
  assert.deepEqual(seen, ['/设计开发生产单模板.xlsx'])
  assert.equal(blobs.length, 1)
  assert.equal(blobs[0]?.type, 'application/octet-stream')
  assert.deepEqual(clicks, [{ href: 'blob:template', download: '设计开发生产单模板.xlsx' }])
})

test('downloadStaticFile rejects html, non-zip bodies, and failed responses', async (t) => {
  const { clicks } = installDownloadDom(t)
  replaceFetch(t, (async () => new Response('<!doctype html><title>AIBJ</title>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })) as typeof fetch)
  await assert.rejects(() => downloadStaticFile('/missing.xlsx', 'missing.xlsx'), /模板下载失败/)

  globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3, 4]), {
    status: 200,
    headers: { 'content-type': 'application/octet-stream' },
  })) as typeof fetch
  await assert.rejects(() => downloadStaticFile('/bad.xlsx', 'bad.xlsx'), /模板下载失败/)

  globalThis.fetch = (async () => new Response('missing', { status: 404 })) as typeof fetch
  await assert.rejects(() => downloadStaticFile('/gone.xlsx', 'gone.xlsx'), /模板下载失败/)
  assert.equal(clicks.length, 0)
})

test('downloadStaticFile reports a timeout without saving a file', async (t) => {
  replaceFetch(t, (async () => { throw new RequestTimeoutError() }) as typeof fetch)
  const { clicks } = installDownloadDom(t)
  await assert.rejects(() => downloadStaticFile('/slow.xlsx', 'slow.xlsx'), /模板下载超时/)
  assert.equal(clicks.length, 0)
})
